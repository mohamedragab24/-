/**
 * عقود جلسات الاستفهام المباشرة: إقرار التسجيل + ساعة الجلسة + تحويل حجز الجلسة المباشرة للمراجعة.
 * المصدر: api-contract-6 (عقد مكتوب من كود التطبيق).
 */
const { onCall, HttpsError } = require('./shim').https;
const admin = require('firebase-admin');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;
const nowMs = () => Date.now();
const num = (v) => Number(v) || 0;
const str = (v) => String(v === undefined || v === null ? '' : v);
const pick = (d, keys) => { for (const k of keys) { if (d && d[k] !== undefined && d[k] !== null && d[k] !== '') return d[k]; } return undefined; };
const reqUid = (request) => { const uid = request?.auth?.uid; if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً'); return uid; };
async function meOf(uid) { return (await db.collection('users').doc(String(uid)).get()).data() || {}; }
async function isAdminUid(uid) { const me = await meOf(uid); return me.isAdmin === true || me.role === 'admin'; }

const CONSENT_VERSION = 'v1-2027-01-02';
const CONSENT_TEXT = 'بالمتابعة أنت توافق على تسجيل الجلسة (صوت وصورة) لأغراض الجودة والنزاعات، والتسجيل بيتحفظ عند المنصة.';
const CONSENT_BUTTON = 'أوافق وأبدأ الجلسة';

/** وقت بداية ونهاية الجلسة من مستند الاستفهام. */
function sessionWindow(r) {
  const startMs = r.meetingTime?.toDate ? r.meetingTime.toDate().getTime() : new Date(r.meetingTime || r.scheduledAt || '').getTime();
  const durationMin = num(r.sessionDuration || r.durationMinutes || 0);
  const endsAtMs = num(r.sessionEndsAtMs) || (Number.isFinite(startMs) && durationMin > 0 ? startMs + durationMin * 60000 : 0);
  return { startMs: Number.isFinite(startMs) ? startMs : 0, durationMin, endsAtMs };
}

function sideOf(r, uid) {
  if (str(r.mustafhemId) === uid) return 'mustafhem';
  if (str(r.mufhemId) === uid) return 'mufhem';
  return '';
}

/** إقرار التسجيل لطرف الجلسة. data: { requestId, agreed: true } */
exports.consentIstifhamSession = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const requestId = str(pick(d, ['requestId', 'istifhamId', 'id'])).trim();
  if (!requestId) throw new HttpsError('invalid-argument', 'معرّف الاستفهام مطلوب');
  if (d.agreed !== true) throw new HttpsError('invalid-argument', 'لازم الموافقة على إقرار التسجيل');
  const ref = db.collection('istifhams').doc(requestId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'الاستفهام غير موجود');
  const r = snap.data() || {};
  const side = sideOf(r, uid);
  const admin = await isAdminUid(uid);
  if (!side && !admin) throw new HttpsError('permission-denied', 'لست من أطراف هذه الجلسة');
  if (str(r.status) !== 'paid' && !admin) throw new HttpsError('failed-precondition', 'الجلسة مش مدفوعة لسه');
  const { endsAtMs } = sessionWindow(r);
  if (endsAtMs && Date.now() > endsAtMs && !admin) throw new HttpsError('failed-precondition', 'الجلسة خلصت');

  const at = nowMs();
  const patch = { consent: { ...(r.consent || {}), textVersion: CONSENT_VERSION } };
  if (side) patch.consent[`${side}AtMs`] = at;
  patch.consentUpdatedAtMs = at;
  await ref.set(patch, { merge: true });
  const consent = { ...(r.consent || {}), ...(side ? { [`${side}AtMs`]: at } : {}), textVersion: CONSENT_VERSION };
  return { ok: true, consentedAtMs: at, bothConsented: Boolean(num(consent.mustafhemAtMs) && num(consent.mufhemAtMs)) };
});

/** ساعة الجلسة — كل ٦٠ ثانية من شاشة الجلسة. data: { requestId } */
exports.getIstifhamSessionClock = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const requestId = str(pick(d, ['requestId', 'istifhamId', 'id'])).trim();
  if (!requestId) throw new HttpsError('invalid-argument', 'معرّف الاستفهام مطلوب');
  const snap = await db.collection('istifhams').doc(requestId).get();
  if (!snap.exists) throw new HttpsError('not-found', 'الاستفهام غير موجود');
  const r = snap.data() || {};
  const side = sideOf(r, uid);
  if (!side && !(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'لست من أطراف هذه الجلسة');
  const { endsAtMs } = sessionWindow(r);
  const now = nowMs();
  const remainingMs = endsAtMs ? Math.max(0, endsAtMs - now) : 0;
  const status = str(r.status);
  const ended = !endsAtMs || remainingMs <= 0 || ['closed', 'completed', 'canceled', 'done'].includes(status);
  const consent = r.consent || {};
  const consentRequired = Boolean(side) && !num(consent[`${side}AtMs`]);
  return {
    ok: true, ended, warning: !ended && remainingMs <= 5 * 60 * 1000,
    remainingMs, endsAtMs, serverNow: now,
    consentRequired, consentText: CONSENT_TEXT, consentButton: CONSENT_BUTTON,
  };
});

/** تحويل حجز جلسة مباشرة لقيد المراجعة. data: { bookingId } */
exports.markLiveSessionInReview = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const bookingId = str(pick(d, ['bookingId', 'booking_id', 'id'])).trim();
  if (!bookingId) throw new HttpsError('invalid-argument', 'الحجز غير محدد');
  // الحجز في groups/{groupId}/liveBookings — بندور عليه في مجموعات صاحب الحجز/المالك
  const groupsSnap = await db.collection('groups').limit(500).get();
  let found = null;
  for (const g of groupsSnap.docs) {
    const b = await g.ref.collection('liveBookings').doc(bookingId).get().catch(() => null);
    if (b && b.exists) { found = { groupRef: g.ref, bookingRef: b.ref, booking: b.data() || {}, group: g.data() || {} }; break; }
  }
  if (!found) throw new HttpsError('not-found', 'الحجز غير موجود');
  const owner = str(found.booking.uid) === uid || str(found.group.ownerUid) === uid || (await isAdminUid(uid));
  if (!owner) throw new HttpsError('permission-denied', 'الحجز مش بتاعك');
  if (str(found.booking.status) === 'closed') throw new HttpsError('failed-precondition', 'الحجز مقفول خلاص');
  await found.bookingRef.set({ status: 'review', reviewAtMs: nowMs(), reviewBy: uid }, { merge: true });
  return { ok: true, status: 'review', text: 'تم تحويل الحجز لقيد المراجعة' };
});

exports._sessionConsent = { CONSENT_TEXT, CONSENT_BUTTON, CONSENT_VERSION, sessionWindow, sideOf };
