/**
 * المحفظة (شحن عبر باي موب + دفع من الرصيد) + مراجعة عمليات الدفع (للأدمن) + الاستعلام عن الحالة
 * + الصرف من المستحقات (SHR-20). باي موب هي الوسيلة الوحيدة: مفيش فودافون كاش ولا تحويل يدوي بإيصال.
 */
const { onCall, HttpsError } = require('./shim').https;
const admin = require('firebase-admin');
const pv = require('./payment-verify');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;

const reqUid = (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  return uid;
};
const isAdminReq = async (request) => {
  const uid = request.auth?.uid;
  if (!uid) return false;
  const p = (await db.collection('users').doc(uid).get()).data() || {};
  return request.auth.token?.admin === true || p.isAdmin === true || p.role === 'admin';
};
const accountsOf = (m) => {
  const list = Array.isArray(m?.accounts) ? m.accounts : [];
  const out = list.map((a) => ({ label: String(a?.label || ''), number: String(a?.number || '') })).filter((a) => a.number);
  if (!out.length && m?.accountNumber) out.push({ label: String(m.name || ''), number: String(m.accountNumber) });
  return out;
};

/**
 * مراجعة يدوية لعملية وصلت من بوابة الدفع (للأدمن):
 *  accept  → ربطها بطلب معلّق (paymentId) وتفعيله (يتجاوز مطابقة الرقم/الوقت فقط، ولا يتجاوز منع التكرار)
 *  reject  → رفضها
 */
exports.adminReviewPayment = onCall(async (request) => {
  if (!(await isAdminReq(request))) throw new HttpsError('permission-denied', 'للأدمن فقط');
  const txDocId = String(request.data?.txDocId || '').trim();
  const action = String(request.data?.action || '').trim();
  const note = String(request.data?.note || '').trim().slice(0, 300);
  if (!txDocId || !['accept', 'reject'].includes(action)) throw new HttpsError('invalid-argument', 'بيانات غير صحيحة');
  const txRef = db.collection('telegramTransactions').doc(txDocId);
  const txSnap = await txRef.get();
  if (!txSnap.exists) throw new HttpsError('not-found', 'العملية غير موجودة');
  const tx = txSnap.data() || {};
  if (tx.reviewStatus === 'accepted') throw new HttpsError('failed-precondition', 'العملية مقبولة بالفعل');

  if (action === 'reject') {
    await txRef.update({ used: true, reviewStatus: 'rejected', rejectReason: note || 'admin_rejected', reviewedBy: request.auth.uid, reviewedAt: FV.serverTimestamp() });
    await db.collection('adminLogs').add({ action: 'payment_review_reject', txDocId, adminUid: request.auth.uid, reason: note, timestamp: FV.serverTimestamp() });
    return { ok: true, reviewStatus: 'rejected' };
  }
  const paymentId = String(request.data?.paymentId || '').trim();
  if (!paymentId) throw new HttpsError('invalid-argument', 'اختر الطلب المراد ربط العملية به');
  if (tx.used) throw new HttpsError('failed-precondition', 'هذه العملية مستخدمة أو مرفوضة ولا يمكن قبولها');
  const r = await pv.confirmPaymentWithTx(paymentId, txDocId, { force: true, adminUid: request.auth.uid });
  if (r.duplicate) throw new HttpsError('failed-precondition', 'رقم العملية مستخدم من قبل لنفس طريقة الدفع — تم رفض الطلب كعملية مكررة');
  if (!r.ok) throw new HttpsError('failed-precondition', 'تعذر الربط: تأكد أن الطلب ما زال بانتظار التحقق');
  await db.collection('adminLogs').add({ action: 'payment_review_accept', txDocId, paymentId, adminUid: request.auth.uid, timestamp: FV.serverTimestamp() });
  return { ok: true, reviewStatus: 'accepted' };
});

