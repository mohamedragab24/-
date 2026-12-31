/**
 * طبقة الدفع الموحّدة — نقطة واحدة لكل الخدمات المدفوعة.
 *
 * كل خدمة بتنادي:
 *   createIntent({ uid, service, refId, meta, customer, method, source })
 * وخلاص. الطبقة هي اللي:
 *   1) تحدد المبلغ من السيرفر (amounts.resolveCharge) — العميل مايحددش مبلغ.
 *   2) تنشئ عملية دفع في payments وتنشئ نيّة عند باي موب وترجّع رابط الدفع.
 *   3) تستقبل تأكيد المزوّد (webhook/redirect/استعلام) أو اعتماد الأدمن للتحويل اليدوي.
 *   4) تكتب سطر دفتر واحد في payments_ledger (idempotent على providerTxId).
 *   5) تفعّل الاستحقاق من سجل الخدمات (entitlements.applyEntitlement).
 *
 * ممنوعات مثبّتة: لا تليجرام ولا بوت في المسار، ولا محفظة كوسيلة دفع،
 * وتكلفة وسيلة الدفع (providerCost) تخص المنصة وحدها (SHR-36).
 */
const admin = require('firebase-admin');
const crypto = require('crypto');

const { loadPaymentSettings, paymobReadiness, isForbiddenMethod, FORBIDDEN_METHODS, PAYMENT_UNAVAILABLE_MESSAGE } = require('./settings');
const { resolveCharge, AmountError } = require('./amounts');
const paymob = require('./paymob');
const ledger = require('./ledger');
const entitlements = require('./entitlements');

const db = () => admin.firestore();
const FV = () => admin.firestore.FieldValue;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** مدة صلاحية عملية الدفع المعلّقة (دقائق) — بعدها تتحول expired. */
const INTENT_TTL_MINUTES = Number(process.env.PAYMENT_INTENT_TTL_MINUTES || 60);

class PaymentError extends Error {
  constructor(code, message, detail) {
    super(message);
    this.code = code;
    this.detail = detail || null;
  }
}

const orderNumberFor = (paymentId) => `FH-${Date.now().toString(36).toUpperCase()}-${String(paymentId).slice(0, 6).toUpperCase()}`;

function appUrl() {
  return String(process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || 'https://www.fahemt.online').replace(/\/+$/, '');
}

