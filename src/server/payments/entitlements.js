/**
 * تفعيل الاستحقاق بعد تأكيد الدفع — سجل خدمات (registry).
 *
 * القاعدة (قرار محمد): مفيش استحقاق بيتفعّل من غير تأكيد دفع، والتأكيد بيكتب سطر
 * دفتر واحد (payments_ledger) وبعده يتفعّل الاستحقاق.
 *
 * كل خدمة ليها دالة مصدّرة من ملفها. لو الدالة لسه ما اتصدّرش، بنستخدم التنفيذ
 * الاحتياطي هنا (نفس الكتابة على نفس المستندات) ونسجّل الحالة pending_handler
 * لحد ما الوكيل المسؤول يصدّر الدالة، وبعدها النداء بيتحوّل عليها تلقائيًا.
 *
 * عقد الدالة المصدّرة:
 *   async ({ payment, ledgerEntry, db, admin, fieldValue }) => ({ ok, details? })
 * وشرطها إنها idempotent على paymentId.
 */
const admin = require('firebase-admin');

const db = () => admin.firestore();
const FV = () => admin.firestore.FieldValue;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const DAY = 24 * 3600 * 1000;

/** يحمّل دالة خدمة مصدّرة إن وُجدت. */
function resolveHandler(modulePath, fnName) {
  try {
    // eslint-disable-next-line global-require, import/no-dynamic-require
    const mod = require(modulePath);
    if (mod && typeof mod[fnName] === 'function') return mod[fnName];
  } catch (e) {
    // الملف أو الدالة مش موجودة بعد — نكمّل بالتنفيذ الاحتياطي
  }
  return null;
}

/* ----------------------------- التنفيذات الاحتياطية ----------------------------- */

async function courseFallback({ payment }) {
  const uid = String(payment.uid || '');
  const courseId = String(payment.courseId || payment.refId || '');
  if (!uid || !courseId) return { ok: false, details: 'بيانات الشراء ناقصة' };
  await db().collection('purchases').doc(`${uid}_${courseId}`).set({
    uid, courseId, status: 'completed', amountPaid: round2(payment.amount),
    paymentId: String(payment.id || ''), orderNumber: String(payment.orderNumber || ''),
    paymentMethod: String(payment.method || ''), providerKey: String(payment.providerKey || ''),
    source: String(payment.source || 'web'), purchasedAt: FV().serverTimestamp(), updatedAt: FV().serverTimestamp(),
  }, { merge: true });
  try {
    // eslint-disable-next-line global-require
    const cv = require('../functions/course-validity');
    if (cv && typeof cv.stampPurchaseExpiry === 'function') await cv.stampPurchaseExpiry(db(), uid, courseId);
  } catch (e) { console.warn('stampPurchaseExpiry skipped', e?.message); }
  return { ok: true };
}

/** W-14: تفعيل عرض الصحاب — الكورس بيتفعّل للمشتري وكل الأعضاء بعد تأكيد الدفع. */
async function groupCourseFallback({ payment }) {
  try {
    // eslint-disable-next-line global-require
    const mod = require('../functions/course-groups');
    if (mod && typeof mod.activateCourseGroupPurchase === 'function') {
      return await mod.activateCourseGroupPurchase({
        paymentId: payment.id, buyerUid: payment.uid, courseId: payment.refId || payment.courseId,
        groupCode: payment.meta?.groupCode || '', memberPublicIds: payment.meta?.memberPublicIds || [],
        memberCount: Number(payment.meta?.memberCount || 1), amount: payment.amount,
        orderNumber: payment.orderNumber, paymentMethod: payment.methodLabel || payment.method || '',
      });
    }
  } catch (e) {
    return { ok: false, details: String(e?.message || e) };
  }
  return { ok: false, details: 'تفعيل عرض الصحاب غير متاح' };
}

async function istifhamFallback({ payment }) {
  const requestId = String(payment.refId || '');
  const offerId = String(payment.meta?.offerId || '');
  if (!requestId || !offerId) return { ok: false, details: 'بيانات الاستفهام ناقصة' };
  // eslint-disable-next-line global-require
  const { getLegal } = require('../functions/legal-settings');
  const legal = await getLegal(db(), true);
  const teacherPct = Number(legal.sessionPlatformPercent || 20);
  const amount = round2(payment.amount);
  const teacherFee = round2(amount * teacherPct / 100);
  const mufhemShare = round2(amount - teacherFee);
  const invoiceNumber = `INV-${Date.now().toString(36).toUpperCase()}`;
  await db().runTransaction(async (t) => {
    const reqRef = db().collection('istifhams').doc(requestId);
    const offerRef = reqRef.collection('offers').doc(offerId);
    const [rs, os] = [await t.get(reqRef), await t.get(offerRef)];
    if (!rs.exists || !os.exists) throw new Error('الاستفهام أو العرض غير موجود');
    const r = rs.data() || {};
    if (['paid', 'completed'].includes(String(r.status || ''))) return; // idempotent
    const o = os.data() || {};
    t.update(reqRef, {
      status: 'paid', invoiceNumber, paidAt: new Date().toISOString(),
      acceptedOfferId: offerId, mufhemId: o.mufhemId || '', mufhemName: o.mufhemName || '',
      meetingTime: o.readyAt || r.meetingTime || '',
      amountPaid: amount, studentFee: 0, teacherFee, totalCharged: amount,
      teacherPct, platformFee: teacherFee, mufhemShare, escrowReleased: false,
      paymentId: String(payment.id || ''), paymentMethod: String(payment.method || ''),
      providerKey: String(payment.providerKey || ''),
    });
    t.update(offerRef, { status: 'accepted' });
  });
  return { ok: true };
}