/** طلبات معلّقة يمكن ربط عملية بها (لقائمة الاختيار في صفحة المراجعة). */
exports.adminListPendingPayments = onCall(async (request) => {
  if (!(await isAdminReq(request))) throw new HttpsError('permission-denied', 'للأدمن فقط');
  const snap = await db.collection('payments').where('status', '==', 'pending_verification').limit(100).get();
  return { items: snap.docs.map((d) => { const p = d.data(); return { id: d.id, orderNumber: p.orderNumber || '', amount: p.amount, courseName: p.courseName || '', type: p.type || 'course', paymentPhone: p.paymentPhone || '', userName: p.userName || '' }; }) };
});

/** الاستعلام عن حالة عملية (تمت / لم تتم / قيد التنفيذ / غير موجودة). */
exports.adminCheckTransactionStatus = onCall(async (request) => {
  if (!(await isAdminReq(request))) throw new HttpsError('permission-denied', 'للأدمن فقط');
  const txId = String(request.data?.txId || '').trim();
  const orderNumber = String(request.data?.orderNumber || '').trim();
  if (!txId && !orderNumber) throw new HttpsError('invalid-argument', 'اكتب رقم العملية أو رقم الطلب');
  let providerKey = String(request.data?.providerKey || '').trim();
  if (!providerKey && request.data?.provider) {
    const p = pv.matchProvider(await pv.loadProviders(), '', String(request.data.provider));
    providerKey = p?.key || '';
  }
  return pv.checkTransactionStatus({ txId, providerKey, orderNumber, amount: request.data?.amount });
});


/* ---------- بوابات الدفع (إدارة المحافظ): تُحفظ مع مزود الخدمة المطابق لتطبيق البوابة/البوت ---------- */
const GROUPS = ['wallet', 'instapay', 'telda', 'card', 'bank'];

/** يعيد حساب مزود الدفع (paymentProviders) من البوابات الحالية: مفعّل لو فيه بوابة مفعّلة بنفس المزود. */
async function resyncProvider(providerKey) {
  if (!providerKey) return;
  const snap = await db.collection('paymentMethods').where('providerKey', '==', providerKey).get();
  const ref = db.collection('paymentProviders').doc(providerKey);
  if (snap.empty) { await ref.delete().catch(() => {}); return; }
  const docs = snap.docs.map((d) => d.data());
  const aliases = Array.from(new Set(docs.flatMap((m) => [m.providerName, m.name, ...(Array.isArray(m.senderAliases) ? m.senderAliases : [])]).map((x) => String(x || '').trim()).filter(Boolean)));
  await ref.set({ key: providerKey, name: String(docs[0].providerName || ''), aliases, active: docs.some((m) => m.active !== false), updatedAt: FV.serverTimestamp() }, { merge: true });
  pv.loadProviders(true).catch(() => {});
}

exports.adminSaveGateway = onCall(async (request) => {
  if (!(await isAdminReq(request))) throw new HttpsError('permission-denied', 'للأدمن فقط');
  const d = request.data || {};
  const id = String(d.id || '').trim();
  const group = String(d.group || '').trim();
  const name = String(d.name || '').trim().slice(0, 80);
  const providerName = String(d.providerName || '').trim().slice(0, 80);
  const providerKey = String(d.providerKey || '').trim();
  const number = String(d.number || '').trim().slice(0, 40);
  const logoUrl = String(d.logoUrl || '');
  if (!GROUPS.includes(group)) throw new HttpsError('invalid-argument', 'اختر مجموعة الدفع');
  if (!name) throw new HttpsError('invalid-argument', 'اكتب اسم الخدمة');
  if (providerName.length < 3 || !/^[A-Za-z0-9_]+$/.test(providerKey)) throw new HttpsError('invalid-argument', 'اكتب اسم مزود الخدمة (3 أحرف على الأقل)');
  if (number.replace(/[^\d+]/g, '').length < 5) throw new HttpsError('invalid-argument', 'اكتب الرقم الذي سيتم التحويل عليه');
  if (logoUrl && (!/^data:image\/(png|jpeg|webp);base64,/.test(logoUrl) || logoUrl.length > 150000)) throw new HttpsError('invalid-argument', 'صورة المزود غير صالحة أو كبيرة');

  const data = {
    group, name, providerName, providerKey, accountNumber: number, accounts: [{ label: name, number }],
    logoUrl, sortOrder: Number(d.sortOrder) || 1, active: d.active !== false, updatedAt: FV.serverTimestamp(),
  };
  let oldKey = '';
  let ref;
  if (id) {
    ref = db.collection('paymentMethods').doc(id);
    const old = await ref.get();
    if (!old.exists) throw new HttpsError('not-found', 'البوابة غير موجودة');
    oldKey = String(old.data()?.providerKey || '');
    await ref.set(data, { merge: true });
  } else {
    ref = db.collection('paymentMethods').doc();
    await ref.set({ ...data, createdAt: FV.serverTimestamp() });
  }
  await resyncProvider(providerKey);
  if (oldKey && oldKey !== providerKey) await resyncProvider(oldKey);
  return { ok: true, id: ref.id };
});