/** عميل نيّة دفع: يرجّع رابط الدفع الجاهز. */
async function createIntent({ uid, service, refId, meta = {}, customer = {}, method = 'card', source = 'web', idempotencyKey = '' }) {
  const userId = String(uid || '').trim();
  if (!userId) throw new PaymentError('unauthenticated', 'لازم تسجل الدخول أولاً');
  if (isForbiddenMethod(method)) throw new PaymentError('invalid/method', 'طريقة الدفع دي ممنوعة');

  const cfg = await loadPaymentSettings();
  const ready = paymobReadiness(cfg);
  if (!cfg.paymob.enabled || !ready.ready) {
    throw new PaymentError('config/provider-not-ready', PAYMENT_UNAVAILABLE_MESSAGE, {
      missing: ready.missing,
      cause: 'بوابة الدفع (Paymob) مش مضبوطة على السيرفر: مفاتيح أو Integration ID ناقصة.',
      fix: 'ضبط مفاتيح Paymob و Integration ID من لوحة التحكم ← إعدادات الدفع.',
    });
  }
  const charge = await resolveCharge({ service, refId, uid: userId, meta, currency: cfg.currency });

  // منع التكرار: نفس المستخدم + نفس المفتاح + لسه معلّقة → نرجّع نفس العملية.
  if (idempotencyKey) {
    const dup = await db().collection('payments')
      .where('uid', '==', userId).where('idempotencyKey', '==', String(idempotencyKey))
      .where('status', '==', 'pending_verification').limit(1).get();
    if (!dup.empty) {
      const d = dup.docs[0];
      const p = d.data() || {};
      if (p.checkoutUrl) return { paymentId: d.id, orderNumber: p.orderNumber, checkoutUrl: p.checkoutUrl, amount: Number(p.amount), currency: p.currency, service: p.service, reused: true };
    }
  }

  const userSnap = await db().collection('users').doc(userId).get();
  const u = userSnap.data() || {};
  const paymentRef = db().collection('payments').doc();
  const orderNumber = orderNumberFor(paymentRef.id);
  const now = FV().serverTimestamp();
  const methodCfg = cfg.methods.find((m) => m.key === method) || cfg.methods[0];

  const baseDoc = {
    orderNumber, uid: userId,
    userName: String(customer.name || u.fullName || u.name || ''),
    email: String(customer.email || u.email || ''),
    phone: String(customer.phone || u.phone || ''),
    paymentPhone: String(customer.phone || u.phone || ''),
    service: charge.service, kind: charge.kind, refId: charge.refId,
    courseId: charge.kind === 'course' ? charge.refId : '',
    courseName: charge.kind === 'course' ? charge.title : '',
    title: charge.title, amount: charge.amount, currency: charge.currency,
    status: 'pending_verification', provider: 'paymob', providerKey: 'paymob',
    method: methodCfg.key, methodLabel: methodCfg.label,
    meta: charge.meta || {}, source: String(source || 'web'),
    // حقول يقراها تفعيل إضافة المساحة في group-storage.js
    ...(charge.kind === 'storage_addon' ? { addonGb: Number(charge.meta?.gb || 0), addonApplied: false } : {}),
    idempotencyKey: String(idempotencyKey || ''),
    createdAt: now, updatedAt: now,
    expiresAt: admin.firestore.Timestamp.fromMillis(Date.now() + INTENT_TTL_MINUTES * 60000),
    publicId: String(u.publicId || ''),
  };
  await paymentRef.set(baseDoc);

  const checkout = await paymob.createCheckout(cfg, {
    amount: charge.amount, currency: charge.currency, method: methodCfg.key,
    title: charge.title, description: charge.description,
    orderNumber, service: charge.service, refId: charge.refId, uid: userId, paymentId: paymentRef.id,
    customer: { name: baseDoc.userName, email: baseDoc.email, phone: baseDoc.phone },
    notificationUrl: `${appUrl()}${cfg.paymob.notificationPath}`,
    redirectionUrl: `${appUrl()}${cfg.paymob.redirectionPath}`,
  });

  await paymentRef.set({
    providerRef: checkout.intentionId || '',
    providerOrderId: checkout.orderId || '',
    providerClientSecret: checkout.clientSecret || '',
    checkoutUrl: checkout.checkoutUrl || '',
    updatedAt: FV().serverTimestamp(),
  }, { merge: true });

  return {
    paymentId: paymentRef.id, orderNumber, checkoutUrl: checkout.checkoutUrl,
    amount: charge.amount, currency: charge.currency, service: charge.service,
    expiresAtMs: Date.now() + INTENT_TTL_MINUTES * 60000, reused: false,
  };
}

/**
 * تأكيد عملية دفع (قلب الطبقة). بيتنادى من الـwebhook أو صفحة الرجوع أو اعتماد الأدمن.
 * idempotent: نفس providerTxId ما بيكتبش سطرين.
 */
