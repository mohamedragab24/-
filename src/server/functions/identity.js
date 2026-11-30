'use strict';
/**
 * توثيق الهوية (إلزامي لـ: إنشاء أول مجموعة، تقديم أول عرض تفهيم، رفع أول كورس، سحب الأرباح).
 * الحالة في users/{uid}: verificationStatus = none | pending | verified | rejected
 * (نفس الحقل الموجود أصلاً ولوحة الأدمن بتقرأه) + verificationRejectReason عند الرفض.
 * الصور تتخزن في مجموعة خاصة identityDocs (قراءتها للأدمن فقط) وليس في مستند المستخدم العام.
 */
const { onCall, HttpsError } = require('./shim').https;
const admin = require('firebase-admin');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;

const DOC_TYPES = ['national_id', 'passport', 'driver_license'];
const MAX_IMAGE_CHARS = 700 * 1024; // data URL (≈ 500KB صورة)؛ مستند Firestore حده 1MB
const IDENTITY_ACTIONS = {
  create_group: 'إنشاء مجموعة',
  make_offer: 'تقديم عرض تفهيم',
  upload_course: 'رفع كورس',
  withdraw: 'سحب الأرباح',
};

function isVerified(u) {
  return !!u && (u.verificationStatus === 'verified' || u.isVerified === true);
}

/** يرمي خطأ بكود identity-required لو الحساب مش موثّق. action: واحد من IDENTITY_ACTIONS */
async function requireVerifiedIdentity(uid, action, meData) {
  const me = meData || (await db.collection('users').doc(uid).get()).data() || {};
  if (me.isAdmin === true || me.role === 'admin') return me;
  if (isVerified(me)) return me;
  const status = me.verificationStatus || 'none';
  const what = IDENTITY_ACTIONS[action] || 'هذا الإجراء';
  const msg = status === 'pending'
    ? `طلب توثيق هويتك قيد المراجعة. هتقدر تكمّل (${what}) بعد اعتماده.`
    : status === 'rejected'
      ? `تم رفض طلب توثيق الهوية${me.verificationRejectReason ? ' (' + me.verificationRejectReason + ')' : ''}. ارفع الوثائق من جديد عشان تقدر (${what}).`
      : `لازم توثّق هويتك الأول عشان تقدر (${what}).`;
  throw new HttpsError('failed-precondition', msg, { code: 'identity-required', identityStatus: status, action });
}

function checkImage(v, label) {
  const s = String(v || '');
  if (!/^data:image\/(jpeg|jpg|png|webp);base64,/i.test(s)) throw new HttpsError('invalid-argument', `${label}: لازم صورة JPG أو PNG أو WEBP`);
  if (s.length > MAX_IMAGE_CHARS) throw new HttpsError('invalid-argument', `${label}: الصورة كبيرة. صغّرها لأقل من 500 كيلوبايت`);
  return s;
}

/** المستخدم يرفع وثائقه: { docType, front, back?, selfie? } (data URLs). */
exports.submitIdentityVerification = onCall(async (request) => {
  const uid = request?.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول');
  const d = request.data || {};
  const docType = String(d.docType || 'national_id');
  if (!DOC_TYPES.includes(docType)) throw new HttpsError('invalid-argument', 'نوع الوثيقة غير مدعوم');
  const front = checkImage(d.front, 'الوجه الأمامي');
  const back = docType === 'passport' ? '' : checkImage(d.back, 'الوجه الخلفي');
  const selfie = d.selfie ? checkImage(d.selfie, 'صورة السيلفي') : '';
  const uRef = db.collection('users').doc(uid);
  const u = (await uRef.get()).data();
  if (!u) throw new HttpsError('not-found', 'الحساب غير موجود');
  if (isVerified(u)) throw new HttpsError('failed-precondition', 'هويتك موثّقة بالفعل');
  if (u.verificationStatus === 'pending') throw new HttpsError('failed-precondition', 'طلبك قيد المراجعة بالفعل');
  const at = new Date().toISOString();
  await db.collection('identityDocs').doc(uid).set({ uid, docType, front, back, selfie, submittedAt: at });
  await uRef.set({ verificationStatus: 'pending', verificationSubmittedAt: at, verificationRejectReason: FV.delete() }, { merge: true });
  return { ok: true, identityStatus: 'pending' };
});