exports.adminDeleteGateway = onCall(async (request) => {
  if (!(await isAdminReq(request))) throw new HttpsError('permission-denied', 'للأدمن فقط');
  const id = String(request.data?.id || '').trim();
  if (!id) throw new HttpsError('invalid-argument', 'بيانات غير صحيحة');
  const ref = db.collection('paymentMethods').doc(id);
  const snap = await ref.get();
  if (!snap.exists) return { ok: true };
  const key = String(snap.data()?.providerKey || '');
  await ref.delete();
  await resyncProvider(key);
  return { ok: true };
});

// ---------------------------------------------------------------- المحفظة (Paymob هي الوسيلة الوحيدة)
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** رصيد المحفظة الحالي (قراءة فقط). */
async function readBalance(uid) {
  const [w, u] = await Promise.all([
    db.collection('wallets').doc(uid).get(),
    db.collection('users').doc(uid).get(),
  ]);
  const raw = Number(w.data()?.balance);
  const bal = Number.isFinite(raw) ? raw : (Number(u.data()?.balance) || 0);
  return round2(bal);
}

/** getMyWallet → { ok, balance, currency } (للتلات منصات). */
exports.getMyWallet = onCall(async (request) => {
  const uid = reqUid(request);
  return { ok: true, balance: await readBalance(uid), currency: 'EGP' };
});

/**
 * شحن المحفظة عبر باي موب: نيّة دفع بمبلغ يحدده المستخدم (10–100000)، والرصيد بيتضاف
 * لما العملية تتأكد (activateWalletTopup). مفيش أي وسيلة دفع قديمة هنا.
 * data: { amount, method? , source? }
 */
exports.createWalletTopup = onCall(async (request) => {
  const uid = reqUid(request);
  const amount = round2(request.data?.amount);
  if (!Number.isFinite(amount) || amount < 10 || amount > 100000) throw new HttpsError('invalid-argument', 'المبلغ يجب أن يكون بين 10 و100000 جنيه');
  try {
    const res = await require('../payments/adapter').createIntent({
      uid,
      service: 'wallet_topup',
      refId: uid,
      meta: { amount },
      method: String(request.data?.method || 'card'),
      source: String(request.data?.source || 'web'),
      idempotencyKey: String(request.data?.idempotencyKey || ''),
      customer: { name: request.auth?.token?.name || '', email: request.auth?.token?.email || '' },
    });
    return { ok: true, paymentId: res.paymentId, orderNumber: res.orderNumber, checkoutUrl: res.checkoutUrl, amount: res.amount, currency: res.currency };
  } catch (e) {
    const code = String(e?.code || '');
    const msg = e?.message || 'تعذر بدء عملية الشحن';
    throw new HttpsError(code.startsWith('config/') ? 'failed-precondition' : 'invalid-argument', msg);
  }
});

/**
 * الدفع من رصيد المحفظة لأي خدمة. السعر بيتحسب على السيرفر (amounts.resolveCharge)،
 * والخصم والتفعيل في نفس العملية: لو التفعيل فشل المبلغ بيرجع للرصيد فورًا.
 * data: { service|kind, refId|id, meta?, source? }
 */
