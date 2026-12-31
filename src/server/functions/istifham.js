/**
 * دفع الاستفهام (محاضرة) وتقسيم الأرباح:
 *  - المستفهم يدفع السعر الذي اختاره (50 جنيه كحد أدنى) من وسيلة الدفع مباشرة — مفيش محفظة ولا رصيد (SHR-18/41/19).
 *  - عمولة المنصة قابلة للتعديل من لوحة الأدمن (settings/platformCommission): نسبة تُخصم من المفهم (teacherPct)
 *    ونسبة تُضاف فوق السعر على المستفهم (studentPct). الافتراضي (لو لم تُحفظ): 10% من المفهم و10% على المستفهم (قرار المالك Dec 2).
 *  - المستفهم يدفع السعر + عمولته، والمفهم يستلم السعر - عمولته عند اكتمال الجلسة.
 */
const { onCall, HttpsError } = require('./shim').https;
const { optionalId } = require('./validate-id');
const admin = require('firebase-admin');
const { getLegal, resetLegalCache } = require('./legal-settings');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;
const MIN_PRICE = 50;
let _cc = { at: 0, v: null };
async function getCommission(force = false) {
  if (!force && _cc.v && Date.now() - _cc.at < 20000) return _cc.v;
  // SHR-15: settings/legal أولاً، وبعدها الإعداد القديم settings/platformCommission، وبعدها الافتراضي
  const legal = await getLegal(db, force);
  const v = { teacherPct: legal.sessionPlatformPercent, studentPct: legal.chargeStudentFees ? legal.studentPct : 0 };
  _cc = { at: Date.now(), v };
  return v;
}
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const reqUid = (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  return uid;
};
const isAdminUid = async (uid) => {
  const p = (await db.collection('users').doc(uid).get()).data() || {};
  return p.isAdmin === true || p.role === 'admin';
};

/**
 * SHR-19: دفع الاستفهام من وسيلة الدفع مباشرة — مفيش خصم من رصيد ومفيش محفظة (SHR-18/41).
 * بينشئ عملية دفع على الوسيلة المختارة ويرجّع pending لحد ما tryConfirmPayment يأكدها،
 * وبعد التأكيد الجلسة بتتفعّل من طبقة التفعيل (activateIstifhamPayment) — النسب كلها من settings/legal.
 * data: { requestId, offerId, method?, source? }
 */
exports.payIstifham = onCall(async (request) => {
  const uid = reqUid(request);
  await require('./terms-acceptance').assertTermsAccepted(uid); // SHR-13
  const requestId = optionalId(request.data?.requestId, 'requestId');
  const offerId = optionalId(request.data?.offerId, 'offerId');
  if (!requestId || !offerId) throw new HttpsError('invalid-argument', 'بيانات الدفع ناقصة');
  const reqRef = db.collection('istifhams').doc(requestId);
  const rs = await reqRef.get();
  if (!rs.exists) throw new HttpsError('not-found', 'الاستفهام غير موجود');
  const r = rs.data() || {};
  if (r.mustafhemId !== uid) throw new HttpsError('permission-denied', 'هذا الاستفهام ليس لك');
  if (['paid', 'completed'].includes(String(r.status || ''))) throw new HttpsError('failed-precondition', 'تم دفع هذا الاستفهام من قبل');
  const os = await reqRef.collection('offers').doc(offerId).get();
  if (!os.exists) throw new HttpsError('not-found', 'العرض غير موجود');
  const amount = round2(r.amount);
  if (!Number.isFinite(amount) || amount < MIN_PRICE) throw new HttpsError('failed-precondition', `أقل سعر ${MIN_PRICE} جنيه`);

  let intent;
  try {
    intent = await require('../payments/adapter').createIntent({
      uid,
      service: 'istifham',
      refId: requestId,
      meta: { offerId },
      method: String(request.data?.method || 'card'),
      source: String(request.data?.source || 'web'),
      idempotencyKey: `istifham_${requestId}_${offerId}`,
      customer: {
        name: String(r.mustafhemName || request.auth?.token?.name || ''),
        email: String(request.auth?.token?.email || ''),
        phone: String(r.mustafhemPhone || ''),
      },
    });
  } catch (e) {
    const code = String(e?.code || '');
    if (code.startsWith('config/') || code === 'invalid/method' || code === 'unauthenticated') {
      throw new HttpsError('failed-precondition', e?.message || 'بوابة الدفع غير جاهزة');
    }
    throw new HttpsError('internal', e?.message || 'تعذر بدء عملية الدفع');
  }
  return {
    ok: true,
    pending: true,
    status: 'pending_verification',
    paymentId: intent.paymentId,
    orderNumber: intent.orderNumber,
    checkoutUrl: intent.checkoutUrl,
    amount: intent.amount,
    currency: intent.currency,
  };
});

/** نِسَب عمولة المنصة الحالية (للمستفهم عند الدفع). */
exports.getPlatformCommission = onCall(async (request) => {
  reqUid(request);
  return { ok: true, ...(await getCommission()) };
});
exports.adminGetPlatformCommission = onCall(async (request) => {
  const uid = reqUid(request);
  if (!(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'للأدمن فقط');
  const c = await getCommission(true);
  const s = (await db.collection('settings').doc('platformCommission').get()).data() || {};
  return { ok: true, ...c, saved: !!s.updatedAtMs, updatedAtMs: Number(s.updatedAtMs || 0) };
});
exports.adminSetPlatformCommission = onCall(async (request) => {
  const uid = reqUid(request);
  if (!(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'للأدمن فقط');
  const t = Number(request.data?.teacherPct), st = Number(request.data?.studentPct);
  if (!Number.isFinite(t) || !Number.isFinite(st) || t < 0 || st < 0 || t > 50 || st > 50) throw new HttpsError('invalid-argument', 'النسب لازم تكون بين 0 و50');
  const r2 = (n) => Math.round(n * 100) / 100;
  await db.collection('settings').doc('platformCommission').set({ teacherPct: r2(t), studentPct: r2(st), updatedAtMs: Date.now(), updatedBy: uid }, { merge: true });
  _cc = { at: 0, v: null };
  resetLegalCache();
  try { await db.collection('groupBillingEvents').add({ type: 'commission_update', groupId: '', groupName: '', ownerUid: '', ownerName: '', planId: '', amount: 0, details: `عمولة المنصة: المفهم ${r2(t)}% / المستفهم ${r2(st)}%`, actorUid: uid, atMs: Date.now(), at: FV.serverTimestamp() }); } catch (_) {}
  return { ok: true, teacherPct: r2(t), studentPct: r2(st) };
});