/** حالة التوثيق + قائمة الإجراءات المقفولة (يقرأها الويب والتطبيق) */
exports.getIdentityStatus = onCall(async (request) => {
  const uid = request?.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول');
  const u = (await db.collection('users').doc(uid).get()).data() || {};
  const verified = isVerified(u) || u.isAdmin === true || u.role === 'admin';
  return {
    identityStatus: verified ? 'verified' : (u.verificationStatus || 'none'),
    rejectReason: u.verificationRejectReason || null,
    verified,
    blockedActions: verified ? [] : Object.keys(IDENTITY_ACTIONS),
    docTypes: DOC_TYPES,
    maxImageBytes: Math.floor(MAX_IMAGE_CHARS * 0.75),
  };
});

/** الأدمن: صور الوثائق المرفوعة لمستخدم (للعرض في لوحة التوثيق). */
exports.adminGetIdentityDocs = onCall(async (request) => {
  const uid = request?.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول');
  const me = (await db.collection('users').doc(uid).get()).data() || {};
  if (!(me.isAdmin === true || me.role === 'admin')) throw new HttpsError('permission-denied', 'للأدمن فقط');
  const target = String(request.data?.uid || '');
  if (!target) throw new HttpsError('invalid-argument', 'uid مطلوب');
  const snap = await db.collection('identityDocs').doc(target).get();
  const x = snap.exists ? snap.data() : null;
  if (x) return { front: x.front || '', back: x.back || '', selfie: x.selfie || '', docType: x.docType || '', submittedAt: x.submittedAt || '' };
  // توافق مع الطلبات القديمة المخزنة داخل مستند المستخدم
  const old = (await db.collection('users').doc(target).get()).data() || {};
  return { front: old.idCardFront || '', back: old.idCardBack || '', selfie: '', docType: 'national_id', submittedAt: '' };
});

/** الأدمن: اعتماد/رفض مع سبب (يُرسل إشعار ويحدّث الحالة). */
exports.adminDecideIdentity = onCall(async (request) => {
  const uid = request?.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول');
  const me = (await db.collection('users').doc(uid).get()).data() || {};
  if (!(me.isAdmin === true || me.role === 'admin')) throw new HttpsError('permission-denied', 'للأدمن فقط');
  const target = String(request.data?.uid || '');
  const approve = request.data?.approve === true;
  const reason = String(request.data?.reason || '').trim().slice(0, 200);
  if (!target) throw new HttpsError('invalid-argument', 'uid مطلوب');
  if (!approve && !reason) throw new HttpsError('invalid-argument', 'اكتب سبب الرفض');
  const at = new Date().toISOString();
  await db.collection('users').doc(target).set(approve
    ? { isVerified: true, verificationStatus: 'verified', verifiedAt: at, verificationRejectReason: FV.delete() }
    : { isVerified: false, verificationStatus: 'rejected', verificationRejectReason: reason }, { merge: true });
  await db.collection('notifications').add({
    userId: target,
    title: approve ? 'تم توثيق هويتك بنجاح' : 'تم رفض طلب توثيق الهوية',
    message: approve ? 'تقدر دلوقتي تنشئ مجموعات وتقدم عروض وترفع كورسات وتسحب أرباحك.' : `السبب: ${reason}. ارفع الوثائق من جديد.`,
    type: approve ? 'verification_success' : 'verification_failed', read: false, createdAt: at,
  });
  return { ok: true };
});

module.exports._requireVerifiedIdentity = requireVerifiedIdentity;
module.exports._isVerified = isVerified;