async function confirmPayment({
  paymentId, providerTxId, providerKey = 'paymob', amount, paidAtMs,
  source = 'provider', actorUid = '', raw = null,
}) {
  const id = String(paymentId || '').trim();
  if (!id) throw new PaymentError('invalid/payment', 'معرّف الدفع مطلوب');
  const txId = String(providerTxId || '').trim();
  if (!txId) throw new PaymentError('invalid/tx', 'رقم عملية المزوّد مطلوب للتأكيد');

  const cfg = await loadPaymentSettings();
  const payRef = db().collection('payments').doc(id);
  let confirmed = null;
  let duplicate = false;

  await db().runTransaction(async (t) => {
    const snap = await t.get(payRef);
    if (!snap.exists) throw new PaymentError('not-found', 'عملية الدفع غير موجودة');
    const payment = snap.data() || {};
    if (payment.status === 'completed') { confirmed = { id, ...payment }; return; }

    const expected = round2(payment.amount);
    const got = amount === undefined || amount === null ? expected : round2(amount);
    if (Math.abs(expected - got) > 0.01) throw new PaymentError('invalid/amount', 'المبلغ المرسل لا يطابق مبلغ العملية');

    const cost = paymob.providerCost(cfg, expected);
    const paidAt = paidAtMs ? admin.firestore.Timestamp.fromMillis(Number(paidAtMs)) : FV().serverTimestamp();

    // 1) سطر الدفتر (قراءة + كتابة) — قبل أي كتابة على مستند الدفع
    const entry = await ledger.writeCharge(t, {
      uid: payment.uid, kind: payment.kind || payment.service, service: payment.service,
      refId: payment.refId || payment.courseId, amount: expected, currency: payment.currency || cfg.currency,
      providerKey, providerTxId: txId, orderNumber: payment.orderNumber, paymentId: id,
      method: payment.method, methodLabel: payment.methodLabel, source,
      paidAt, meta: payment.meta || {},
    });
    duplicate = !entry.created;

    // 2) تحديث عملية الدفع
    t.update(payRef, {
      status: 'completed', completedAt: FV().serverTimestamp(), paidAt,
      providerKey, providerTxId: txId,
      verifiedBy: source === 'admin' ? 'admin' : 'provider',
      verifiedByUid: String(actorUid || ''),
      verifiedAmount: expected,
      providerCost: cost,          // تكلفة المنصة فقط — ممنوع تظهر للمستخدم (SHR-36)
      ledgerEntryId: entry.id,
      updatedAt: FV().serverTimestamp(),
      ...(raw ? { providerRaw: JSON.stringify(raw).slice(0, 4000) } : {}),
    });
    confirmed = { id, ...payment, status: 'completed', ledgerEntryId: entry.id };
  });

  if (!confirmed) throw new PaymentError('failed-precondition', 'تعذر تأكيد العملية');

  // 3) الاستحقاق بعد الدفتر (idempotent على paymentId)
  const result = await entitlements.applyEntitlement(confirmed, { id: confirmed.ledgerEntryId });
  await entitlements.stampEntitlement(id, result);
  await notifyPaid(confirmed, result);
  return { ok: true, paymentId: id, duplicate, entitlement: result.state, ledgerEntryId: confirmed.ledgerEntryId };
}

/** إشعار داخل التطبيق بعد التأكيد (بلا أي تليجرام). */
async function notifyPaid(payment, result) {
  try {
    const titles = {
      course: 'تم تأكيد شراء الكورس', istifham: 'تم دفع جلسة الاستفهام',
      group_plan: 'تم تجديد اشتراك المجموعة', group_tier: 'تمت ترقية شريحة المجموعة',
      group_students: 'تمت إضافة طلاب للمجموعة', storage_addon: 'تمت إضافة المساحة',
    };
    const kind = String(payment.kind || payment.service || '');
    await db().collection('users').doc(String(payment.uid)).collection('notifications').doc(`payment_${payment.id}`).set({
      title: titles[kind] || 'تم تأكيد الدفع',
      body: `${payment.title || 'العملية'} — ${round2(payment.amount)} ${payment.currency || 'ج.م'}`,
      type: 'payment_completed', paymentId: String(payment.id || ''), service: kind,
      read: false, createdAt: FV().serverTimestamp(),
    }, { merge: true });
  } catch (e) { console.warn('payment notification failed', e?.message); }
  if (result && result.state !== 'applied') {
    console.error('entitlement not applied', payment.id, result);
  }
}

