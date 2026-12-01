/**
 * الترجمة النصية (الكابشن) لدروس الكورسات: ملف VTT بيترفع يدويًا من المفهم (مجاني 100%)،
 * والتوليد التلقائي (تحويل الصوت لنص) مقفول ورا CAPTIONS_ENABLED لحد ما يتفعل خدمة خارجية بموافقة المالك.
 * التخزين: نص الـVTT نفسه في مستند الدرس (صغير، أقل من 500 كيلو بايت) — بدون R2.
 */
const { onCall, HttpsError } = require('./shim').https;
const admin = require('firebase-admin');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;
const MAX_VTT = 500 * 1024;

const reqUid = (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  return uid;
};
const isAdminUid = async (uid) => {
  const p = (await db.collection('users').doc(uid).get()).data() || {};
  return p.isAdmin === true || p.role === 'admin';
};
async function loadCourse(courseId) {
  const id = String(courseId || '').trim();
  if (!id) throw new HttpsError('invalid-argument', 'الكورس غير محدد');
  const ref = db.collection('courses').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'الكورس غير موجود');
  return { ref, id, c: snap.data() || {} };
}
async function loadLesson(ref, lessonId) {
  const lid = String(lessonId || '').trim();
  if (!lid) throw new HttpsError('invalid-argument', 'الدرس غير محدد');
  const lRef = ref.collection('lessons').doc(lid);
  const l = await lRef.get();
  if (!l.exists) throw new HttpsError('not-found', 'الدرس غير موجود');
  return { lRef, l: l.data() || {} };
}
async function hasAccess(uid, courseId) {
  const p = await db.collection('purchases').doc(`${uid}_${courseId}`).get();
  if (p.exists && p.data()?.status === 'completed') return true;
  const legacy = await db.collection('users').doc(uid).collection('purchases').doc(courseId).get();
  return legacy.exists && !['cancelled', 'refunded', 'refunding'].includes(String(legacy.data()?.status || ''));
}
const cleanVtt = (raw) => {
  const v = String(raw || '').replace(/\r\n/g, '\n').trim();
  if (!v || v.length > MAX_VTT) throw new HttpsError('invalid-argument', 'ملف الترجمة فاضي أو أكبر من 500 كيلو بايت');
  if (!/^WEBVTT/.test(v)) throw new HttpsError('invalid-argument', 'صيغة الملف لازم تكون WebVTT (أول سطر WEBVTT)');
  return v;
};

/** المفهم يرفع/يحدّث ترجمة درس. data: { courseId, lessonId, vtt, lang? } */
exports.setLessonCaptions = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const { ref, c } = await loadCourse(d.courseId);
  if (String(c.instructorId || '') !== uid && !(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'للمفهم صاحب الكورس أو الأدمن فقط');
  const { lRef } = await loadLesson(ref, d.lessonId);
  const vtt = cleanVtt(d.vtt);
  await lRef.update({
    captionsVtt: vtt,
    captionsEnabled: true,
    captionsLang: String(d.lang || 'ar').slice(0, 8),
    captionsSource: 'manual',
    captionsUpdatedAtMs: Date.now(),
  });
  return { ok: true, bytes: vtt.length };
});

/** حذف الترجمة. data: { courseId, lessonId } */
exports.removeLessonCaptions = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const { ref, c } = await loadCourse(d.courseId);
  if (String(c.instructorId || '') !== uid && !(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'للمفهم صاحب الكورس أو الأدمن فقط');
  const { lRef } = await loadLesson(ref, d.lessonId);
  await lRef.update({
    captionsVtt: FV.delete(), captionsEnabled: FV.delete(), captionsLang: FV.delete(),
    captionsSource: FV.delete(), captionsUpdatedAtMs: FV.delete(),
  });
  return { ok: true };
});

/** التطبيق/الويب يقرأ الترجمة. data: { courseId, lessonId } → { ok, captions: {vtt, lang, updatedAtMs} | null } */
exports.getLessonCaptions = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const { ref, id, c } = await loadCourse(d.courseId);
  const staff = String(c.instructorId || '') === uid || (await isAdminUid(uid));
  if (!staff && !(await hasAccess(uid, id))) throw new HttpsError('permission-denied', 'لازم تكون مشترك في الكورس');
  const { l } = await loadLesson(ref, d.lessonId);
  if (!l.captionsEnabled || !l.captionsVtt) return { ok: true, captions: null };
  return { ok: true, captions: { vtt: l.captionsVtt, lang: String(l.captionsLang || 'ar'), updatedAtMs: Number(l.captionsUpdatedAtMs || 0) } };
});

/**
 * طلب توليد تلقائي (تحويل الصوت لنص). مقفول ورا CAPTIONS_ENABLED:
 * التوليد بيكلف فلوس (خدمة خارجية)، ومش بيتفعل من غير موافقة المالك واختيار مزود.
 * data: { courseId, lessonId }
 */
exports.requestLessonCaptions = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const { ref, c } = await loadCourse(d.courseId);
  if (String(c.instructorId || '') !== uid && !(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'للمفهم صاحب الكورس أو الأدمن فقط');
  if (process.env.CAPTIONS_ENABLED !== '1') {
    throw new HttpsError('unavailable', 'التوليد التلقائي للترجمة غير مفعّل حاليًا. يمكنك رفع ملف ترجمة جاهز (VTT) بدلًا منه.');
  }
  const { lRef } = await loadLesson(ref, d.lessonId);
  await lRef.update({ captionsStatus: 'pending', captionsRequestedAtMs: Date.now() });
  return { ok: true, status: 'pending' };
});
