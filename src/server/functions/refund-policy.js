/**
 * SHR-12 — سقوط حق الاسترداد: أكثر من 30% من دقائق الكورس أو شهادة.
 *
 * المقياس محتوى مش وقت: النسبة = مجموع الثواني المشاهدة ÷ مجموع ثواني دروس الكورس المنشورة × 100.
 *  - الحد 30% (وكان 25% في الكود) والشرط «أكثر من 30%» يعني > 30، فالـ30% بالظبط لسه مقبول.
 *  - المشاهدة بتتحسب من السيرفر فقط (نبضات lessonHeartbeat — SHR-30) مش من عدّاد العميل.
 *  - كل درس له mode = 'stream' | 'download'، والتنزيل بيتسجل في downloadedLessons (مش مشاهدة).
 *  - مدة الدروس لازم تكون محفوظة؛ لو ناقصة: failed-precondition برمز duration_missing
 *    (لازم backfillLessonDurations) — ممنوع نرفض أو نقبل استرداد على نسبة مش محسوبة.
 *  - كل رفض بيتسجل في refundRequests/{uid}_{courseId}.rejectionDetails بسبب من الأربعة.
 */
const { onCall, HttpsError } = require('./shim').https;
const { optionalId } = require('./validate-id');
const { db, FV, DAY, round2, toMs, legal } = require('./session-shared');

const MAX_REFUND_PROGRESS = 30; // SHR-12: «أكثر من 30%»
const REASONS = ['window_expired', 'progress_30', 'certificate', 'completed', 'duration_missing'];

const reqUid = (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  return uid;
};

const lessonList = async (courseId) => {
  const snap = await db.collection('courses').doc(courseId).collection('lessons').get();
  if (!snap.empty) return snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
  const c = (await db.collection('courses').doc(courseId).get()).data() || {};
  return (Array.isArray(c.lessons) ? c.lessons : []).map((l) => ({ ...l, id: String(l?.id || '') })).filter((l) => l.id);
};

const lessonSeconds = (l) => {
  const sec = Number(l?.durationSec ?? l?.durationSeconds ?? 0);
  if (Number.isFinite(sec) && sec > 0) return Math.round(sec);
  const min = Number(l?.durationMinutes ?? l?.duration ?? 0);
  return Number.isFinite(min) && min > 0 ? Math.round(min * 60) : 0;
};

/**
 * حساب استهلاك الكورس من السيرفر. يرجّع { totalSeconds, watchedSeconds, percent, downloadedLessons, modeByLesson, durationMissing }.
 */
async function computeCourseUsage(uid, courseId) {
  const lessons = await lessonList(courseId);
  const totalSeconds = lessons.reduce((a, l) => a + lessonSeconds(l), 0);
  const prog = (await db.collection('courseProgress').doc(`${uid}_${courseId}`).get()).data() || {};
  const byLesson = prog.watchedSecondsByLesson && typeof prog.watchedSecondsByLesson === 'object' ? prog.watchedSecondsByLesson : {};
  let watchedSeconds = 0;
  for (const l of lessons) {
    const s = Number(byLesson[l.id] || 0);
    if (Number.isFinite(s) && s > 0) watchedSeconds += Math.min(s, lessonSeconds(l) || s);
  }
  const percent = totalSeconds > 0 ? round2((watchedSeconds / totalSeconds) * 100) : 0;
  const downloadedLessons = Array.isArray(prog.downloadedLessons) ? prog.downloadedLessons.map(String) : [];
  const modeByLesson = {};
  for (const l of lessons) modeByLesson[l.id] = l.mode === 'download' ? 'download' : 'stream';
  return { lessons, totalSeconds, watchedSeconds, percent, downloadedLessons, modeByLesson, durationMissing: totalSeconds <= 0 };
}

/** يسجّل سبب الرفض في الطلب (سجل غير قابل للتعديل) ثم يرمي الخطأ بنفس الرمز. */
async function rejectWith(id, uid, courseId, reason, message) {
  const ref = db.collection('refundRequests').doc(id);
  await ref.set({
    uid, courseId, status: 'rejected', rejectionReason: message, rejectedAtMs: Date.now(),
    rejectionDetails: FV.arrayUnion({ reason, message, atMs: Date.now() }),
    createdAt: FV.serverTimestamp(),
  }, { merge: true });
  const code = reason === 'window_expired' ? 'deadline-exceeded' : 'failed-precondition';
  throw new HttpsError(code, message, { reason });
}

/**
 * SHR-12: طلب استرداد كورس — يستبدل requestCourseRefund في refunds.js (نفس الاسم، نفس الواجهة).
 * data: { courseId, reason? }
 */