/** يبحث عن عملية دفع من بيانات المزوّد (merchant_order_id / order id / رقم العملية). */
async function findPaymentForTransaction(obj) {
  // POST (webhook) بيجي متداخل: obj.order.merchant_order_id — وGET (صفحة الرجوع) بيجي مسطّح.
  const orderNumber = String(obj?.order?.merchant_order_id || obj?.merchant_order_id || '').trim();
  if (orderNumber) {
    const s = await db().collection('payments').where('orderNumber', '==', orderNumber).limit(1).get();
    if (!s.empty) return { id: s.docs[0].id, ...s.docs[0].data() };
  }
  const providerOrderId = String(obj?.order?.id || obj?.order_id || '').trim();
  if (providerOrderId) {
    const s = await db().collection('payments').where('providerOrderId', '==', providerOrderId).limit(1).get();
    if (!s.empty) return { id: s.docs[0].id, ...s.docs[0].data() };
  }
  const txId = String(obj?.id || '').trim();
  if (txId) {
    const s = await db().collection('payments').where('providerTxId', '==', txId).limit(1).get();
    if (!s.empty) return { id: s.docs[0].id, ...s.docs[0].data() };
  }
  return null;
}

/**
 * يعالج حدثًا من باي موب بعد التحقق من الـHMAC.
 * mode: 'post' (webhook) أو 'get' (صفحة الرجوع).
 */
async function handleProviderEvent({ payload, hmac, mode = 'post' }) {
  const cfg = await loadPaymentSettings();
  const check = paymob.verifyTransactionHmac(cfg, payload, hmac, mode);
  if (!check.ok) {
    return { ok: false, httpStatus: check.reason === 'config/missing-hmac-secret' ? 500 : 401, error: check.reason };
  }
  const obj = mode === 'get' ? payload : payload?.obj || payload;
  if (!obj || typeof obj !== 'object') return { ok: false, httpStatus: 400, error: 'invalid/payload' };

  const payment = await findPaymentForTransaction(obj);
  if (!payment) return { ok: true, ignored: true, reason: 'payment_not_found', txId: String(obj.id || '') };

  // استرداد أُبلغ عنه من المزوّد: نسجّله ونحدّث حالة العملية.
  if (obj.is_refunded === true || obj.is_refund === true) {
    await db().collection('payments').doc(payment.id).set({
      status: 'refunded', refundedAt: FV().serverTimestamp(),
      providerRefundTxId: String(obj.id || ''), updatedAt: FV().serverTimestamp(),
    }, { merge: true });
    return { ok: true, paymentId: payment.id, refunded: true };
  }

  const success = obj.success === true || String(obj.success) === 'true';
  const pending = obj.pending === true || String(obj.pending) === 'true';
  if (!success || pending) {
    await db().collection('payments').doc(payment.id).set({
      status: payment.status === 'completed' ? 'completed' : 'rejected',
      rejectReason: pending ? 'provider_pending' : 'provider_declined',
      lastProviderEventAt: FV().serverTimestamp(), updatedAt: FV().serverTimestamp(),
    }, { merge: true });
    return { ok: true, paymentId: payment.id, paid: false, reason: pending ? 'pending' : 'declined' };
  }

  const amount = Number(obj.amount_cents) / 100;
  const res = await confirmPayment({
    paymentId: payment.id, providerTxId: String(obj.id || ''), providerKey: 'paymob',
    amount, paidAtMs: obj.created_at ? Date.parse(obj.created_at) : undefined,
    source: mode === 'get' ? 'redirect' : 'webhook', raw: obj,
  });
  return { ok: true, paymentId: payment.id, paid: true, ...res };
}

