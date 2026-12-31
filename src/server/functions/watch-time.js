/**
 * وقت المشاهدة ونسبة التقدم — SHR-26 / SHR-30.
 *
 * القاعدة: السيرفر هو المصدر الوحيد. العميل بيبعت الموقع (positionSeconds) والسرعة فقط،
 * والسيرفر بيحسب الفرق الفعلي من آخر نبضة ويقصّه بالزمن الحقيقي المنقضي × السرعة:
 *   - نبضة كل 30 ثانية.
 *   - الرجوع للخلف أو تكرار نفس الموقع = صفر إضافة.
 *   - الفرق ما يعدّيش الزمن المنقضي × سرعة التشغيل × 1.1 + 5 ثواني (هامش).
 *   - وقت المشاهدة لكل درس ما يعدّيش مدة الدرس.
 * المستند: lessonWatch/{uid}_{courseId} — الكتابة من السيرفر فقط.
 */
const { onCall, HttpsError } = require('./shim').https;
const { optionalId } = require('./validate-id');
const admin = require('firebase-admin');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;
const RATE_MIN = 0.5, RATE_MAX = 3;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const reqUid = (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  return uid;
};

async function hasAccess(uid, courseId) {
  const p = await db.collection('purchases').doc(`${uid}_${courseId}`).get();
  if (!p.exists) return false;
  const d = p.data() || {};
  if (d.status !== 'completed') return false;
  if (d.expiresAt != null && Number(d.expiresAt) <= Date.now()) return false;
  return true;
}

const docId = (uid, courseId) => `${uid}_${courseId}`;

/** نبضة وقت مشاهدة. data: { courseId, lessonId, sessionId?, positionSeconds, playing?, playbackRate?, durationSeconds? } */
exports.reportWatchTime = onCall(async (request) => {
  const uid = reqUid(request);
  const courseId = optionalId(request.data?.courseId, 'courseId');
  const lessonId = optionalId(request.data?.lessonId, 'lessonId');
  if (!courseId || !lessonId) throw new HttpsError('invalid-argument', 'الكورس أو الدرس غير محدد');
  if (!(await hasAccess(uid, courseId))) throw new HttpsError('permission-denied', 'لازم تكون مشترك في الكورس');
  const ref = db.collection('lessonWatch').doc(docId(uid, courseId));
  const out = await db.runTransaction(async (t) => {
    const snap = await t.get(ref);
    const data = snap.exists ? (snap.data() || {}) : {};
    const lessons = { ...(data.lessons || {}) };
    const prev = lessons[lessonId] || {};
    const now = Date.now();
    const dur = Math.max(0, Number(request.data?.durationSeconds) || Number(prev.durationSeconds) || 0);
    const rawPos = Math.max(0, Number(request.data?.positionSeconds) || 0);
    const pos = dur > 0 ? Math.min(rawPos, dur) : rawPos;
    const rate = Math.min(RATE_MAX, Math.max(RATE_MIN, Number(request.data?.playbackRate) || 1));
    let delta = pos - Number(prev.lastPositionSeconds || 0);
    if (!(delta > 0)) delta = 0; // رجوع للخلف أو نفس الموقع = مش وقت مشاهدة
    if (Number(prev.lastUpdatedAtMs || 0) > 0) {
      const elapsed = Math.max(0, (now - Number(prev.lastUpdatedAtMs)) / 1000);
      delta = Math.min(delta, elapsed * rate * 1.1 + 5);
    }
    const playing = request.data?.playing !== false;
    let watched = Number(prev.watchedSeconds || 0) + (playing ? delta : 0);
    if (dur > 0) watched = Math.min(watched, dur);
    lessons[lessonId] = {
      watchedSeconds: round2(watched), durationSeconds: dur, lastPositionSeconds: pos,
      lastUpdatedAtMs: now, updatedAtMs: now,
    };
    const totalWatchedSeconds = round2(Object.values(lessons).reduce((a, l) => a + Number(l.watchedSeconds || 0), 0));
    t.set(ref, {
      uid, courseId, lessons, totalWatchedSeconds,
      lastLessonId: lessonId, lastSessionId: String(request.data?.sessionId || ''),
      updatedAtMs: now, updatedAt: FV.serverTimestamp(),
    }, { merge: true });
    const percent = dur > 0 ? Math.min(100, round2((watched / dur) * 100)) : 0;
    return { watchedSeconds: round2(watched), lessonPercent: percent, totalWatchedSeconds };
  });
  return { ok: true, ...out };
});

/** نسبة المشاهدة للكورس كله (مجموع المشاهَد المقيّد بمدة كل درس ÷ مجموع المدد). data: { courseId } */
exports.getWatchProgress = onCall(async (request) => {
  const uid = reqUid(request);
  const courseId = optionalId(request.data?.courseId, 'courseId');
  if (!courseId) throw new HttpsError('invalid-argument', 'الكورس غير محدد');
  if (!(await hasAccess(uid, courseId))) throw new HttpsError('permission-denied', 'لازم تكون مشترك في الكورس');
  const snap = await db.collection('lessonWatch').doc(docId(uid, courseId)).get();
  const data = snap.exists ? (snap.data() || {}) : { lessons: {} };
  const lessons = data.lessons || {};
  let watched = 0, duration = 0;
  for (const l of Object.values(lessons)) {
    const d = Number(l?.durationSeconds || 0);
    const w = Number(l?.watchedSeconds || 0);
    watched += d > 0 ? Math.min(w, d) : w;
    duration += d;
  }
  const percent = duration > 0 ? Math.min(100, round2((watched / duration) * 100)) : 0;
  return {
    ok: true, courseId, percent, watchedSeconds: round2(watched), durationSeconds: round2(duration),
    lessons: Object.fromEntries(Object.entries(lessons).map(([k, v]) => [k, {
      watchedSeconds: round2(v?.watchedSeconds), durationSeconds: round2(v?.durationSeconds),
      percent: Number(v?.durationSeconds) > 0 ? Math.min(100, round2((Number(v.watchedSeconds) / Number(v.durationSeconds)) * 100)) : 0,
    }])),
    // SHR-30/الاسترداد: نسبة المشاهدة ≤ 30% شرط للاسترداد
    refundEligible: percent <= 30,
  };
});

/** للنسبة المستخدمة في قرار الاسترداد (تتنادى من مسار الاسترداد). */
async function courseWatchPercent(uid, courseId) {
  try {
    const snap = await db.collection('lessonWatch').doc(docId(String(uid), String(courseId))).get();
    const lessons = (snap.data()?.lessons) || {};
    let watched = 0, duration = 0;
    for (const l of Object.values(lessons)) {
      const d = Number(l?.durationSeconds || 0);
      const w = Number(l?.watchedSeconds || 0);
      watched += d > 0 ? Math.min(w, d) : w;
      duration += d;
    }
    if (duration <= 0) return 0;
    return Math.min(100, round2((watched / duration) * 100));
  } catch (_) { return 0; }
}

module.exports = Object.assign(exports, { _watch: { courseWatchPercent, hasAccess } });