exports.payFromWallet = onCall(async (request) => {
  const uid = reqUid(request);
  const service = String(request.data?.service || request.data?.kind || '').trim();
  const refId = String(request.data?.refId || request.data?.id || '').trim();
  const meta = request.data?.meta && typeof request.data.meta === 'object' ? request.data.meta : {};
  if (!service) throw new HttpsError('invalid-argument', 'نوع الخدمة مطلوب');
  if (service === 'wallet_topup') throw new HttpsError('invalid-argument', 'الشحن بيتعمل من بوابة الدفع مش من الرصيد');

  let charge;
  try {
    charge = await require('../payments/amounts').resolveCharge({ service, refId, uid, meta });
  } catch (e) {
    throw new HttpsError('failed-precondition', e?.message || 'تعذر حساب المبلغ');
  }

  const userRef = db.collection('users').doc(uid);
  const walletRef = db.collection('wallets').doc(uid);
  const paymentRef = db.collection('payments').doc();
  const orderNumber = `WL-${Date.now().toString(36).toUpperCase()}-${paymentRef.id.slice(0, 6).toUpperCase()}`;
  const providerTxId = `wallet_${paymentRef.id}`;
  let balanceAfter = 0;

  await db.runTransaction(async (t) => {
    const [w, u] = [await t.get(walletRef), await t.get(userRef)];
    const raw = Number(w.data()?.balance);
    const cur = Number.isFinite(raw) ? raw : (Number(u.data()?.balance) || 0);
    if (cur + 0.0001 < charge.amount) {
      throw new HttpsError('failed-precondition', `رصيد المحفظة غير كافٍ. المطلوب ${charge.amount} جنيه ورصيدك ${round2(cur)} جنيه.`);
    }
    balanceAfter = round2(cur - charge.amount);
    // كل القراءات قبل أي كتابة
    await require('../payments/ledger').writeCharge(t, {
      uid, kind: charge.kind, refId: charge.refId, amount: charge.amount,
      providerKey: 'wallet', providerTxId, orderNumber, paymentId: paymentRef.id,
      method: 'wallet', methodLabel: 'رصيد المحفظة', source: String(request.data?.source || 'web'),
    });
    t.set(walletRef, { balance: balanceAfter, updatedAt: FV.serverTimestamp() }, { merge: true });
    t.set(userRef, { balance: balanceAfter, updatedAt: FV.serverTimestamp() }, { merge: true });
    t.set(paymentRef, {
      orderNumber, uid, service: charge.service, kind: charge.kind, refId: charge.refId,
      courseId: charge.kind === 'course' ? charge.refId : '',
      courseName: charge.kind === 'course' ? charge.title : '',
      title: charge.title, amount: charge.amount, currency: charge.currency,
      status: 'completed', method: 'wallet', methodLabel: 'رصيد المحفظة', provider: 'wallet', providerKey: 'wallet',
      providerTxId, meta: charge.meta || {}, source: String(request.data?.source || 'web'),
      createdAt: FV.serverTimestamp(), paidAt: FV.serverTimestamp(), updatedAt: FV.serverTimestamp(),
      ...(charge.kind === 'storage_addon' ? { addonGb: Number(charge.meta?.gb || 0), addonApplied: false } : {}),
    });
  });

  const payment = {
    id: paymentRef.id, uid, kind: charge.kind, service: charge.service, refId: charge.refId,
    amount: charge.amount, currency: charge.currency, meta: charge.meta || {},
    method: 'wallet', methodLabel: 'رصيد المحفظة', orderNumber,
  };
  const ent = await require('../payments/entitlements').applyEntitlement(payment, null)
    .catch((e) => ({ state: 'failed', details: String(e?.message || e).slice(0, 300) }));

  if (ent.state !== 'applied') {
    await db.runTransaction(async (t) => {
      const w = await t.get(walletRef);
      const cur = Number(w.data()?.balance) || 0;
      const back = round2(cur + charge.amount);
      t.set(walletRef, { balance: back, updatedAt: FV.serverTimestamp() }, { merge: true });
      t.set(userRef, { balance: back, updatedAt: FV.serverTimestamp() }, { merge: true });
      t.set(paymentRef, {
        status: 'refunded',
        entitlement: { state: 'failed', details: String(ent.details || '').slice(0, 300), atMs: Date.now() },
        refundReason: 'entitlement_failed',
      }, { merge: true });
    });
    throw new HttpsError('internal', 'تعذر تفعيل الخدمة — تم إرجاع المبلغ إلى رصيدك');
  }

  await paymentRef.set({ entitlement: { state: ent.state, handler: String(ent.handler || ''), atMs: Date.now() } }, { merge: true });
  return { ok: true, paymentId: paymentRef.id, orderNumber, amount: charge.amount, balance: balanceAfter, kind: charge.kind };
});

