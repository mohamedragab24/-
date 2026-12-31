/** تسجيلات المحاضرات (lectureRecordings): مشاهدة وحذف من لوحة الأدمن في التطبيق. */
const { onCall, HttpsError } = require('./shim').https;
const { optionalId } = require('./validate-id');
const admin = require('firebase-admin');
const { presignedUrl, deleteObject } = require('./r2');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;
const R2_SECRETS = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET'];

const requireAdmin = async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  const p = (await db.collection('users').doc(uid).get()).data() || {};
  if (!(request.auth.token?.admin === true || p.isAdmin === true || p.role === 'admin')) throw new HttpsError('permission-denied', 'للأدمن فقط');
  return { uid, profile: p };
};

exports.getLectureRecordingUrl = onCall({ secrets: R2_SECRETS }, async (request) => {
  const { uid, profile } = await requireAdmin(request);
  const id = optionalId(request.data?.id, 'id');
  const snap = await db.collection('lectureRecordings').doc(id).get();
  if (!snap.exists || !snap.data()?.r2Key) throw new HttpsError('not-found', 'التسجيل غير متاح بعد');
  const signed = presignedUrl({ method: 'GET', key: String(snap.data().r2Key), expiresSeconds: 1800 });
  return { ...signed, watermark: { uid, name: String(profile.name || profile.fullName || ''), publicId: String(profile.publicId || '') } };
});

/**
 * SHR-31: مسار حذف تسجيل محاضرة واحدة من الإدارة اتشال نهائيًا.
 * الحذف ليه ثلاث حالات بس: صاحب المجموعة يمسح التسجيل، أو يمسح المجموعة، أو الاشتراك يخلص
 * ولم يتجدد لحد ما الإدارة تحذف المجموعة (deleteGroup/purgeGroup في groups.js/group-plans.js).
 * مفيش حذف بمدة لتسجيلات المجموعات، وتسجيلات الاستفهام بتتحذف بعد 35 يومًا من ended_at في
 * session-recordings.js (SHR-02) — مش من هنا.
 */