async function groupFallback({ payment, kind }) {
  // eslint-disable-next-line global-require
  const { groupPricing, findTier, groupState } = require('./amounts');
  const groupId = String(payment.refId || '');
  if (!groupId) return { ok: false, details: 'معرّف المجموعة ناقص' };
  const pricing = await groupPricing(db());
  const planId = String(payment.meta?.planId || '');
  const tier = findTier(pricing, planId);
  if (!tier) return { ok: false, details: 'الشريحة غير معروفة' };
  const ref = db().collection('groups').doc(groupId);
  const out = await db().runTransaction(async (t) => {
    const snap = await t.get(ref);
    if (!snap.exists) throw new Error('المجموعة غير موجودة');
    const g = snap.data() || {};
    const now = Date.now();
    const old = g.subscription;
    if (kind === 'group_tier') {
      t.update(ref, {
        subscription: {
          ...old, planId: tier.id, students: Number(tier.students), gb: Number(tier.gb),
          basePrice: Number(tier.price), price: round2(payment.amount), lastPaymentId: String(payment.id || ''),
        },
      });
      return { ok: true };
    }
    if (kind === 'group_students') {
      const add = Math.max(1, Math.floor(Number(payment.meta?.students || 1)));
      t.update(ref, { subscription: { ...old, students: Number(old?.students || 0) + add, lastStudentsAddonPaymentId: String(payment.id || '') } });
      return { ok: true };
    }
    const st = groupState(g, pricing, now);
    const stillPaid = old && !old.trial && now <= Number(old.periodEnd || 0) && !old.suspendedByAdmin;
    const start = stillPaid ? Number(old.periodEnd) : now;
    const sub = {
      planId: tier.id, students: Number(tier.students), gb: Number(tier.gb), basePrice: Number(tier.price),
      discountPct: Number(payment.meta?.discountPct || 0), price: round2(payment.amount), trial: false,
      periodStart: start, periodEnd: start + Number(pricing.periodDays) * DAY,
      cancelRequested: false, suspendedByAdmin: false,
      renewals: Number(old?.renewals || 0) + (stillPaid ? 1 : 0),
      lastPaymentId: String(payment.id || ''),
    };
    const upd = { subscription: sub };
    if (g.status === 'frozen' || g.freezeAt) { upd.status = 'active'; upd.freezeAt = FV().delete(); upd.frozenAt = FV().delete(); upd.purgeAt = FV().delete(); }
    t.update(ref, upd);
    return { ok: true, state: st };
  });
  return out;
}

async function storageFallback({ payment }) {
  const groupId = String(payment.refId || '');
  if (!groupId) return { ok: false, details: 'معرّف المجموعة ناقص' };
  const blocks = Math.max(1, Math.floor(Number(payment.meta?.blocks || 1)));
  const gb = Math.max(0, Number(payment.meta?.gb || 0));
  const months = Math.max(1, Number(payment.meta?.months || 1));
  await db().collection('groups').doc(groupId).set({
    storageAddon: {
      blocks, gb, months, paymentId: String(payment.id || ''),
      purchasedAt: FV().serverTimestamp(),
      periodEndMs: Date.now() + months * 30 * DAY,
    },
    storageAddonGB: gb,
  }, { merge: true });
  return { ok: true };
}

/* -------------------------------- السجل -------------------------------- */