// ---------------------------------------------------------------- السحب من المستحقات (SHR-20)
// السحب بيتحقق من مجموع سطور المستحقات المتاحة، مش من رصيد المحفظة.
const MIN_PAYOUT = 50;                 // حد أدنى للطلب (نفس القيمة السابقة) — مش مرتبط برصيد
const E_WALLET_METHODS = ['wallet', 'balance', 'vodafone_cash', 'etisalat_cash', 'orange_cash', 'instapay_wallet', 'e_wallet', 'محفظة'];
const PAYABLE_KINDS = ['istifham_share', 'session_share', 'course_share', 'refund_due', 'compensation'];

/**
 * سطور المستحقات المتاحة للحساب (مش محجوزة لطلب سحب)، الأقدم الأول.
 * sessionEarnings: حصص الجلسات (status=available). ledgerEntries: حصص الكورسات والاسترداد المستحق والتعويض.
 */
async function availableEarningRows(uid, tx) {
  const out = [];
  const collect = (coll, filter) => {
    const q = db().collection(coll).where('uid', '==', uid).limit(300);
    return (tx ? tx.get(q) : q.get()).then((snap) => {
      snap.docs.forEach((d) => {
        const r = d.data() || {};
        if (!filter(r)) return;
        out.push({ coll, ref: d.ref, id: d.id, amount: round2(r.amount), atMs: Number(r.heldAtMs || r.atMs || 0) || 0 });
      });
    });
  };
  await collect('sessionEarnings', (r) => String(r.status || '') === 'available' && !r.payoutId);
  await collect('ledgerEntries', (r) => {
    if (!PAYABLE_KINDS.includes(String(r.kind || ''))) return false;
    const st = String(r.status || '');
    return (st === 'available' || st === 'settled') && !r.payoutId;
  });
  return out.sort((a, b) => (a.atMs || 0) - (b.atMs || 0));
}

/**
 * طلب صرف من المستحقات على الحساب البنكي المسجل (SHR-20).
 * data: { amount, bankName, accountNumber|iban, accountHolder?, method? }
 * - الحساب البنكي إلزامي (اسم البنك + رقم الحساب/IBAN) — مفيش صرف على محفظة إلكترونية.
 * - المبلغ لازم يكون متاح (sum available) — الزيادة مرفوضة برسالة فيها المتاح.
 * - السطور بتتحجز بالـpayoutId فورًا، وبتتحول paid_out عند إتمام الصرف.
 */