exports.requestCourseRefund = onCall(async (request) => {
  const uid = reqUid(request);
  const courseId = optionalId(request.data?.courseId, 'courseId');
  if (!courseId) throw new HttpsError('invalid-argument', 'الكورس غير محدد');
  const cfg = await legal(true);
  const windowDays = Number(cfg.courseRefundWindowDays || 14) || 14;
  const pRef = db.collection('purchases').doc(`${uid}_${courseId}`);
  const id = `${uid}_${courseId}`;
  const rRef = db.collection('refundRequests').doc(id);
  const [pSnap, existing] = [await pRef.get(), await rRef.get()];
  if (!pSnap.exists || pSnap.data().status !== 'completed') throw new HttpsError('failed-precondition', 'لا يوجد اشتراك فعّال لهذا الكورس');
  if (existing.exists && ['pending', 'refunding', 'refunded'].includes(String(existing.data()?.status || ''))) {
    throw new HttpsError('already-exists', 'تم تقديم طلب استرداد لهذه العملية من قبل');
  }
  const pd = pSnap.data();
  const boughtAt = Number(pd.purchasedAtMs) || toMs(pd.completedAt || pd.createdAt || pd.timestamp);
  if (!boughtAt) throw new HttpsError('failed-precondition', 'تعذر تحديد وقت الشراء، تواصل مع الدعم');
  const now = Date.now();
  if (now - boughtAt > windowDays * DAY) await rejectWith(id, uid, courseId, 'window_expired', `انتهت مهلة طلب الاسترداد (${windowDays} يومًا من الشراء)`);

  const [cert, progSnap] = [await db.collection('certificates').doc(id).get(), await db.collection('courseProgress').doc(id).get()];
  if (cert.exists) await rejectWith(id, uid, courseId, 'certificate', 'سقط حق الاسترداد لأن شهادة الكورس صدرت');
  const pg = progSnap.data() || {};
  if (pg.completedAtMs || Number(pg.percent || 0) >= 100) await rejectWith(id, uid, courseId, 'completed', 'سقط حق الاسترداد لأنك أتممت الكورس');

  const usage = await computeCourseUsage(uid, courseId);
  if (usage.durationMissing) {
    await rRef.set({ uid, courseId, rejectionDetails: FV.arrayUnion({ reason: 'duration_missing', message: 'مدة دروس الكورس غير مسجلة على السيرفر', atMs: now }) }, { merge: true });
    throw new HttpsError('failed-precondition', 'مدة دروس الكورس غير مسجلة على السيرفر، تعذر حساب نسبة المشاهدة. مطلوب backfillLessonDurations قبل طلب الاسترداد.', { reason: 'duration_missing' });
  }
  if (usage.percent > MAX_REFUND_PROGRESS) {
    await rejectWith(id, uid, courseId, 'progress_30', `سقط حق الاسترداد لأن نسبة مشاهدة الكورس ${usage.percent}% وهي أكثر من ${MAX_REFUND_PROGRESS}%`);
  }

  const amount = round2(Number(pd.amountPaid) || Number(pd.amount) || 0);
  const method = String(pd.paymentMethod || '');
  await rRef.set({
    uid, courseId, courseTitle: String((await db.collection('courses').doc(courseId).get()).data()?.title || ''),
    paymentId: String(pd.paymentId || ''), amount, paymentMethod: method, purchasedAtMs: boughtAt,
    requestedAtMs: now, reason: String(request.data?.reason || '').slice(0, 500), status: 'pending',
    usage: { percent: usage.percent, watchedSeconds: usage.watchedSeconds, totalSeconds: usage.totalSeconds, watchedCount: usage.lessons.filter((l) => Number((pg.watchedSecondsByLesson || {})[l.id] || 0) > 0).length, downloadedCount: usage.downloadedLessons.length },
    createdAt: FV.serverTimestamp(),
  }, { merge: true });
  return { ok: true, usage: { percent: usage.percent, watchedSeconds: usage.watchedSeconds, totalSeconds: usage.totalSeconds } };
});

exports._computeCourseUsage = computeCourseUsage;
exports._MAX_REFUND_PROGRESS = MAX_REFUND_PROGRESS;
exports._REFUND_REJECTION_REASONS = REASONS;

/** يبلّغ عن مشاهدة/تنزيل درس (mode + ثواني المشاهدة) — الكتابة على السيرفر فقط. */
exports.reportLessonUsage = onCall(async (request) => {
  const uid = reqUid(request);
  const courseId = optionalId(request.data?.courseId, 'courseId');
  const lessonId = optionalId(request.data?.lessonId, 'lessonId');
  const mode = request.data?.mode === 'download' ? 'download' : 'stream';
  const seconds = Math.max(0, Math.floor(Number(request.data?.watchedSeconds || 0)));
  if (!courseId || !lessonId) throw new HttpsError('invalid-argument', 'الكورس أو الدرس غير محدد');
  const ref = db.collection('courseProgress').doc(`${uid}_${courseId}`);
  const cur = (await ref.get()).data() || {};
  const byLesson = { ...(cur.watchedSecondsByLesson || {}) };
  if (mode === 'stream') byLesson[lessonId] = Math.max(Number(byLesson[lessonId] || 0), seconds);
  const downloaded = new Set((cur.downloadedLessons || []).map(String));
  if (mode === 'download') downloaded.add(lessonId);
  await ref.set({ uid, courseId, watchedSecondsByLesson: byLesson, downloadedLessons: [...downloaded], lastActivityMs: Date.now() }, { merge: true });
  return { ok: true };
});