/** اعتماد يدوي من شاشة المراجعة (تحويل فودافون كاش/إنستاباي أو مراجعة عملية). */
async function approvePayment({ paymentId, providerTxId, amount, actorUid, note = '' }) {
  const id = String(paymentId || '').trim();
  const snap = await db().collection('payments').doc(id).get();
  if (!snap.exists) throw new PaymentError('not-found', 'عملية الدفع غير موجودة');
  const p = snap.data() || {};
  if (p.status === 'completed') return { ok: true, alreadyDone: true };
  const txId = String(providerTxId || p.manualTxId || `manual_${id}`).trim();
  const res = await confirmPayment({
    paymentId: id, providerTxId: txId, providerKey: p.providerKey || 'manual',
    amount: amount === undefined ? p.amount : amount, source: 'admin', actorUid,
    raw: { note: String(note || '').slice(0, 500) },
  });
  await db().collection('payments').doc(id).set({
    manualReview: { approvedBy: String(actorUid || ''), approvedAtMs: Date.now(), note: String(note || '').slice(0, 500) },
  }, { merge: true });
  return res;
}

/** رفض عملية من شاشة المراجعة (بلا أي تفعيل). */
async function rejectPayment({ paymentId, actorUid, reason }) {
  const id = String(paymentId || '').trim();
  if (!String(reason || '').trim()) throw new PaymentError('invalid/reason', 'اكتب سبب الرفض');
  const cur = await db().collection('payments').doc(id).get();
  if (!cur.exists) throw new PaymentError('not-found', 'عملية الدفع غير موجودة');
  if (cur.data()?.status === 'completed') throw new PaymentError('failed-precondition', 'العملية مدفوعة ومتفعّلة — استخدم الاسترداد بدل الرفض');
  await db().collection('payments').doc(id).set({
    status: 'rejected', rejectReason: 'admin_rejected', rejectNote: String(reason).slice(0, 300),
    rejectedAt: FV().serverTimestamp(), rejectedBy: String(actorUid || ''),
  }, { merge: true });
  return { ok: true, paymentId: id };
}

/** استرداد: ينفّذه المزوّد (باي موب) ويكتب سطر استرداد في الدفتر. */
async function refundPayment({ paymentId, amount, reason, actorUid, skipProvider = false }) {
  const id = String(paymentId || '').trim();
  const snap = await db().collection('payments').doc(id).get();
  if (!snap.exists) throw new PaymentError('not-found', 'عملية الدفع غير موجودة');
  const payment = { id, ...snap.data() };
  if (payment.status !== 'completed') throw new PaymentError('failed-precondition', 'لا يمكن استرداد عملية غير مكتملة');

  const ledgerId = String(payment.ledgerEntryId || '');
  if (!ledgerId) throw new PaymentError('failed-precondition', 'العملية مالهاش سطر في الدفتر');

  const want = amount === undefined || amount === null ? round2(payment.amount) : round2(amount);
  if (!(want > 0) || want > round2(payment.amount) + 0.001) throw new PaymentError('invalid/amount', 'مبلغ الاسترداد غير صحيح');

  const cfg = await loadPaymentSettings();
  let providerRefundTxId = '';
  if (!skipProvider && payment.providerKey === 'paymob' && payment.providerTxId) {
    const r = await paymob.refund(cfg, { transactionId: payment.providerTxId, amountCents: paymob.toCents(want) });
    providerRefundTxId = String(r?.id || '');
  }

  let written = null;
  await db().runTransaction(async (t) => {
    written = await ledger.writeRefund(t, {
      originalId: ledgerId, amount: want, reason, actorUid,
      providerKey: payment.providerKey, providerTxId: providerRefundTxId,
      paymentId: id, source: skipProvider ? 'admin_manual' : 'provider',
    });
    const full = want >= round2(payment.amount) - 0.001;
    t.set(db().collection('payments').doc(id), {
      status: full ? 'refunded' : 'partially_refunded',
      refundedAmount: round2(Number(payment.refundedAmount || 0) + want),
      refundedAt: FV().serverTimestamp(),
      refundReason: String(reason || '').slice(0, 300),
      refundedBy: String(actorUid || ''),
      providerRefundTxId,
      updatedAt: FV().serverTimestamp(),
    }, { merge: true });
  });

  // إيقاف الاستحقاق عند الاسترداد الكامل
  if (want >= round2(payment.amount) - 0.001) {
    try {
      if (payment.kind === 'course') {
        await db().collection('purchases').doc(`${payment.uid}_${payment.refId || payment.courseId}`).set({ status: 'refunded', refundedAt: FV().serverTimestamp() }, { merge: true });
      }
      await db().collection('payments').doc(id).set({ entitlement: { state: 'revoked', atMs: Date.now(), reason: 'refund' } }, { merge: true });
    } catch (e) { console.warn('revoke after refund failed', e?.message); }
  }
  return { ok: true, paymentId: id, refunded: want, ledgerEntryId: written?.id || '', providerRefundTxId };
}