exports.requestPayout = onCall(async (request) => {
  const uid = reqUid(request);
  const amount = round2(request.data?.amount);
  const bankName = String(request.data?.bankName || '').trim().slice(0, 80);
  const accountNumber = String(request.data?.accountNumber || request.data?.iban || '').trim().slice(0, 60);
  const accountHolder = String(request.data?.accountHolder || '').trim().slice(0, 80);
  const method = String(request.data?.method || 'bank').trim().toLowerCase();

  const me = (await db.collection('users').doc(uid).get()).data() || {};
  const isMufhem = me.role === 'mufhem' || me.mode === 'mofahhem' || me.accountType === 'mofahhem' || me.isAdmin === true;
  if (!isMufhem) throw new HttpsError('permission-denied', 'سحب المستحقات متاح للمفهمين فقط');
  await require('./identity')._requireVerifiedIdentity(uid, 'withdraw', me);

  if (!Number.isFinite(amount) || amount <= 0 || amount < MIN_PAYOUT) throw new HttpsError('invalid-argument', `أقل مبلغ للسحب ${MIN_PAYOUT} جنيه`);
  if (!bankName) throw new HttpsError('invalid-argument', 'اسم البنك مطلوب — الصرف على الحساب البنكي فقط');
  if (accountNumber.replace(/[^0-9A-Za-z]/g, '').length < 6) throw new HttpsError('invalid-argument', 'رقم الحساب أو IBAN غير صحيح');
  if (E_WALLET_METHODS.includes(method)) throw new HttpsError('failed-precondition', 'الصرف على الحساب البنكي فقط — مفيش صرف على محفظة إلكترونية');

  const open = await db.collection('payoutRequests').where('userId', '==', uid).limit(20).get();
  const openCount = open.docs.filter((d) => ['pending', 'approved'].includes(String(d.data()?.status || ''))).length;
  if (openCount >= 3) throw new HttpsError('resource-exhausted', 'لديك طلبات سحب معلّقة كثيرة');

  const payoutRef = db.collection('payoutRequests').doc();
  let reservedCount = 0;
  await db.runTransaction(async (tx) => {
    const rows = await availableEarningRows(uid, tx);
    const total = round2(rows.reduce((a, r) => a + r.amount, 0));
    if (total + 0.001 < amount) throw new HttpsError('failed-precondition', `المتاح للسحب ${total.toFixed(2)} جنيه — المبلغ المطلوب أكبر من المتاح`);
    let need = amount;
    const picked = [];
    for (const row of rows) {
      if (need <= 0.001) break;
      picked.push(row);
      need = round2(need - row.amount);
    }
    reservedCount = picked.length;
    const nowMs = Date.now();
    tx.set(payoutRef, {
      userId: uid,
      userName: String(me.fullName || me.name || ''),
      userEmail: String(me.email || ''),
      amount,
      status: 'pending',
      method: 'bank',
      bankName,
      accountHolder: accountHolder || String(me.fullName || me.name || ''),
      transferTarget: accountNumber,
      accountMasked: `•••• ${accountNumber.replace(/[^0-9A-Za-z]/g, '').slice(-4)}`,
      reservedRows: picked.map((r) => ({ coll: r.coll, id: r.id, amount: r.amount })),
      requestedAtMs: nowMs,
      timestamp: new Date(nowMs).toISOString(),
    });
    picked.forEach((r) => tx.update(r.ref, { payoutId: payoutRef.id, payoutReservedAtMs: nowMs }));
  });
  return { ok: true, payoutId: payoutRef.id, amount, reserved: reservedCount, status: 'pending' };
});

/** توافق خلفي: الاسم القديم بيوصل لنفس الدالة (من المستحقات، مش من رصيد). */
exports.requestWithdrawal = exports.requestPayout;

/**
 * الأدمن: مسارين على نفس الطلب (SHR-20 + WEB-18)
 *  action='approve'  → pending ⇒ approved (قبل التحويل)
 *  action='complete' → pending|approved ⇒ completed مع paidAt والإيصال، وسطور المستحقات المحجوزة تبقى paid_out
 * الاتنين بيتسجلوا في adminLogs.
 */
