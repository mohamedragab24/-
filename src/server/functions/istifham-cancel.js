'use strict';
/**
 * إلغاء الاستفهام من المفهم + العداد + التقييد (ج-١ … ج-٤).
 * - settings/istifhamCancelPolicy فيه الأرقام المعتمدة (٥/٣٠/١٤) والكود بيقرا منه بقيم افتراضية.
 * - كل إلغاء بيتسجل في cancellationEvents، و٥ إلغاءات في ٣٠ يوم بتفتح تقييد ١٤ يوم.
 * - التقييد بيقفل تقديم العروض الجديدة: القواعد بتقرا users/{uid}.istifhamCancelRestriction،
 *   والدوال (Admin SDK) لازم تتحقق بنفسها لأن الكتابة من السيرفر مش بتخضع للقواعد.
 */
const { onCall, HttpsError } = require('./shim').https;
const { optionalId } = require('./validate-id');
const admin = require('firebase-admin');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;

const { pushToUids } = require('./push');

const CANCEL_REASONS = ['schedule_conflict', 'student_no_show', 'out_of_scope', 'emergency', 'other'];

// ===== ج-١: مستند سياسة الأرقام وقراءته =====
// settings/istifhamCancelPolicy
// { windowDays: 30, maxCancellations: 5, restrictionDays: 14, restrictionType: 'block_new_offers' }
// الأرقام كلها من هنا، مفيش رقم مكتوب في الكود
let _pol = { at: 0, v: null };
async function getCancelPolicy(force = false) {
  if (!force && _pol.v && Date.now() - _pol.at < 60000) return _pol.v;
  const s = (await db.collection('settings').doc('istifhamCancelPolicy').get()).data() || {};
  const n = (v, d) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : d);
  // الافتراضي هو القيم المعتمدة نفسها، فلو المستند ناقص أو اتقرا غلط البند بيفضل شغال صح
  const v = {
    windowDays: n(s.windowDays, 30),
    maxCancellations: n(s.maxCancellations, 5),
    restrictionDays: n(s.restrictionDays, 14),
    restrictionType: ['block_new_offers', 'suspend', 'review_each_offer'].includes(String(s.restrictionType)) ? String(s.restrictionType) : 'block_new_offers',
  };
  _pol = { at: Date.now(), v };
  return v;
}

// ===== ج-٣: العداد والتقييد والإشعار =====
async function maybeRestrict(uid, policy, now) {
  if (!policy.windowDays || !policy.maxCancellations || !policy.restrictionDays) return null;
  const since = now - policy.windowDays * 86400000;
  // FIX(index-required): where(mufhemId) + where(atMs >=) محتاج فهرس مركب مش موجود — بنفلتر في الكود.
  const snap = await db.collection('cancellationEvents')
    .where('mufhemId', '==', uid).limit(500).get();
  const counted = snap.docs.filter((d) => Number((d.data() || {}).atMs || 0) >= since).length; // كل إلغاء بيتحسب — مفيش استثناء بسبب
  if (counted < policy.maxCancellations) return null;

  const untilMs = now + policy.restrictionDays * 86400000;
  const restriction = {
    active: true, sinceMs: now, untilMs, count: counted,
    windowDays: policy.windowDays, type: policy.restrictionType,
  };
  await db.collection('users').doc(uid).set({ istifhamCancelRestriction: restriction }, { merge: true });
  await db.collection('adminLogs').add({
    action: 'auto_restrict_istifham_cancellations', targetUserId: uid,
    count: counted, windowDays: policy.windowDays, untilMs, type: policy.restrictionType,
    timestamp: FV.serverTimestamp(),
  });
  const body = `اتقفل تقديم العروض الجديدة لحد ${new Date(untilMs).toLocaleDateString('ar-EG')} بسبب ${counted} إلغاء في ${policy.windowDays} يوم.`;
  await pushToUids([uid], {
    title: 'تم تقييد تقديم العروض',
    body,
    data: { type: 'istifham_cancel_restriction', untilMs: String(untilMs) },
  }).catch(() => {});
  await db.collection('notifications').add({
    userId: uid, title: 'تم تقييد تقديم العروض', body,
    read: false, createdAt: FV.serverTimestamp(),
  }).catch(() => {});
  return { active: true, untilMs, count: counted, type: policy.restrictionType };
}