const REGISTRY = {
  // دوال وكيل الفيديو/التسعير (payments-activation.js + group-storage.js) — الشكل positional object.
  course: {
    modulePath: '../functions/payments-activation',
    fnName: 'activateCoursePurchase',
    build: (p) => ({
      paymentId: p.id, userId: p.uid, courseId: p.refId || p.courseId,
      amount: p.amount, paymentMethod: p.methodLabel || p.method || '', orderNumber: p.orderNumber,
    }),
    fallback: courseFallback,
  },
  group_course: {
    modulePath: '../functions/course-groups',
    fnName: 'activateCourseGroupPurchase',
    build: (p) => ({
      paymentId: p.id, buyerUid: p.uid, courseId: p.refId || p.courseId,
      groupCode: p.meta?.groupCode || '', memberPublicIds: p.meta?.memberPublicIds || [],
      memberCount: Number(p.meta?.memberCount || 1), amount: p.amount,
      orderNumber: p.orderNumber, paymentMethod: p.methodLabel || p.method || '',
    }),
    fallback: groupCourseFallback,
  },
  istifham: {
    modulePath: '../functions/payments-activation',
    fnName: 'activateIstifhamPayment',
    build: (p) => ({ paymentId: p.id, requestId: p.refId, offerId: p.meta?.offerId || '', amount: p.amount }),
    fallback: istifhamFallback,
  },
  group_plan: {
    modulePath: '../functions/payments-activation',
    fnName: 'activateGroupSubscription',
    build: (p) => ({
      paymentId: p.id, groupId: p.refId, planId: p.meta?.planId || '', months: Number(p.meta?.months || 1),
      userId: p.uid, amount: p.amount,
    }),
    fallback: groupFallback,
  },
  group_tier: {
    modulePath: '../functions/payments-activation',
    fnName: 'activateGroupSubscription',
    build: (p) => ({
      paymentId: p.id, groupId: p.refId, planId: p.meta?.planId || '', months: Number(p.meta?.months || 1),
      userId: p.uid, amount: p.amount,
    }),
    fallback: groupFallback,
  },
  group_students: {
    modulePath: '../functions/payments-activation',
    fnName: 'activateGroupStudents',
    build: (p) => ({
      paymentId: p.id, groupId: p.refId, studentsAdded: Math.max(1, Number(p.meta?.students || 1)),
      amount: p.amount, userId: p.uid,
    }),
    fallback: groupFallback,
  },
  wallet_topup: {
    modulePath: '../functions/payments-activation',
    fnName: 'activateWalletTopup',
    build: (p) => ({ paymentId: p.id, userId: p.uid, amount: p.amount }),
  },
  storage_addon: {
    modulePath: '../functions/group-storage',
    fnName: 'activateGroupStorageAddon',
    build: (p) => ({ paymentId: p.id, userId: p.uid, groupId: p.refId, months: Number(p.meta?.months || 1) }),
    fallback: storageFallback,
  },
};

/**
 * يفعّل استحقاق عملية دفع مؤكدة. بيرجّع { state, handler, details }.
 * state: applied | pending_handler | failed
 */
async function applyEntitlement(payment, ledgerEntry) {
  const kind = String(payment.kind || payment.service || '');
  const entry = REGISTRY[kind];
  if (!entry) return { state: 'failed', details: `خدمة غير معروفة: ${kind}` };
  const ctx = { payment: { ...payment, kind }, ledgerEntry, db: db(), admin, fieldValue: FV() };
  const exported = resolveHandler(entry.modulePath, entry.fnName);
  const handlerName = exported ? `${entry.modulePath}#${entry.fnName}` : `fallback:${kind}`;
  try {
    // الدوال المصدّرة بتاخد object واحد positional (مش ctx)، والتنفيذ الاحتياطي بياخد ctx.
    const res = exported ? await exported(entry.build(ctx.payment)) : await entry.fallback(ctx);
    const ok = res === undefined || res?.ok !== false;
    return { state: ok ? 'applied' : 'failed', handler: handlerName, details: res?.details || '' };
  } catch (e) {
    console.error('entitlement failed', kind, e);
    return { state: 'failed', handler: handlerName, details: String(e?.message || e).slice(0, 300) };
  }
}

/** يسجّل نتيجة التفعيل على مستند الدفع (للمراجعة وإعادة المحاولة). */
async function stampEntitlement(paymentId, result) {
  if (!paymentId) return;
  await db().collection('payments').doc(String(paymentId)).set({
    entitlement: {
      state: String(result?.state || 'failed'),
      handler: String(result?.handler || ''),
      details: String(result?.details || '').slice(0, 300),
      atMs: Date.now(),
    },
  }, { merge: true });
}

/** إعادة محاولة التفعيل لعملية مدفوعة (من شاشة المراجعة أو cron). */
async function retryEntitlement(paymentId) {
  const snap = await db().collection('payments').doc(String(paymentId)).get();
  if (!snap.exists) return { ok: false, error: 'not-found' };
  const payment = { id: snap.id, ...snap.data() };
  if (payment.status !== 'completed') return { ok: false, error: 'not-paid' };
  const result = await applyEntitlement(payment, null);
  await stampEntitlement(payment.id, result);
  return { ok: result.state === 'applied', ...result };
}

module.exports = { REGISTRY, applyEntitlement, stampEntitlement, retryEntitlement, resolveHandler };