/** حالة عملية للمستخدم أو للأدمن. */
async function getStatus({ paymentId, orderNumber, uid }) {
  let doc = null;
  if (paymentId) {
    const s = await db().collection('payments').doc(String(paymentId)).get();
    if (s.exists) doc = { id: s.id, ...s.data() };
  } else if (orderNumber) {
    const s = await db().collection('payments').where('orderNumber', '==', String(orderNumber)).limit(1).get();
    if (!s.empty) doc = { id: s.docs[0].id, ...s.docs[0].data() };
  }
  if (!doc) return { ok: false, status: 'not_found' };
  if (uid && String(doc.uid) !== String(uid)) return { ok: false, status: 'forbidden' };
  return {
    ok: true, paymentId: doc.id, orderNumber: doc.orderNumber, status: doc.status,
    service: doc.service, refId: doc.refId, amount: doc.amount, currency: doc.currency,
    method: doc.method, methodLabel: doc.methodLabel,
    entitlement: doc.entitlement?.state || '', createdAt: doc.createdAt || null, paidAt: doc.paidAt || null,
  };
}

/** تسجيل تحويل يدوي من شاشة المراجعة (فودافون كاش/إنستاباي/تحويل بنكي) — بدون بوت. */
async function recordManualTransfer({ actorUid, uid, service, refId, meta = {}, amount, method, txId, note = '', customer = {} }) {
  const userId = String(uid || '').trim();
  if (!userId) throw new PaymentError('invalid/user', 'المستخدم مطلوب');
  if (isForbiddenMethod(method)) throw new PaymentError('invalid/method', 'طريقة الدفع دي ممنوعة');
  if (!(round2(amount) > 0)) throw new PaymentError('invalid/amount', 'المبلغ غير صحيح');
  const cfg = await loadPaymentSettings();
  const charge = await resolveCharge({ service, refId, uid: userId, meta, currency: cfg.currency }).catch((e) => {
    // التحويل اليدوي مسموح لو الخدمة مش قابلة للتسعير الآلي (مبلغ يدوي صريح)
    if (e instanceof AmountError) return { service, kind: service, refId: String(refId || ''), amount: round2(amount), currency: cfg.currency, title: String(meta.title || service), meta };
    throw e;
  });
  const paymentRef = db().collection('payments').doc();
  const orderNumber = orderNumberFor(paymentRef.id);
  await paymentRef.set({
    orderNumber, uid: userId, userName: String(customer.name || ''), email: String(customer.email || ''), phone: String(customer.phone || ''),
    service: charge.service, kind: charge.kind, refId: charge.refId,
    courseId: charge.kind === 'course' ? charge.refId : '', title: charge.title,
    amount: round2(amount) || charge.amount, currency: charge.currency,
    status: 'pending_verification', provider: 'manual', providerKey: String(method),
    method: String(method), methodLabel: String(meta.methodLabel || method),
    manualTxId: String(txId || '').slice(0, 120),
    meta: charge.meta || {}, source: 'admin', recordedBy: String(actorUid || ''),
    manualReview: { recordedBy: String(actorUid || ''), recordedAtMs: Date.now(), note: String(note || '').slice(0, 500) },
    createdAt: FV().serverTimestamp(), updatedAt: FV().serverTimestamp(),
  });
  return { ok: true, paymentId: paymentRef.id, orderNumber, status: 'pending_verification' };
}

