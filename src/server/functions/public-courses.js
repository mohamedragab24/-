/**
 * قايمة الكورسات المنشورة للعامة (زائر بدون تسجيل دخول).
 * السبب: صفحة /courses كانت بتقرا Firestore مباشرة من المتصفح، والقراءة المجهولة كانت بترجع
 * فاضي عند بعض الزوار → الدليل يظهر «0 كورس» ويقتل البيع. القراءة هنا من السيرفر (Admin SDK)
 * بنفس شرط النشر، والزائر مش محتاج توكن.
 */
const { onCall } = require('./shim').https;
const admin = require('firebase-admin');

const db = admin.firestore();
const str = (v) => String(v === undefined || v === null ? '' : v);
const num = (v) => Number(v) || 0;

exports.listPublicCourses = onCall(async (request) => {
  const d = request?.data || {};
  const limit = Math.min(Math.max(Number(d.limit) || 200, 1), 500);
  const rows = new Map();
  for (const status of ['published', 'approved']) {
    try {
      const s = await db.collection('courses').where('status', '==', status).limit(limit).get();
      s.docs.forEach((x) => rows.set(x.id, x.data() || {}));
    } catch (e) { console.error('[listPublicCourses] status query failed', status, e?.message || e); }
  }
  try {
    const s = await db.collection('courses').where('isPublished', '==', true).limit(limit).get();
    s.docs.forEach((x) => rows.set(x.id, x.data() || {}));
  } catch (e) { console.error('[listPublicCourses] isPublished query failed', e?.message || e); }

  const courses = [...rows.entries()]
    .map(([id, c]) => ({
      id,
      title: str(c.title), description: str(c.description),
      price: num(c.price), currency: str(c.currency || 'EGP'),
      instructorId: str(c.instructorId || c.ownerUid || c.instructorUid || c.createdBy),
      instructorName: str(c.instructorName || ''),
      coverUrl: str(c.coverUrl || c.thumbnailUrl || c.imageUrl || ''),
      category: str(c.category), categoryGroupId: str(c.categoryGroupId), categoryOptionId: str(c.categoryOptionId),
      categoryPath: str(c.categoryPath), categoryOtherText: str(c.categoryOtherText),
      status: str(c.status || 'published'), isPublished: c.isPublished === true || ['published', 'approved'].includes(str(c.status)),
      lessonCount: num(c.lessonCount || c.contentVideoCount || 0), minutes: num(c.minutes || c.contentMinutes || 0),
      rating: num(c.rating || 0), studentsCount: num(c.studentsCount || c.studentCount || 0),
      sellingPaused: c.sellingPaused === true, createdAtMs: num(c.createdAtMs),
    }))
    .filter((c) => c.sellingPaused !== true)
    .sort((a, b) => b.createdAtMs - a.createdAtMs);
  return { ok: true, courses, items: courses, count: courses.length };
});
