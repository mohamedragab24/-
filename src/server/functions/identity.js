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
  if (x) {
    let back = x.back || '';
    if (!back && x.backStoredSeparately) back = ((await db.collection('identityDocs').doc(target + '__back').get()).data() || {}).data || '';
    return { front: x.front || '', back, selfie: x.selfie || '', docType: x.docType || '', submittedAt: x.submittedAt || '' };
  }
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
  // قرار محمد ٣١ ديسمبر ٢٠٢٦: التحقق هو الاعتماد — اعتماد الهوية بيخلي isProfileApproved = true
  // تلقائيًا (مفيش خطوة اعتماد يدوية منفصلة). بنسجّل مين/إمتى/إزاي.
  const before = (await db.collection('users').doc(target).get()).data() || {};
  await db.collection('users').doc(target).set(approve
    ? {
      isVerified: true, verificationStatus: 'verified', verifiedAt: at, verificationRejectReason: FV.delete(),
      isProfileApproved: true, profileApprovedAt: at, profileApprovedAtMs: Date.now(),
      profileApprovedBy: uid, profileApprovalSource: 'identity_verification',
      profilePicturePending: before.pendingProfilePictureUrl ? true : before.profilePicturePending === true,
    }
    : { isVerified: false, verificationStatus: 'rejected', verificationRejectReason: reason, isProfileApproved: false }, { merge: true });
  await db.collection('adminLogs').add({
    action: approve ? 'approve_identity_and_profile' : 'reject_identity',
    targetUserId: target, adminId: uid, reason,
    profileApprovedAutomatically: approve === true,
    timestamp: FV.serverTimestamp(),
  }).catch(() => {});
  const notificationRef = db.collection('users').doc(target).collection('notifications').doc();
  const body = approve ? 'تقدر دلوقتي تنشئ مجموعات وتقدم عروض وترفع كورسات وتسحب أرباحك.' : `السبب: ${reason}. ارفع الوثائق من جديد.`;
  const notification = {
    userId: target,
    title: approve ? 'تم توثيق هويتك بنجاح' : 'تم رفض طلب توثيق الهوية',
    body, message: body,
    type: approve ? 'verification_success' : 'verification_failed', read: false, createdAt: FV.serverTimestamp(),
  };
  const notificationBatch = db.batch();
  notificationBatch.set(notificationRef, notification);
  notificationBatch.set(db.collection('notifications').doc(`${target}_${notificationRef.id}`), notification);
  await notificationBatch.commit();
  return { ok: true };
});

/**
 * ترحيل صور البطاقات القديمة (users.idCardFront / idCardBack) إلى identityDocs المقيّدة.
 * الأدمن فقط. { dryRun: true (افتراضي), limit: 20 }
 * - dryRun: بيرجّع أعداد فقط (ما بيقرأش ولا بيرجّع أي صورة).
 * - التنفيذ: لكل مستخدم: ينسخ ← يقرأ النسخة ويقارن حرف بحرف ← بس بعدها يحذف الحقلين القديمين.
 * لو الصور أكبر من حد مستند Firestore، الخلفية تتخزن في identityDocs/{uid}__back.
 */
exports.adminMigrateLegacyIdDocs = onCall(async (request) => {
  const uid = request?.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول');
  const me = (await db.collection('users').doc(uid).get()).data() || {};
  if (!(me.isAdmin === true || me.role === 'admin')) throw new HttpsError('permission-denied', 'للأدمن فقط');
  const dryRun = request.data?.dryRun !== false;
  const limit = Math.min(Math.max(Number(request.data?.limit) || 20, 1), 50);
  const ids = new Set();
  for (const f of ['idCardFront', 'idCardBack']) {
    const q = await db.collection('users').where(f, '>=', '').select().get(); // معرّفات فقط، بدون قراءة الصور
    q.forEach((d) => ids.add(d.id));
  }
  const all = [...ids];
  if (dryRun) return { dryRun: true, usersWithLegacyFields: all.length };
  const out = { dryRun: false, found: all.length, migrated: 0, failed: 0, skipped: 0 };
  for (const id of all.slice(0, limit)) {
    try {
      const uRef = db.collection('users').doc(id);
      const u = (await uRef.get()).data() || {};
      const front = typeof u.idCardFront === 'string' ? u.idCardFront : '';
      const back = typeof u.idCardBack === 'string' ? u.idCardBack : '';
      if (!front && !back) { out.skipped++; continue; }
      const dRef = db.collection('identityDocs').doc(id);
      const existing = (await dRef.get()).data();
      const split = front.length + back.length > 900 * 1024;
      const base = existing || { uid: id, docType: 'national_id', selfie: '', submittedAt: u.verificationSubmittedAt || '', legacy: true };
      const doc = { ...base, front: front || base.front || '', back: split ? '' : (back || base.back || ''), backStoredSeparately: split, migratedAt: new Date().toISOString() };
      await dRef.set(doc);
      if (split) await db.collection('identityDocs').doc(id + '__back').set({ uid: id, part: 'back', data: back });
      // تحقق من النسخة قبل الحذف
      const chk = (await dRef.get()).data() || {};
      const chkBack = split ? ((await db.collection('identityDocs').doc(id + '__back').get()).data() || {}).data || '' : chk.back || '';
      if ((front && chk.front !== front) || (back && chkBack !== back)) { out.failed++; continue; }
      await uRef.update({ idCardFront: FV.delete(), idCardBack: FV.delete() });
      out.migrated++;
    } catch (e) {
      out.failed++;
      console.error('migrate legacy id failed', id, e?.message);
    }
  }
  return out;
});

module.exports._requireVerifiedIdentity = requireVerifiedIdentity;
module.exports._isVerified = isVerified;
