/**
 * ملفات الكورس (PDF اختياري): الملفات بتترفع لـR2 برابط PUT موقّع، والميتاداتا في
 * courses/{courseId}/files/{fileId}. التحميل برابط GET موقّع 10 دقايق للطلاب المشتركين فقط.
 * الرفع والحذف للمفهم صاحب الكورس أو الأدمن.
 */
const { onCall, HttpsError } = require('./shim').https;
const admin = require('firebase-admin');
const { presignedUrl, deleteObject } = require('./r2');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;
const R2_SECRETS = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET'];
const MAX_BYTES = 50 * 1024 * 1024;
const MAX_FILES = 40;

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
async function requireStaff(request, courseId) {
  const uid = reqUid(request);
  const course = await loadCourse(courseId);
  if (String(course.c.instructorId || '') !== uid && !(await isAdminUid(uid))) {
    throw new HttpsError('permission-denied', 'للمفهم صاحب الكورس أو الأدمن فقط');
  }
  return { uid, ...course };
}
async function hasAccess(uid, courseId) {
  const p = await db.collection('purchases').doc(`${uid}_${courseId}`).get();
  if (p.exists && p.data()?.status === 'completed') return true;
  const legacy = await db.collection('users').doc(uid).collection('purchases').doc(courseId).get();
  return legacy.exists && !['cancelled', 'refunded', 'refunding'].includes(String(legacy.data()?.status || ''));
}
const safeName = (n) => String(n || 'file.pdf').replace(/[^a-zA-Z0-9._-]/g, '_').slice(-120) || 'file.pdf';

/** data: { courseId, fileName, contentType, size } → { url, key, token } (PUT موقّع 15 دقيقة). */
exports.createCourseFileUploadUrl = onCall({ secrets: R2_SECRETS }, async (request) => {
  const d = request.data || {};
  const { ref, id } = await requireStaff(request, d.courseId);
  const contentType = String(d.contentType || 'application/pdf');
  const size = Number(d.size || 0);
  if (contentType !== 'application/pdf') throw new HttpsError('invalid-argument', 'الملفات المسموحة PDF فقط');
  if (size > MAX_BYTES) throw new HttpsError('invalid-argument', 'الحد الأقصى لحجم الملف 50 ميجا');
  const count = await ref.collection('files').limit(MAX_FILES + 1).get();
  if (count.size >= MAX_FILES) throw new HttpsError('failed-precondition', `الحد الأقصى ${MAX_FILES} ملف لكل كورس`);
  const key = `courses/${id}/files/${Date.now()}_${safeName(d.fileName)}`;
  const signed = presignedUrl({ method: 'PUT', key, expiresSeconds: 900, contentType });
  return { ...signed, key, token: `r2course:${id}:${key}` };
});

/** بعد رفع الملف: data: { courseId, key, title?, size, contentType? } */
exports.registerCourseFile = onCall({ secrets: R2_SECRETS }, async (request) => {
  const d = request.data || {};
  const { uid, ref } = await requireStaff(request, d.courseId);
  const key = String(d.key || '').trim();
  if (!key.startsWith(`courses/${ref.id}/files/`)) throw new HttpsError('invalid-argument', 'مسار الملف غير صحيح');
  const size = Number(d.size || 0);
  if (size > MAX_BYTES) throw new HttpsError('invalid-argument', 'الحد الأقصى لحجم الملف 50 ميجا');
  const title = String(d.title || '').trim().slice(0, 120) || safeName(key.split('/').pop()).replace(/\.[a-z0-9]+$/i, '');
  const doc = ref.collection('files').doc();
  await doc.set({
    title, r2Key: key, size, contentType: String(d.contentType || 'application/pdf'),
    order: Date.now(), createdAt: FV.serverTimestamp(), createdBy: uid,
  });
  return { ok: true, id: doc.id };
});

/** data: { courseId, fileId } — بيحذف الملف من R2 والمستند. */
exports.deleteCourseFile = onCall({ secrets: R2_SECRETS }, async (request) => {
  const d = request.data || {};
  const { ref } = await requireStaff(request, d.courseId);
  const docRef = ref.collection('files').doc(String(d.fileId || ''));
  const snap = await docRef.get();
  if (!snap.exists) throw new HttpsError('not-found', 'الملف غير موجود');
  const key = String(snap.data()?.r2Key || '');
  if (key) { try { await deleteObject(key); } catch (e) { console.error('r2 delete', e?.message); } }
  await docRef.delete();
  return { ok: true };
});

/** ملفات الكورس (ميتاداتا بدون روابط). data: { courseId } — متاح للجميع للمعاينة بالعناوين فقط لو الكورس منشور. */
exports.listCourseFiles = onCall(async (request) => {
  const { ref, id, c } = await loadCourse(request.data?.courseId);
  const uid = request.auth?.uid;
  const published = c.isPublished === true || c.status === 'published';
  const access = uid ? ((String(c.instructorId || '') === uid) || (await isAdminUid(uid)) || (await hasAccess(uid, id))) : false;
  if (!published && !access) throw new HttpsError('permission-denied', 'الكورس غير منشور');
  const snap = await ref.collection('files').orderBy('order').get();
  const items = snap.docs.map((d) => {
    const f = d.data() || {};
    return { id: d.id, title: f.title, size: Number(f.size || 0), contentType: f.contentType || 'application/pdf', createdAtMs: f.order || null };
  });
  return { ok: true, items, canDownload: access };
});

/** رابط تحميل موقّع 10 دقايق. data: { courseId, fileId } — للمشتركين والمفهم والأدمن فقط. */
exports.getCourseFileUrl = onCall({ secrets: R2_SECRETS }, async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const { ref, id, c } = await loadCourse(d.courseId);
  const staff = String(c.instructorId || '') === uid || (await isAdminUid(uid));
  if (!staff && !(await hasAccess(uid, id))) throw new HttpsError('permission-denied', 'لازم تكون مشترك في الكورس');
  const snap = await ref.collection('files').doc(String(d.fileId || '')).get();
  if (!snap.exists || !snap.data()?.r2Key) throw new HttpsError('not-found', 'الملف غير موجود');
  const f = snap.data();
  const signed = presignedUrl({ method: 'GET', key: String(f.r2Key), expiresSeconds: 600 });
  const me = (await db.collection('users').doc(uid).get()).data() || {};
  return {
    ...signed, title: f.title, size: Number(f.size || 0), expiresSeconds: 600,
    watermark: { uid, name: String(me.name || me.fullName || ''), publicId: String(me.publicId || '') },
  };
});
