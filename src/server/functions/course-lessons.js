'use strict';
/**
 * SEC-7: قائمة دروس الكورس للعرض العام — من غير روابط الفيديو.
 * مستند الدرس فيه videoUrl/r2Key/storagePath، وقراءة الكوليكشن من المتصفح كانت بتكشفهم لأي زائر.
 * الدالة دي بترجّع الميتاداتا بس (عنوان، وصف، ترتيب، مدة، معاينة مجانية)، والفيديو بيمر على getSignedVideoUrl.
 */
const { onCall, HttpsError } = require('./shim').https;
const admin = require('firebase-admin');

const db = admin.firestore();

exports.getCourseLessons = onCall(async (request) => {
  const courseId = String(request.data?.courseId || '').trim();
  if (!courseId) throw new HttpsError('invalid-argument', 'رقم الكورس مطلوب');
  const snap = await db.collection('courses').doc(courseId).collection('lessons').orderBy('order').limit(500).get();
  const lessons = snap.docs.map((d) => {
    const l = d.data() || {};
    return {
      id: d.id,
      title: String(l.title || ''),
      description: String(l.description || ''),
      order: Number(l.order || l.lessonNumber || 0),
      lessonNumber: Number(l.lessonNumber || l.order || 0),
      durationMinutes: Number(l.durationMinutes || 0),
      durationSeconds: Number(l.durationSeconds || 0),
      isPreview: l.isPreview === true,
      isFreePreview: l.isFreePreview === true || l.isPreview === true,
      videoFileName: String(l.videoFileName || ''),
      // ملاحظة: مفيش videoUrl ولا r2Key ولا storagePath هنا — دول بيمروا على getSignedVideoUrl
    };
  });
  return { ok: true, courseId, count: lessons.length, lessons };
});