// ===== ج-٢: دالة إلغاء الاستفهام للمفهم =====
exports.cancelIstifham = onCall(async (request) => {
  const uid = request?.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول');
  const requestId = optionalId(request.data?.requestId, 'requestId');
  const reasonCode = String(request.data?.reasonCode || '').trim();
  const reasonNote = String(request.data?.reasonNote || '').trim().slice(0, 400);
  if (!requestId) throw new HttpsError('invalid-argument', 'رقم الاستفهام مطلوب');
  if (!CANCEL_REASONS.includes(reasonCode)) throw new HttpsError('invalid-argument', 'اختار سبب الإلغاء');
  if (reasonCode === 'other' && reasonNote.length < 10) throw new HttpsError('invalid-argument', 'اكتب سبب الإلغاء (١٠ حروف على الأقل)');

  const reqRef = db.collection('istifhams').doc(requestId);
  const snap = await reqRef.get();
  if (!snap.exists) throw new HttpsError('not-found', 'الاستفهام مش موجود');
  const r = snap.data() || {};
  // mustafhemId = المستفهم (صاحب الطلب)، mufhemId = المفهم المسند. الإلغاء للمفهم بس
  if (String(r.mufhemId || '') !== uid) throw new HttpsError('permission-denied', 'الإلغاء للمفهم اللي استلم الاستفهام بس');
  if (['paid', 'completed'].includes(String(r.status || ''))) throw new HttpsError('failed-precondition', 'الاستفهام مدفوع أو منتهي، استخدم مسار الاسترداد');

  const offers = await reqRef.collection('offers').where('mufhemId', '==', uid).where('status', '==', 'accepted').limit(1).get();
  if (offers.empty) throw new HttpsError('failed-precondition', 'مفيش عرض مقبول تقدر تلغيه');

  const policy = await getCancelPolicy();
  const now = Date.now();
  // مفيش تصنيف أسباب: كل إلغاء بيتحسب في العداد
  const batch = db.batch();
  batch.update(reqRef, {
    status: 'cancelled', cancelledBy: uid, cancelledAtMs: now,
    cancelReasonCode: reasonCode, cancelReasonNote: reasonNote,
  });
  batch.update(offers.docs[0].ref, { status: 'cancelled_by_mufhem', cancelledAtMs: now });
  batch.set(db.collection('cancellationEvents').doc(), {
    requestId, mufhemId: uid, reasonCode, reasonNote, atMs: now, createdAt: FV.serverTimestamp(),
  });
  await batch.commit();

  const restriction = await maybeRestrict(uid, policy, now);
  return { ok: true, restriction };
});

// ===== ج-٤: رفع التقييد — تلقائي ويدوي =====
// التقييد منتهي = مش فعّال. الواجهات والقواعد بتستخدم الشرط ده بدل ما حد يشيل الحقل.
function restrictionActive(rec, nowMs) {
  return !!rec && rec.active === true && Number(rec.untilMs || 0) > nowMs;
}
module.exports._restrictionActive = restrictionActive;

// الأدمن بيرفع التقييد بدري
exports.liftIstifhamRestriction = onCall(async (request) => {
  const uid = request?.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول');
  const me = (await db.collection('users').doc(uid).get()).data() || {};
  if (!(me.isAdmin === true || me.role === 'admin' || request.auth.token?.admin === true)) {
    throw new HttpsError('permission-denied', 'للأدمن فقط');
  }
  const target = optionalId(request.data?.uid, 'uid');
  if (!target) throw new HttpsError('invalid-argument', 'حساب مطلوب');
  await db.collection('users').doc(target).set({ istifhamCancelRestriction: { active: false, liftedAtMs: Date.now(), liftedBy: uid } }, { merge: true });
  await db.collection('adminLogs').add({ action: 'lift_istifham_restriction', targetUserId: target, adminUid: uid, timestamp: FV.serverTimestamp() });
  return { ok: true };
});

module.exports._getCancelPolicy = getCancelPolicy;