/** قائمة إدارية لشاشة مراجعة العمليات. */
async function listPayments({ status, service, provider, uid, limit = 50 } = {}) {
  let q = db().collection('payments');
  if (status) q = q.where('status', '==', String(status));
  if (service) q = q.where('service', '==', String(service));
  if (provider) q = q.where('providerKey', '==', String(provider));
  if (uid) q = q.where('uid', '==', String(uid));
  q = q.orderBy('createdAt', 'desc');
  const snap = await q.limit(Math.min(200, Math.max(1, Number(limit) || 50))).get();
  return snap.docs.map((d) => {
    const p = d.data() || {};
    return {
      id: d.id, orderNumber: p.orderNumber, uid: p.uid, userName: p.userName,
      service: p.service, refId: p.refId, title: p.title, amount: p.amount, currency: p.currency,
      status: p.status, providerKey: p.providerKey, method: p.method, methodLabel: p.methodLabel,
      entitlement: p.entitlement?.state || '', createdAt: p.createdAt || null, paidAt: p.paidAt || null,
    };
  });
}

/** تحويل العمليات المعلّقة القديمة إلى expired. */
async function expireStalePayments({ olderThanMinutes = INTENT_TTL_MINUTES } = {}) {
  const cutoff = admin.firestore.Timestamp.fromMillis(Date.now() - olderThanMinutes * 60000);
  const snap = await db().collection('payments')
    .where('status', '==', 'pending_verification').where('createdAt', '<', cutoff).limit(200).get();
  let n = 0;
  for (const d of snap.docs) {
    const p = d.data() || {};
    if (p.providerKey === 'manual') continue; // التحويل اليدوي مستني مراجعة، مش صلاحية
    await d.ref.set({ status: 'expired', expiredAt: FV().serverTimestamp() }, { merge: true });
    n++;
  }
  return { ok: true, expired: n };
}

/**
 * تسوية: يسأل باي موب عن العمليات المعلّقة اللي ليها نيّة مسجّلة (شبكة أمان للـwebhook).
 */
async function reconcilePending({ limit = 20 } = {}) {
  const cfg = await loadPaymentSettings();
  if (!cfg.paymob.apiKey) return { ok: false, error: 'config/missing-api-key', checked: 0 };
  const snap = await db().collection('payments')
    .where('status', '==', 'pending_verification').orderBy('createdAt', 'desc').limit(limit).get();
  let confirmed = 0;
  for (const d of snap.docs) {
    const p = d.data() || {};
    if (!p.orderNumber) continue;
    try {
      // الاستعلام بالـmerchant_order_id (رقم طلبنا) لأن رقم عملية باي موب مش معروف قبل التأكيد
      const inquiry = await paymob.inquiryByOrder(cfg, { merchantOrderId: p.orderNumber, orderId: p.providerOrderId });
      const obj = inquiry?.obj || inquiry;
      if (!obj || !(obj.success === true) || obj.pending === true) continue;
      await confirmPayment({ paymentId: d.id, providerTxId: String(obj.id || ''), amount: Number(obj.amount_cents) / 100, source: 'reconcile', raw: obj });
      confirmed++;
    } catch (e) { console.warn('reconcile failed', d.id, e?.message); }
  }
  return { ok: true, checked: snap.size, confirmed };
}

module.exports = {
  PaymentError,
  createIntent,
  confirmPayment,
  handleProviderEvent,
  findPaymentForTransaction,
  approvePayment,
  rejectPayment,
  refundPayment,
  getStatus,
  recordManualTransfer,
  listPayments,
  expireStalePayments,
  reconcilePending,
  ledger,
  entitlements,
  FORBIDDEN_METHODS,
};