exports.adminCompletePayout = onCall(async (request) => {
  reqUid(request);
  if (!(await isAdminReq(request))) throw new HttpsError('permission-denied', 'للأدمن فقط');
  const id = String(request.data?.payoutId || '').trim();
  const action = String(request.data?.action || 'complete').trim();
  const receiptUrl = String(request.data?.receiptUrl || '').trim();
  const note = String(request.data?.note || '').trim().slice(0, 300);
  if (!id) throw new HttpsError('invalid-argument', 'الطلب غير محدد');
  const ref = db.collection('payoutRequests').doc(id);

  if (action === 'approve') {
    await db.runTransaction(async (tx) => {
      const s = await tx.get(ref);
      if (!s.exists) throw new HttpsError('not-found', 'الطلب غير موجود');
      if (String(s.data()?.status || '') !== 'pending') throw new HttpsError('failed-precondition', 'الطلب مش في حالة معلقة');
      tx.update(ref, { status: 'approved', approvedAtMs: Date.now(), approvedBy: request.auth.uid });
    });
    await db.collection('adminLogs').add({ action: 'payout_approve', payoutId: id, adminUid: request.auth.uid, timestamp: FV.serverTimestamp() });
    return { ok: true, status: 'approved' };
  }

  if (!receiptUrl && !note) throw new HttpsError('invalid-argument', 'ارفع صورة الإيصال أو اكتب رقم عملية التحويل');
  let reserved = [];
  await db.runTransaction(async (tx) => {
    const s = await tx.get(ref);
    if (!s.exists) throw new HttpsError('not-found', 'الطلب غير موجود');
    const d = s.data() || {};
    if (!['pending', 'approved'].includes(String(d.status || ''))) throw new HttpsError('failed-precondition', 'تمت معالجة هذا الطلب من قبل');
    reserved = Array.isArray(d.reservedRows) ? d.reservedRows : [];
    const nowMs = Date.now();
    tx.update(ref, {
      status: 'completed', receiptUrl, receiptNote: note, completedBy: request.auth.uid,
      completedAt: new Date(nowMs).toISOString(), paidAtMs: nowMs,
      ...(String(d.status) === 'pending' ? { approvedAtMs: nowMs, approvedBy: request.auth.uid } : {}),
    });
    reserved.forEach((row) => {
      if (!row?.coll || !row?.id) return;
      tx.set(db().collection(String(row.coll)).doc(String(row.id)), { status: 'paid_out', payoutId: id, paidOutAtMs: nowMs }, { merge: true });
    });
  });
  await db.collection('adminLogs').add({ action: 'payout_complete', payoutId: id, adminUid: request.auth.uid, timestamp: FV.serverTimestamp() });
  return { ok: true, status: 'completed', releasedRows: reserved.length };
});

/** الأدمن: رفض طلب سحب — الحالة rejected والسبب يتسجل، والسطور المحجوزة بترجع متاحة (مفيش أي مبلغ بيرجع لرصيد). */
exports.adminRejectPayout = onCall(async (request) => {
  reqUid(request);
  if (!(await isAdminReq(request))) throw new HttpsError('permission-denied', 'للأدمن فقط');
  const id = String(request.data?.payoutId || '').trim();
  const reason = String(request.data?.reason || '').trim().slice(0, 300);
  if (!id || !reason) throw new HttpsError('invalid-argument', 'اكتب سبب الرفض');
  const ref = db.collection('payoutRequests').doc(id);
  let reserved = [];
  await db.runTransaction(async (tx) => {
    const s = await tx.get(ref);
    if (!s.exists) throw new HttpsError('not-found', 'الطلب غير موجود');
    const d = s.data() || {};
    if (!['pending', 'approved'].includes(String(d.status || ''))) throw new HttpsError('failed-precondition', 'تمت معالجة هذا الطلب من قبل');
    reserved = Array.isArray(d.reservedRows) ? d.reservedRows : [];
    tx.update(ref, { status: 'rejected', rejectionReason: reason, rejectedAtMs: Date.now(), rejectedBy: request.auth.uid });
    reserved.forEach((row) => {
      if (!row?.coll || !row?.id) return;
      tx.set(db().collection(String(row.coll)).doc(String(row.id)), { payoutId: FV.delete(), payoutReservedAtMs: FV.delete() }, { merge: true });
    });
  });
  await db.collection('adminLogs').add({ action: 'payout_reject', payoutId: id, adminUid: request.auth.uid, reason, timestamp: FV.serverTimestamp() });
  return { ok: true, status: 'rejected', releasedRows: reserved.length };
});
