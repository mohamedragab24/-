const { onCall, HttpsError } = require('./shim').https;
const { onDocumentCreated, onDocumentUpdated, onDocumentWritten } = require('./shim').firestore;
const admin = require("firebase-admin");
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { presignedUrl, putObject } = require('./r2');
const { tryConfirmPayment, phoneKey } = require('./payment-verify');
/** يوحّد شكل حسابات الاستقبال: accounts[] الجديدة أو accountNumber القديمة */
const methodAccounts = (m) => {
  const list = Array.isArray(m?.accounts) ? m.accounts : [];
  const out = list.map((a) => ({ label: String(a?.label || ''), number: String(a?.number || '') })).filter((a) => a.number);
  if (!out.length && m?.accountNumber) out.push({ label: String(m.name || ''), number: String(m.accountNumber) });
  return out;
};
const R2_SECRETS = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET'];
const R2_PUBLIC_BASE = process.env.R2_PUBLIC_BASE_URL || 'https://fahmny-r2.mohamedragabewiess.workers.dev';
const entitlementKey = (uid, courseId) => crypto.createHash('sha256').update(`${uid}:${courseId}`).digest('hex');
const isAdminRequest = async (request) => { const uid = request.auth?.uid; if (!uid) return false; const me = await db.collection('users').doc(uid).get(); const p = me.data() || {}; return request.auth.token?.admin === true || p.isAdmin === true || p.role === 'admin'; };

/** Secure admin wallet adjustment. The client never writes the authoritative balance directly. */
exports.adminAdjustWallet = onCall(async (request) => {
  if (!(await isAdminRequest(request))) throw new HttpsError('permission-denied', 'ليس لديك صلاحية إدارة المحافظ');
  const userId = String(request.data?.userId || '').trim();
  const action = String(request.data?.action || '').trim();
  const amount = Number(request.data?.amount || 0);
  const details = String(request.data?.details || '').trim();
  const paymentMethod = String(request.data?.paymentMethod || '').trim();
  if (!userId || !['deposit', 'withdrawal'].includes(action) || !Number.isFinite(amount) || amount <= 0 || !details || (action === 'deposit' && !paymentMethod)) {
    throw new HttpsError('invalid-argument', 'بيانات تعديل الرصيد غير صحيحة');
  }
  const userRef = db.collection('users').doc(userId);
  const walletRef = db.collection('wallets').doc(userId);
  const txRef = userRef.collection('transactions').doc();
  const now = admin.firestore.FieldValue.serverTimestamp();
  let newBalance = 0;
  await db.runTransaction(async (tx) => {
    const userSnap = await tx.get(userRef);
    if (!userSnap.exists) throw new HttpsError('not-found', 'المستخدم غير موجود');
    const walletSnap = await tx.get(walletRef);
    let current = Number(walletSnap.data()?.balance);
    if (!Number.isFinite(current)) {
      current = Number(userSnap.data()?.balance);
    }
    if (!Number.isFinite(current)) {
      current = 0;
      const ledgerSnap = await tx.get(userRef.collection('transactions'));
      ledgerSnap.forEach((d) => {
        const t = d.data() || {};
        if (['rejected', 'pending', 'cancelled'].includes(String(t.status || ''))) return;
        const n = Number(t.amount || 0);
        if (['deposit', 'earning', 'refund'].includes(String(t.type || ''))) current += n;
        else current -= n;
      });
    }
    const next = action === 'deposit' ? current + amount : current - amount;
    if (action === 'withdrawal' && next < -0.0001) throw new HttpsError('failed-precondition', 'رصيد المستخدم غير كافٍ');
    newBalance = Math.round(next * 100) / 100;
    tx.set(walletRef, { balance: newBalance, updatedAt: now }, { merge: true });
    tx.set(userRef, { balance: newBalance, updatedAt: now }, { merge: true });
    tx.set(txRef, { amount, type: action, status: 'completed', details, source: 'admin', adminUid: request.auth.uid, timestamp: now, balanceAfter: newBalance, paymentMethod: action === 'deposit' ? paymentMethod : 'admin_adjustment' });
  });
  await db.collection('adminLogs').add({ action: action === 'deposit' ? 'manual_recharge' : 'manual_deduction', targetUserId: userId, amount, reason: details, paymentMethod: action === 'deposit' ? paymentMethod : 'admin_adjustment', adminUid: request.auth.uid, timestamp: now });
  return { ok: true, balance: newBalance, transactionId: txRef.id };
});

if (!admin.apps.length) {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) throw new Error('FIREBASE_SERVICE_ACCOUNT env var is missing');
  const sa = JSON.parse(raw);
  admin.initializeApp({ credential: admin.credential.cert(sa), projectId: sa.project_id });
}
const db = admin.firestore();

/** يحوّل أي مصدر شراء قديم/جديد إلى مستند purchases الرسمي (يعالج حالات: users/{uid}/purchases القديمة، أو payments مكتملة بلا purchases). */
const healPurchase = async (uid, courseId, extra) => {
  try {
    await db.collection('purchases').doc(`${uid}_${courseId}`).set({
      uid, courseId, status: 'completed', ...extra, updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });
  } catch (e) { console.error('healPurchase failed', e); }
};
/** مصدر واحد لحقيقة الاشتراك: نفس منطق التطبيق (purchases ← القديم ← payments المكتملة). */
const hasEntitlement = async (uid, courseId) => {
  const main = await db.collection('purchases').doc(`${uid}_${courseId}`).get();
  if (main.exists && main.data()?.status === 'completed') {
    const exp = main.data()?.expiresAt;
    if (typeof exp === 'number' && exp > 0 && Date.now() > exp) return false; // انتهت صلاحية الكورس
    return true;
  }
  const legacy = await db.collection('users').doc(uid).collection('purchases').doc(courseId).get();
  if (legacy.exists && !['cancelled', 'refunded'].includes(String(legacy.data()?.status || ''))) {
    await healPurchase(uid, courseId, { source: 'legacy' });
    return true;
  }
  const pay = await db.collection('payments').where('uid', '==', uid).where('courseId', '==', courseId).where('status', '==', 'completed').limit(1).get();
  if (!pay.empty) {
    const d = pay.docs[0];
    await healPurchase(uid, courseId, { paymentId: d.id, amountPaid: Number(d.data()?.amount || 0), orderNumber: String(d.data()?.orderNumber || ''), source: 'payments' });
    return true;
  }
  return false;
};
const getBucket = () => admin.storage().bucket(); // lazy: لا يكسر النشر لو الـ bucket غير مضبوط

// How long a signed video URL stays valid before the app must ask again.
const SIGNED_URL_TTL_MS = 10 * 60 * 1000; // 10 minutes

/**
 * Callable function: getSignedVideoUrl({ courseId, lessonId })
 *
 * This is the entire content-protection mechanism described in the
 * project spec: the app never holds a real video URL — it asks this
 * function every time it wants to play (or resume, or move to the next
 * lesson), and only gets a URL back if all checks pass.
 */
exports.getSignedVideoUrl = onCall({ secrets: R2_SECRETS }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "لازم تسجل الدخول أولاً");
  const { courseId, lessonId } = request.data || {};
  if (!courseId || !lessonId) throw new HttpsError("invalid-argument", "بيانات الدرس غير مكتملة");

  let lesson = null;
  try {
    const snap = await db.collection("courses").doc(courseId).collection("lessons").doc(lessonId).get();
    if (snap.exists) lesson = snap.data() || {};
  } catch (_) {}
  // SHR-24: مفاتيح فيديو الكورس مقفولة على الـWorker — الدرس يُقرأ من Firestore فقط،
  // ومفيش أي قراءة لـ manifest.json من الرابط العام.
  if (!lesson) throw new HttpsError("not-found", "الدرس غير موجود");

  let purchased = false;
  if (lesson.isPreview === true || lesson.isFreePreview === true) {
    purchased = true;
  } else {
    try { purchased = await hasEntitlement(uid, courseId); } catch (_) {}
    if (!purchased) {
      // الأدمن وصاحب الكورس يشاهدان كورسهما دائمًا
      try {
        const me = (await db.collection('users').doc(uid).get()).data() || {};
        const isAdm = request.auth.token?.admin === true || me.isAdmin === true || me.role === 'admin';
        const cs = (await db.collection('courses').doc(String(courseId)).get()).data() || {};
        purchased = isAdm || [cs.instructorId, cs.ownerUid, cs.instructorUid, cs.createdBy].includes(uid);
      } catch (_) {}
    }
    if (!purchased) {
      try {
        const response = await fetch(`${R2_PUBLIC_BASE}/entitlements/${entitlementKey(uid, courseId)}.json`);
        if (response.ok) {
          const entitlement = await response.json();
          purchased = entitlement?.status === 'completed' && String(entitlement?.uid || '') === uid && String(entitlement?.courseId || '') === courseId;
        }
      } catch (_) {}
    }
    if (!purchased) throw new HttpsError("permission-denied", "لازم تشتري الكورس الأول");
  }

  const r2Key = String(lesson.r2Key || '');
  if (!r2Key && !lesson.storagePath) throw new HttpsError("failed-precondition", "ملف الفيديو غير متاح حاليًا");

  // SHR-27: مفتاح التشغيل (mobile_tablet / mobile_tablet_desktop / desktop) بيتفحص على السيرفر
  const video = require('./video-access')._video;
  const courseDoc = (await db.collection('courses').doc(String(courseId)).get().catch(() => null))?.data() || {};
  video.assertPlaybackAllowed(video.policyOf(courseDoc), video.deviceClassFrom(request));
  // SHR-25: صلاحية الملف/الشراء — الرابط عمره ما يعدّي انتهاء الصلاحية، والمنتهي مرفوض
  const isPreview = lesson.isPreview === true || lesson.isFreePreview === true;
  const entExpiry = isPreview ? null : await video.entitlementExpiry(uid, String(courseId));
  video.assertNotExpired(entExpiry);
  const ttlMs = video.clampTtl(SIGNED_URL_TTL_MS, entExpiry);
  if (ttlMs <= 0) throw new HttpsError("permission-denied", "انتهت صلاحية الوصول لهذا المحتوى");

  let url;
  let expiresAtMs = Date.now() + ttlMs;
  if (r2Key) {
    const signed = presignedUrl({ method: 'GET', key: r2Key, expiresSeconds: Math.floor(ttlMs / 1000) });
    url = signed.url; expiresAtMs = signed.expiresAtMs;
  } else {
    const [legacyUrl] = await getBucket().file(lesson.storagePath).getSignedUrl({ version: 'v4', action: 'read', expires: Date.now() + ttlMs });
    url = legacyUrl;
  }
  await db.collection("sessions").add({ uid, courseId, lessonId, issuedAt: admin.firestore.FieldValue.serverTimestamp() });
  return { url, expiresAtMs };
});

/** Create a short-lived R2 PUT URL. The browser uploads the file directly to R2;
 * no R2 secret is ever sent to the browser. */
exports.createR2UploadUrl = onCall({ secrets: R2_SECRETS }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  const profile = await db.collection('users').doc(uid).get();
  const p = profile.data() || {};
  const isAdmin = p.isAdmin === true || p.role === 'admin' || request.auth.token?.admin === true;
  if (!isAdmin && p.mode !== 'mofahhem') throw new HttpsError('permission-denied', 'رفع الملفات متاح للمُفهّمين والأدمن فقط');

  const data = request.data || {};
  const courseId = String(data.courseId || '').trim();
  const kind = String(data.kind || '').trim();
  const fileName = String(data.fileName || 'file.bin').trim();
  const contentType = String(data.contentType || 'application/octet-stream').trim();
  const lessonNumber = Number(data.lessonNumber || 0);
  if (!courseId || !['cover', 'lesson'].includes(kind)) throw new HttpsError('invalid-argument', 'بيانات الرفع غير صحيحة');
  if (kind === 'lesson' && (!Number.isInteger(lessonNumber) || lessonNumber < 1 || lessonNumber > 110)) {
    throw new HttpsError('invalid-argument', 'رقم الدرس غير صحيح');
  }
  const safe = fileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-180) || 'file.bin';
  const key = kind === 'cover'
    ? `courses/${courseId}/cover/${Date.now()}_${safe}`
    : `courses/${courseId}/lessons/${String(lessonNumber).padStart(2, '0')}/${Date.now()}_${safe}`;
  const signed = presignedUrl({ method: 'PUT', key, expiresSeconds: 900, contentType });
  return { ...signed, key, token: kind === 'cover' ? `r2cover:${courseId}:${key}` : `r2:${courseId}:${lessonNumber}:${key}` };
});


/**
 * رفع وسائط عامة إلى R2 (بدون Firebase Storage): صورة الحساب (قيد المراجعة)، أعمال المفهمين، ملفات الجلسات.
 * data: { kind: 'profile'|'portfolio'|'meeting', fileName, contentType, size, channel? }
 * يرجّع { url (PUT مؤقت), key, publicUrl }.
 */
exports.createMediaUploadUrl = onCall({ secrets: R2_SECRETS }, async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  const data = request.data || {};
  const kind = String(data.kind || '');
  const contentType = String(data.contentType || 'application/octet-stream');
  const size = Number(data.size || 0);
  const safe = String(data.fileName || 'file').replace(/[^a-zA-Z0-9._-]/g, '_').slice(-120) || 'file';
  const stamp = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  let key;
  if (kind === 'profile') {
    if (!contentType.startsWith('image/')) throw new HttpsError('invalid-argument', 'الصورة يجب أن تكون ملف صورة');
    if (size > 5 * 1024 * 1024) throw new HttpsError('invalid-argument', 'الحد الأقصى لحجم الصورة 5 ميجا');
    key = `pending/profiles/${uid}/${stamp}.jpg`;
  } else if (kind === 'portfolio') {
    const me = (await db.collection('users').doc(uid).get()).data() || {};
    const ok = me.role === 'mufhem' || me.mode === 'mofahhem' || me.isAdmin === true || me.role === 'admin';
    if (!ok) throw new HttpsError('permission-denied', 'إضافة الأعمال للمُفهّمين فقط');
    if (!(contentType.startsWith('video/') || contentType.startsWith('image/'))) throw new HttpsError('invalid-argument', 'نوع الملف غير مدعوم');
    if (size > 2 * 1024 * 1024 * 1024) throw new HttpsError('invalid-argument', 'الحد الأقصى للملف 2 جيجا');
    key = `portfolio/${uid}/${stamp}_${safe}`;
  } else if (kind === 'whatsapp') {
    if (!(await isAdminRequest(request))) throw new HttpsError('permission-denied', 'للأدمن فقط');
    if (!contentType.startsWith('image/')) throw new HttpsError('invalid-argument', 'لازم تكون صورة');
    if (size > 3 * 1024 * 1024) throw new HttpsError('invalid-argument', 'الحد الأقصى للصورة 3 ميجا');
    key = `whatsapp/${stamp}.jpg`;
  } else if (kind === 'receipt') {
    if (!(await isAdminRequest(request))) throw new HttpsError('permission-denied', 'للأدمن فقط');
    if (!contentType.startsWith('image/') && contentType !== 'application/pdf') throw new HttpsError('invalid-argument', 'الإيصال صورة أو PDF');
    if (size > 10 * 1024 * 1024) throw new HttpsError('invalid-argument', 'الحد الأقصى 10 ميجا');
    key = `receipts/${stamp}_${safe}`;
  } else if (kind === 'meeting') {
    if (!(contentType === 'application/pdf' || contentType.startsWith('image/'))) throw new HttpsError('invalid-argument', 'المسموح PDF أو صور فقط');
    if (size > 30 * 1024 * 1024) throw new HttpsError('invalid-argument', 'الحد الأقصى للملف 30 ميجا');
    const channel = String(data.channel || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
    if (!channel) throw new HttpsError('invalid-argument', 'الجلسة غير محددة');
    key = `meeting/${channel}/${stamp}_${safe}`;
  } else {
    throw new HttpsError('invalid-argument', 'نوع الرفع غير صحيح');
  }
  const signed = presignedUrl({ method: 'PUT', key, expiresSeconds: 900, contentType });
  return { ...signed, key, publicUrl: `${R2_PUBLIC_BASE}/${key}` };
});

/** Resolve an R2 media token into a short-lived GET URL. */
exports.getR2MediaUrl = onCall({ secrets: R2_SECRETS }, async (request) => {
  const token = String(request.data?.token || '').trim();
  if (!token) throw new HttpsError('invalid-argument', 'رابط الملف غير موجود');
  const parts = token.split(':');
  const type = parts[0];
  const courseId = parts[1];
  const key = type === 'r2' ? parts.slice(3).join(':') : parts.slice(2).join(':');
  if (!courseId || !key || !['r2', 'r2cover'].includes(type)) throw new HttpsError('invalid-argument', 'رابط R2 غير صالح');

  const courseSnap = await db.collection('courses').doc(courseId).get();
  if (!courseSnap.exists) throw new HttpsError('not-found', 'الكورس غير موجود');
  const course = courseSnap.data() || {};
  const uid = request.auth?.uid;
  if (type === 'r2cover') {
    if (String(course.coverUrl || '') !== token) throw new HttpsError('permission-denied', 'ملف الغلاف غير مطابق');
    if (!course.isPublished && course.status !== 'published') throw new HttpsError('permission-denied', 'الكورس غير منشور');
  } else {
    if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
    const profile = await db.collection('users').doc(uid).get();
    const p = profile.data() || {};
    const adminUser = p.isAdmin === true || p.role === 'admin' || request.auth.token?.admin === true;
    const lessonNo = Number(parts[2] || 0);
    const lessonSnap = await db.collection('courses').doc(courseId).collection('lessons')
      .where('lessonNumber', '==', lessonNo).limit(1).get();
    const lesson = lessonSnap.empty ? null : lessonSnap.docs[0].data();
    if (!lesson || String(lesson.r2Key || '') !== key) {
      throw new HttpsError('permission-denied', 'ملف الدرس غير مطابق');
    }
    if (!adminUser && !(lesson.isPreview === true || lesson.isFreePreview === true)) {
      if (!(await hasEntitlement(uid, courseId))) throw new HttpsError('permission-denied', 'لازم تشتري الكورس الأول');
    }
  }
  const signed = presignedUrl({ method: 'GET', key, expiresSeconds: 600 });
  return signed;
});

/**
 * Keep the public instructor name on the owner's courses in sync with
 * the profile name. This runs with Admin SDK so users cannot edit course
 * metadata directly.
 */
exports.onUserProfileUpdated = onDocumentUpdated("users/{userId}", async (event) => {
  const before = event.data?.before?.data() || {};
  const after = event.data?.after?.data() || {};
  if ((before.name || "") === (after.name || "")) return;

  const courses = await db.collection("courses")
    .where("ownerUid", "==", event.params.userId)
    .get();

  if (courses.empty) return;
  const batch = db.batch();
  for (const doc of courses.docs) {
    batch.update(doc.ref, { instructorName: String(after.name || "") });
  }
  await batch.commit();
});

async function sendPurchaseNotification(uid, courseId, course) {
  const title = 'تم تأكيد شراء الكورس';
  const body = `تم تفعيل ${String(course.title || 'الكورس')} في حسابك ويمكنك بدء المشاهدة الآن.`;
  const imageUrl = String(course.thumbnailUrl || course.coverUrl || '');
  const notificationId = `purchase_${courseId}_${Date.now()}`;
  await db.collection('users').doc(uid).collection('notifications').doc(notificationId).set({ title, body, imageUrl, type: 'purchase_completed', courseId, read: false, createdAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
  const tokensSnap = await db.collection('users').doc(uid).collection('fcmTokens').get();
  const tokens = tokensSnap.docs.map(d => d.data()?.token).filter(Boolean);
  if (!tokens.length) return;
  for (let i = 0; i < tokens.length; i += 500) {
    await admin.messaging().sendEachForMulticast({
      tokens: tokens.slice(i, i + 500),
      notification: { title, body, ...(imageUrl ? { imageUrl } : {}) },
      data: { type: 'purchase_completed', courseId: String(courseId), notificationId }
    });
  }
}

/** Securely create a pending payment request for the current user. The actual purchase is completed only by the payment webhook. */
exports.purchaseCourse = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  const courseId = String(request.data?.courseId || '').trim();
  const paymentMethod = String(request.data?.paymentMethod || 'balance').trim();
  const phone = String(request.data?.phone || '').trim();
  if (!courseId) throw new HttpsError('invalid-argument', 'معرف الكورس غير صحيح');

  const supported = ['balance', 'vodafone_cash', 'orange_cash', 'etisalat_cash', 'we_pay', 'instapay', 'bank_transfer'];
  let dynamicMethod = null;
  if (!supported.includes(paymentMethod)) {
    const methodSnap = await db.collection('paymentMethods').doc(paymentMethod).get();
    dynamicMethod = methodSnap.exists ? (methodSnap.data() || {}) : null;
    if (!dynamicMethod || dynamicMethod.active === false) throw new HttpsError('invalid-argument', 'طريقة الدفع غير مدعومة أو غير مفعلة');
  }
  if (paymentMethod !== 'balance' && phone.replace(/[^\d+]/g, '').length < 8) {
    throw new HttpsError('invalid-argument', 'اكتب رقم الحساب أو الهاتف الذي تم الدفع منه');
  }

  try {
    const courseSnap = await db.collection('courses').doc(courseId).get();
    if (!courseSnap.exists) throw new HttpsError('not-found', 'الكورس غير موجود');
    const course = courseSnap.data() || {};
    if (course.status && course.status !== 'published' && course.isPublished !== true) throw new HttpsError('failed-precondition', 'الكورس غير منشور');
    const amount = Math.max(0, Number(course.price || 0));
    const purchaseRef = db.collection('purchases').doc(`${uid}_${courseId}`);
    const existing = await purchaseRef.get();
    if (existing.exists && existing.data()?.status === 'completed') {
      const old = existing.data() || {};
      return { ok: true, alreadyPurchased: true, paymentId: String(old.paymentId || ''), orderNumber: String(old.orderNumber || ''), amountPaid: Number(old.amountPaid || amount) };
    }
    // إيقاف الشراء: المفهم أو الأدمن أوقف استقبال طلبات شراء جديدة (الطلبات المعلّقة قبل الإيقاف تكتمل عادي)
    if (course.purchaseEnabled === false) throw new HttpsError('failed-precondition', 'شراء هذا الكورس متوقف حاليًا');
    // SHR-29: ممنوع شراء كورس سعره تحت الحد الأدنى لشريحة سعته
    await require('./course-pricing')._coursePricing.assertCoursePriceAtLeastFloor(courseId);

    const paymentRef = db.collection('payments').doc();
    const now = admin.firestore.FieldValue.serverTimestamp();
    const userSnap = await db.collection('users').doc(uid).get();
    const userData = userSnap.data() || {};
    const orderNumber = `FH-${Date.now().toString(36).toUpperCase()}-${paymentRef.id.slice(0, 6).toUpperCase()}`;
    const common = {
      orderNumber, uid, courseId, courseName: String(course.title || course.name || ''), amount,
      userName: String(userData.fullName || userData.name || request.auth.token?.name || ''),
      email: String(request.auth.token?.email || userData.email || ''),
      phone: String(userData.phone || ''),
      paymentPhone: paymentMethod === 'balance' ? '' : phone,
      publicId: String(userData.publicId || ''),
      source: String(request.data?.source || 'web'), createdAt: now
    };

    if (paymentMethod !== 'balance') {
      // الدفع الخارجي: لا يُفعَّل الكورس إلا بعد التحقق من عملية حقيقية وصلت عبر بوت تليجرام.
      const accounts = dynamicMethod ? methodAccounts(dynamicMethod) : [];
      await paymentRef.set({
        ...common, status: 'pending_verification', paymentMethod,
        paymentMethodName: String(dynamicMethod?.name || paymentMethod),
        paymentAccounts: accounts, paymentPhoneKey: phoneKey(phone),
        providerKey: String(dynamicMethod?.providerKey || ''), providerName: String(dynamicMethod?.providerName || ''),
        serviceName: String(dynamicMethod?.name || ''), paymentGroup: String(dynamicMethod?.group || ''),
      });
      // لو كانت العملية وصلت للبوت بالفعل نؤكد فورًا
      let status = 'pending_verification';
      try { status = (await tryConfirmPayment(paymentRef.id)).status; } catch (e) { console.error('instant verify failed', e); }
      return { ok: true, pending: status !== 'completed', status, paymentId: paymentRef.id, orderNumber, amountPaid: amount };
    }

    await db.runTransaction(async (tx) => {
      const purchaseSnap = await tx.get(purchaseRef);
      if (purchaseSnap.exists && purchaseSnap.data()?.status === 'completed') return;
      const userRef = db.collection('users').doc(uid);
      const walletRef = db.collection('wallets').doc(uid);
      const walletSnap = await tx.get(walletRef);
      const userForBalance = await tx.get(userRef);
      let balance = Number(walletSnap.data()?.balance);
      if (!Number.isFinite(balance)) balance = Number(userForBalance.data()?.balance);
      if (!Number.isFinite(balance)) {
        // نفس حساب صفحة المحفظة: السجل هو المصدر الأخير عند غياب wallets/users.balance
        const txSnap = await tx.get(userRef.collection('transactions'));
        balance = txSnap.docs.reduce((acc, d) => {
          const t = d.data() || {};
          if (['rejected', 'pending', 'cancelled'].includes(String(t.status || ''))) return acc;
          const n = Number(t.amount || 0);
          return ['deposit', 'earning', 'refund'].includes(String(t.type || '')) ? acc + n : acc - n;
        }, 0);
      }
      if (!Number.isFinite(balance)) balance = 0;
      if (balance + 0.0001 < amount) throw new HttpsError('failed-precondition', `رصيد المحفظة غير كافٍ. الرصيد الحالي ${balance.toFixed(2)} جنيه`);
      const nextBalance = Math.round((balance - amount) * 100) / 100;
      tx.set(walletRef, { balance: nextBalance, updatedAt: now }, { merge: true });
      tx.set(userRef, { balance: nextBalance, updatedAt: now }, { merge: true });
      tx.set(paymentRef, { ...common, status: 'completed', paymentMethod: 'wallet', completedAt: now });
      tx.set(userRef.collection('transactions').doc(), { amount, type: 'payment', status: 'completed', details: `شراء كورس: ${common.courseName || courseId}`, courseId, paymentId: paymentRef.id, orderNumber, timestamp: now, balanceAfter: nextBalance, paymentMethod: 'wallet' });
      tx.set(purchaseRef, { uid, courseId, status: 'completed', amountPaid: amount, paymentId: paymentRef.id, orderNumber, paymentMethod: 'wallet', source: common.source, purchasedAt: now, updatedAt: now }, { merge: true });
    });

    await require('./course-validity').stampPurchaseExpiry(db, uid, courseId);
    const afterPurchase = await purchaseRef.get();
    if (afterPurchase.exists && afterPurchase.data()?.status === 'completed') {
      return { ok: true, alreadyPurchased: false, paymentId: afterPurchase.data()?.paymentId || paymentRef.id, orderNumber: afterPurchase.data()?.orderNumber || orderNumber, amountPaid: Number(afterPurchase.data()?.amountPaid || amount) };
    }
    throw new HttpsError('internal', 'لم يتم تسجيل الشراء');
  } catch (e) {
    if (e instanceof HttpsError) throw e;
    console.error('purchaseCourse failed', e);
    throw new HttpsError('internal', `تعذر إتمام الشراء: ${String(e?.message || e).slice(0, 180)}`);
  }
});

/** يعيد محاولة مطابقة الطلب المعلّق مع عمليات البوت (تستدعيها صفحة إتمام الطلب كل بضع ثوانٍ). */
exports.checkPaymentStatus = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  const paymentId = String(request.data?.paymentId || '').trim();
  if (!paymentId) throw new HttpsError('invalid-argument', 'رقم الطلب مطلوب');
  const snap = await db.collection('payments').doc(paymentId).get();
  if (!snap.exists || snap.data()?.uid !== uid) throw new HttpsError('not-found', 'الطلب غير موجود');
  const result = await tryConfirmPayment(paymentId);
  return { ok: true, status: result.status };
});

/** Firebase-first purchase check with R2 disaster-recovery fallback. */
exports.checkCourseAccess = onCall({ secrets: R2_SECRETS }, async (request) => {
  const uid = request.auth?.uid;
  const courseId = String(request.data?.courseId || '').trim();
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  if (!courseId) throw new HttpsError('invalid-argument', 'courseId مطلوب');
  try {
    if (await hasEntitlement(uid, courseId)) return { purchased: true, source: 'firebase' };
  } catch (_) {}
  try {
    const response = await fetch(`${R2_PUBLIC_BASE}/entitlements/${entitlementKey(uid, courseId)}.json`);
    if (response.ok) {
      const entitlement = await response.json();
      if (String(entitlement.uid) === uid && String(entitlement.courseId) === courseId) {
        return { purchased: entitlement.status === 'completed', source: 'r2' };
      }
    }
  } catch (_) {}
  return { purchased: false, source: 'none' };
});

/** Returns purchased course IDs; falls back to the R2 entitlement index. */
exports.getMyPurchasedCourseIds = onCall({ secrets: R2_SECRETS }, async (request) => {
  const uid = request.auth?.uid;
  // بعد تسجيل الخروج (أو قبل جاهزية الجلسة) لا نرمي خطأ: نرجّع قائمة فارغة بهدوء
  if (!uid) return { courseIds: [], source: 'anonymous' };
  try {
    const snap = await db.collection('purchases').where('uid', '==', uid).where('status', '==', 'completed').get();
    const ids = snap.docs.filter(d => { const e = d.data()?.expiresAt; return !(typeof e === 'number' && e > 0 && Date.now() > e); }).map(d => String(d.data()?.courseId || '')).filter(Boolean);
    const legacy = await db.collection('users').doc(uid).collection('purchases').get();
    legacy.docs.forEach(d => { if (!['cancelled', 'refunded'].includes(String(d.data()?.status || ''))) ids.push(String(d.data()?.courseId || d.id)); });
    const pays = await db.collection('payments').where('uid', '==', uid).where('status', '==', 'completed').get();
    pays.docs.forEach(d => { if (d.data()?.courseId) ids.push(String(d.data().courseId)); });
    if (ids.length) return { courseIds: [...new Set(ids.filter(Boolean))], source: 'firebase' };
  } catch (_) {}
  try {
    const response = await fetch(`${R2_PUBLIC_BASE}/users/${entitlementKey(uid, 'index')}.json`);
    if (response.ok) { const data = await response.json(); if (Array.isArray(data.courseIds)) return { courseIds: data.courseIds.map(String), source: 'r2' }; }
  } catch (_) {}
  return { courseIds: [], source: 'none' };
});

/**
 * Firestore trigger: whenever a payment document is marked completed,
 * automatically create/update the matching purchase document so the
 * client's hasPurchased() check and getSignedVideoUrl() both see it
 * immediately, without the app having to write purchases itself
 * (writing purchases directly from the client would let a user fake
 * a purchase — this must happen server-side, driven by your real
 * payment webhook writing into `payments`).
 */
exports.onPaymentCompleted = onDocumentWritten("payments/{paymentId}", async (event) => {
  const before = event.data?.before?.data() || {};
  const payment = event.data?.after?.data();
  if (!payment || payment.status !== "completed" || before.status === "completed") return;

  await db.collection("purchases").doc(`${payment.uid}_${payment.courseId}`).set({
    uid: payment.uid,
    courseId: payment.courseId,
    status: "completed",
    amountPaid: Number(payment.amount || 0),
    orderNumber: String(payment.orderNumber || ''),
    paymentMethod: String(payment.paymentMethod || ''),
    source: String(payment.source || ''),
    purchasedAt: admin.firestore.FieldValue.serverTimestamp(),
    paymentId: event.params.paymentId,
  }, { merge: true });

  const courseSnap = await db.collection('courses').doc(payment.courseId).get();
  const courseTitle = courseSnap.data()?.title || 'الكورس';
  await db.collection('users').doc(payment.uid).collection('notifications').doc(`purchase_${event.params.paymentId}`).set({
    title: 'تم تأكيد شراء الكورس',
    body: `تم تفعيل ${courseTitle} في حسابك ويمكنك بدء المشاهدة الآن.`,
    imageUrl: String(courseSnap.data()?.thumbnailUrl || ''),
    type: 'purchase_completed', courseId: payment.courseId, read: false,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  }, { merge: true });
  const tokensSnap = await db.collection('users').doc(payment.uid).collection('fcmTokens').get();
  const tokens = tokensSnap.docs.map(d => d.data()?.token).filter(Boolean);
  if (tokens.length) {
    for (let i = 0; i < tokens.length; i += 500) {
      await admin.messaging().sendEachForMulticast({
        tokens: tokens.slice(i, i + 500),
        notification: { title: 'تم تأكيد شراء الكورس', body: `تم تفعيل ${courseTitle} في حسابك.`, ...(courseSnap.data()?.thumbnailUrl ? { imageUrl: String(courseSnap.data().thumbnailUrl) } : {}) },
        data: { type: 'purchase_completed', courseId: String(payment.courseId) },
      });
    }
  }
});

/** Mirror published course metadata and lesson R2 keys to a public, non-sensitive R2 manifest. */
exports.syncCourseManifest = onDocumentWritten({ document: 'courses/{courseId}', secrets: R2_SECRETS }, async (event) => {
  const after = event.data?.after?.data();
  if (!after || (after.status && after.status !== 'published' && after.isPublished !== true)) return;
  const courseId = event.params.courseId;
  const lessonsSnap = await db.collection('courses').doc(courseId).collection('lessons').orderBy('order').get();
  const lessons = lessonsSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  const manifest = { id: courseId, ...after, lessons };
  await putObject(`courses/${courseId}/manifest.json`, Buffer.from(JSON.stringify(manifest)), 'application/json');
});

/** Mirror entitlements to R2 only as a disaster-recovery fallback for the server. */
exports.syncPurchaseEntitlement = onDocumentWritten({ document: 'purchases/{purchaseId}', secrets: R2_SECRETS }, async (event) => {
  const purchase = event.data?.after?.data();
  if (!purchase?.uid || !purchase?.courseId) return;
  const payload = { uid: String(purchase.uid), courseId: String(purchase.courseId), status: String(purchase.status || ''), updatedAt: new Date().toISOString() };
  await putObject(`entitlements/${entitlementKey(String(purchase.uid), String(purchase.courseId))}.json`, Buffer.from(JSON.stringify(payload)), 'application/json');
});

/** Keep a recovery index of purchased course IDs for the signed-in user. */
exports.syncPurchaseIndex = onDocumentWritten({ document: 'purchases/{purchaseId}', secrets: R2_SECRETS }, async (event) => {
  const purchase = event.data?.after?.data();
  if (!purchase?.uid || !purchase?.courseId) return;
  const snap = await db.collection('purchases').where('uid', '==', String(purchase.uid)).where('status', '==', 'completed').get();
  const courseIds = snap.docs.map(d => String(d.data()?.courseId || '')).filter(Boolean);
  await putObject(`users/${entitlementKey(String(purchase.uid), 'index')}.json`, Buffer.from(JSON.stringify({ uid: String(purchase.uid), courseIds: [...new Set(courseIds)], updatedAt: new Date().toISOString() })), 'application/json');
});

/**
 * Admin-only course review. The admin may approve or reject a pending course.
 * Rejection requires a non-empty reason. Every decision is appended to the
 * course's reviews subcollection for an audit trail.
 */
exports.reviewCourse = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "لازم تسجل الدخول أولاً");

  const profile = await db.collection("users").doc(uid).get();
  const isAdmin = request.auth.token?.admin === true || profile.data()?.role === "admin";
  if (!isAdmin) throw new HttpsError("permission-denied", "ليس لديك صلاحية الأدمن");

  const data = request.data || {};
  const courseId = String(data.courseId || "").trim();
  const decision = String(data.decision || "").trim();
  const rejectionReason = String(data.rejectionReason || "").trim();
  if (!courseId || !["approved", "rejected"].includes(decision)) {
    throw new HttpsError("invalid-argument", "بيانات المراجعة غير صحيحة");
  }
  if (decision === "rejected" && !rejectionReason) {
    throw new HttpsError("invalid-argument", "سبب الرفض مطلوب");
  }

  const courseRef = db.collection("courses").doc(courseId);
  const courseSnap = await courseRef.get();
  if (!courseSnap.exists) throw new HttpsError("not-found", "الكورس غير موجود");
  const course = courseSnap.data() || {};
  if (course.status && course.status !== "pending") {
    throw new HttpsError("failed-precondition", "الكورس ليس قيد المراجعة حاليًا");
  }

  // SHR-28/29: قبل النشر — عدّادات المحتوى + الحد الأدنى للسعر لشريحة السعة
  if (decision === "approved") {
    const pricing = require('./course-pricing')._coursePricing;
    await pricing.assertCoursePriceAtLeastFloor(courseId);
    await pricing.syncCourseContentStats(courseId);
  }

  const reviewerName = request.auth.token?.name || profile.data()?.name || request.auth.token?.email || uid;
  const now = admin.firestore.FieldValue.serverTimestamp();
  const reviewRef = courseRef.collection("reviews").doc();

  const update = decision === "approved"
    ? {
        status: "published",
        isPublished: true,
        rejectionReason: admin.firestore.FieldValue.delete(),
        reviewedAt: now,
        reviewedBy: uid,
      }
    : {
        status: "rejected",
        isPublished: false,
        rejectionReason,
        reviewedAt: now,
        reviewedBy: uid,
      };

  const batch = db.batch();
  batch.update(courseRef, update);
  batch.set(reviewRef, {
    reviewerUid: uid,
    reviewerName,
    decision,
    rejectionReason: decision === "rejected" ? rejectionReason : null,
    reviewedAt: now,
  });
  await batch.commit();

  // Notify the course owner when available.
  const ownerUid = course.ownerUid || course.instructorUid || course.createdBy;
  if (ownerUid) {
    await db.collection("users").doc(String(ownerUid)).collection("notifications").add({
      type: "course_review",
      courseId,
      decision,
      rejectionReason: decision === "rejected" ? rejectionReason : null,
      createdAt: now,
      read: false,
    });
  }

  return { ok: true, status: update.status };
});

/** Create an admin account from the in-app admin panel. */
exports.grantAdmin = onCall(async (request) => {
  if (!(await isAdminRequest(request))) throw new HttpsError('permission-denied', 'ليس لديك صلاحية الأدمن');
  const identifier = String(request.data?.identifier || '').trim();
  const type = String(request.data?.type || 'auto').trim();
  if (!identifier) throw new HttpsError('invalid-argument', 'أدخل UID أو البريد أو رقم الهاتف');
  let target;
  try {
    if (type === 'uid' || (type === 'auto' && !identifier.includes('@') && !/^\+?\d{8,15}$/.test(identifier))) target = await admin.auth().getUser(identifier);
    else if (type === 'phone' || (type === 'auto' && /^\+?\d{8,15}$/.test(identifier))) target = await admin.auth().getUserByPhoneNumber(identifier);
    else target = await admin.auth().getUserByEmail(identifier.toLowerCase());
  } catch (_) { throw new HttpsError('not-found', 'الحساب غير موجود في Firebase Authentication'); }
  await admin.auth().setCustomUserClaims(target.uid, { ...(target.customClaims || {}), admin: true });
  await db.collection('users').doc(target.uid).set({ uid: target.uid, email: target.email || '', phoneNumber: target.phoneNumber || '', isAdmin: true, role: 'admin', adminGrantedAt: admin.firestore.FieldValue.serverTimestamp(), adminGrantedBy: request.auth.uid }, { merge: true });
  await db.collection('adminLogs').add({ action: 'grant_admin', targetUserId: target.uid, identifier, grantedBy: request.auth.uid, timestamp: admin.firestore.FieldValue.serverTimestamp() });
  return { ok: true, uid: target.uid };
});

/** Create a brand-new admin account (Auth user + Firestore profile) from the admin panel. */
exports.createAdminAccount = onCall(async (request) => {
  if (!(await isAdminRequest(request))) throw new HttpsError('permission-denied', 'ليس لديك صلاحية الأدمن');
  const fullName = String(request.data?.fullName || '').trim();
  const email = String(request.data?.email || '').trim().toLowerCase();
  const password = String(request.data?.password || '');
  const permissions = Array.isArray(request.data?.permissions) ? request.data.permissions.map(String).slice(0, 10) : ['support'];
  if (!fullName || !email || !email.includes('@')) throw new HttpsError('invalid-argument', 'أدخل الاسم والبريد الإلكتروني');
  if (password.length < 6) throw new HttpsError('invalid-argument', 'كلمة المرور يجب ألا تقل عن 6 أحرف');
  let record;
  try {
    record = await admin.auth().createUser({ email, password, displayName: fullName });
  } catch (e) {
    if (e?.code === 'auth/email-already-exists') throw new HttpsError('already-exists', 'هذا البريد مستخدم بالفعل في حساب آخر');
    throw new HttpsError('internal', 'تعذر إنشاء حساب الدخول: ' + (e?.message || 'خطأ غير معروف'));
  }
  await admin.auth().setCustomUserClaims(record.uid, { admin: true });
  await db.collection('users').doc(record.uid).set({
    id: record.uid,
    uid: record.uid,
    fullName,
    email,
    role: 'admin',
    isAdmin: true,
    adminPermissions: permissions,
    status: 'active',
    isProfileApproved: true,
    needsProfileCompletion: false,
    createdAt: new Date().toISOString(),
    adminGrantedAt: admin.firestore.FieldValue.serverTimestamp(),
    adminGrantedBy: request.auth.uid,
  }, { merge: true });
  await db.collection('adminLogs').add({
    action: 'create_admin',
    targetUserId: record.uid,
    targetUserName: fullName,
    details: `تم إنشاء حساب أدمن جديد بالصلاحيات: ${permissions.join(', ')}`,
    adminId: request.auth.uid,
    grantedBy: request.auth.uid,
    timestamp: admin.firestore.FieldValue.serverTimestamp(),
  });
  return { ok: true, uid: record.uid };
});

/** Temporarily block a user and disable Firebase Authentication. */
exports.setUserBan = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  const me = await db.collection('users').doc(uid).get();
  if (!(request.auth.token?.admin === true || me.data()?.isAdmin === true || me.data()?.role === 'admin')) throw new HttpsError('permission-denied', 'ليس لديك صلاحية الأدمن');
  const targetUid = String(request.data?.uid || '').trim();
  const days = Math.max(1, Math.min(3650, Number(request.data?.days || 1)));
  try {
    const t = await admin.auth().getUser(targetUid);
    if (targetUid === 'ee87e6bwIbaSb5JoVLl4dcrHAjn2' || ['mohamed76y@gmail.com','mohamjedminijd2006@gmail.com','mohamedmini2006@gamil.com'].includes(String(t.email || '').toLowerCase())) throw new HttpsError('permission-denied', 'حساب المالك محمي من الحظر');
  } catch (e) { if (e instanceof HttpsError) throw e; }
  const reason = String(request.data?.reason || '').trim();
  if (!targetUid || !reason) throw new HttpsError('invalid-argument', 'السبب مطلوب');
  const until = new Date(Date.now() + days * 86400000);
  await admin.auth().updateUser(targetUid, { disabled: true });
  await db.collection('users').doc(targetUid).set({ status: 'blocked', banReason: reason, banDays: days, bannedAt: admin.firestore.FieldValue.serverTimestamp(), bannedUntil: admin.firestore.Timestamp.fromDate(until) }, { merge: true });
  return { ok: true, bannedUntil: until.toISOString() };
});

/** Queue an FCM notification for a specific time. */
exports.scheduleNotification = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  const me = await db.collection('users').doc(uid).get();
  if (!(request.auth.token?.admin === true || me.data()?.isAdmin === true || me.data()?.role === 'admin')) throw new HttpsError('permission-denied', 'ليس لديك صلاحية الأدمن');
  const { title, imageUrl, campaign, description, sendAt, audience } = request.data || {};
  // الرسالة = الوصف (لا يوجد حقل رسالة منفصل ولا اسم حملة)
  const body = String(request.data?.body || description || '').trim();
  const deliveryMode = String(request.data?.deliveryMode || 'both');
  if (!['both', 'in_app', 'push'].includes(deliveryMode)) throw new HttpsError('invalid-argument', 'قناة الإرسال غير صحيحة');
  if (!title || !body) throw new HttpsError('invalid-argument', 'العنوان والوصف مطلوبان');
  if (!String(sendAt || '').trim()) {
    // بدون موعد = إرسال فوري لكل المستخدمين (الجدولة التلقائية لا تعمل على Vercel بدون cron)
    const { pushToAll, inAppToAll } = require('./push');
    const mode = deliveryMode === 'in_app' ? 'in_app' : 'push';
    const rec = db.collection('scheduledNotifications').doc();
    let sent = 0, failed = 0, inApp = 0, lastError = '';
    if (mode === 'push') {
      const r = await pushToAll({ title: String(title), body: String(body), imageUrl: String(imageUrl || ''), data: { type: 'admin_campaign', notificationId: rec.id, campaign: String(campaign || '') } });
      sent = r.sent; failed = r.failed; lastError = r.devices === 0 ? 'لا توجد أجهزة مسجلة لاستقبال إشعارات Push' : r.lastError;
    } else {
      inApp = (await inAppToAll({ title: String(title), body: String(body), imageUrl: String(imageUrl || ''), campaign: String(campaign || ''), description: String(description || ''), docId: rec.id })).users;
    }
    const status = mode === 'push' ? (sent === 0 ? 'failed' : failed > 0 ? 'partial' : 'sent') : 'sent';
    await rec.set({ title: String(title), body: String(body), imageUrl: String(imageUrl || ''), campaign: String(campaign || ''), description: String(description || ''), audience: 'all', deliveryMode: mode, status, sentCount: sent, failedCount: failed, inAppCount: inApp, lastError, createdBy: uid, createdAt: admin.firestore.FieldValue.serverTimestamp(), sentAt: admin.firestore.FieldValue.serverTimestamp(), sendAt: admin.firestore.FieldValue.serverTimestamp() });
    return { id: rec.id, immediate: true, sent, failed, inApp };
  }
  const date = new Date(String(sendAt || ''));
  if (Number.isNaN(date.getTime()) || date.getTime() <= Date.now()) throw new HttpsError('invalid-argument', 'بيانات الإشعار أو الموعد غير صحيحة');
  const ref = await db.collection('scheduledNotifications').add({ title: String(title), body: String(body), imageUrl: String(imageUrl || ''), campaign: String(campaign || ''), description: String(description || ''), audience: String(audience || 'all'), sendAt: admin.firestore.Timestamp.fromDate(date), status: 'pending', deliveryMode, createdBy: uid, createdAt: admin.firestore.FieldValue.serverTimestamp() });
  return { id: ref.id };
});

async function requireNotifAdmin(request) {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  const me = await db.collection('users').doc(uid).get();
  if (!(request.auth.token?.admin === true || me.data()?.isAdmin === true || me.data()?.role === 'admin')) throw new HttpsError('permission-denied', 'ليس لديك صلاحية الأدمن');
  return uid;
}

/** تعديل إشعار (مجدول أو مُرسل): يحدّث السجل ونسخ «داخل التطبيق» عند المستخدمين. إشعار Push الذي وصل للهاتف لا يمكن سحبه. */
exports.updateNotification = onCall(async (request) => {
  await requireNotifAdmin(request);
  const id = String(request.data?.id || '').trim();
  if (!id) throw new HttpsError('invalid-argument', 'معرف الإشعار مطلوب');
  const ref = db.collection('scheduledNotifications').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'الإشعار غير موجود');
  const cur = snap.data() || {};
  const title = String(request.data?.title ?? cur.title ?? '').trim().slice(0, 150);
  const description = String(request.data?.description ?? cur.description ?? '').trim().slice(0, 3000);
  const imageUrl = String(request.data?.imageUrl ?? cur.imageUrl ?? '').trim().slice(0, 1000);
  if (!title || !description) throw new HttpsError('invalid-argument', 'العنوان والوصف مطلوبان');
  const patch = { title, body: description, description, imageUrl, editedAt: admin.firestore.FieldValue.serverTimestamp() };
  if (cur.status === 'pending' && String(request.data?.sendAt || '').trim()) {
    const date = new Date(String(request.data.sendAt));
    if (Number.isNaN(date.getTime()) || date.getTime() <= Date.now()) throw new HttpsError('invalid-argument', 'الموعد غير صحيح');
    patch.sendAt = admin.firestore.Timestamp.fromDate(date);
  }
  await ref.update(patch);
  if (cur.status !== 'pending' && cur.deliveryMode !== 'push') {
    const users = await db.collection('users').select().get();
    for (let s = 0; s < users.docs.length; s += 200) {
      const batch = db.batch();
      for (const u of users.docs.slice(s, s + 200)) {
        const data = { title, body: description, description, imageUrl };
        batch.set(u.ref.collection('notifications').doc(id), data, { merge: true });
        batch.set(db.collection('notifications').doc(`${u.id}_${id}`), data, { merge: true });
      }
      await batch.commit();
    }
  }
  return { ok: true };
});

/** حذف إشعار: يحذف السجل ونسخه داخل التطبيق عند كل المستخدمين (وإن كان مجدولًا لن يُرسل). */
exports.deleteNotification = onCall(async (request) => {
  await requireNotifAdmin(request);
  const id = String(request.data?.id || '').trim();
  if (!id) throw new HttpsError('invalid-argument', 'معرف الإشعار مطلوب');
  const ref = db.collection('scheduledNotifications').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'الإشعار غير موجود');
  const users = await db.collection('users').select().get();
  for (let s = 0; s < users.docs.length; s += 200) {
    const batch = db.batch();
    for (const u of users.docs.slice(s, s + 200)) {
      batch.delete(u.ref.collection('notifications').doc(id));
      batch.delete(db.collection('notifications').doc(`${u.id}_${id}`));
    }
    await batch.commit();
  }
  await ref.delete();
  return { ok: true };
});

/** When a paid session gets a scheduled time, queue reminders for both participants. */
exports.onIstifhamScheduled = onDocumentUpdated('istifhams/{requestId}', async (event) => {
  const before = event.data?.before?.data() || {};
  const after = event.data?.after?.data() || {};
  if (after.status !== 'paid' || !after.meetingTime) return;
  if (String(before.status || '') === 'paid' && String(before.meetingTime || '') === String(after.meetingTime || '')) return;
  const date = new Date(String(after.meetingTime));
  if (Number.isNaN(date.getTime()) || date.getTime() <= Date.now()) return;
  const targetUids = [after.mustafhemId, after.mufhemId].filter(Boolean);
  await db.collection('scheduledNotifications').add({
    title: `موعد المحاضرة: ${String(after.title || 'محاضرة')}`,
    body: `المحاضرة تبدأ في ${date.toLocaleString('ar-EG')}. اضغط على الإشعار للدخول من التطبيق.`,
    imageUrl: String(after.mufhemPhotoUrl || after.imageUrl || ''),
    audience: 'users',
    targetUids,
    action: 'meeting',
    requestId: event.params.requestId,
    sendAt: admin.firestore.Timestamp.fromDate(new Date(date.getTime() - 5 * 60 * 1000)),
    status: 'pending',
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  });
});

/** Runs every minute and delivers due scheduled notifications. */
exports.dispatchScheduledNotifications = require('./shim').scheduler.onSchedule('every 1 minutes', async () => {
  const now = admin.firestore.Timestamp.now();
  const snap = await db.collection('scheduledNotifications').where('status', '==', 'pending').where('sendAt', '<=', now).limit(20).get();
  for (const doc of snap.docs) {
    const n = doc.data();
    await doc.ref.update({ status: 'processing', processingAt: admin.firestore.FieldValue.serverTimestamp() });
    const allUsers = await db.collection('users').get();
    const targetIds = Array.isArray(n.targetUids) && n.targetUids.length ? new Set(n.targetUids.map(String)) : null;
    const users = allUsers.docs.filter(u => !targetIds || targetIds.has(u.id));
    const tokens = [];
    for (const u of users) {
      const ts = await u.ref.collection('fcmTokens').get();
      for (const t of ts.docs) { const token = t.data().token; if (token) tokens.push(token); }
    }
    let sent = 0;
    let failed = 0;
    let lastError = '';
    const mode = String(n.deliveryMode || 'both');
    if (mode !== 'in_app') {
      for (let i = 0; i < tokens.length; i += 500) {
        const chunk = tokens.slice(i, i + 500);
        try {
          const response = await admin.messaging().sendEachForMulticast({ tokens: chunk, notification: { title: n.title, body: n.body, ...(n.imageUrl ? { imageUrl: n.imageUrl } : {}) }, data: { type: n.action || 'admin_campaign', notificationId: doc.id, campaign: String(n.campaign || ''), description: String(n.description || ''), ...(n.requestId ? { requestId: String(n.requestId) } : {}) } });
          sent += response.successCount;
          failed += response.failureCount;
          const firstFailure = response.responses.find(r => !r.success);
          if (firstFailure?.error) lastError = String(firstFailure.error.message || firstFailure.error.code || 'FCM send failed');
        } catch (e) { failed += chunk.length; lastError = String(e?.message || e).slice(0, 500); }
      }
    }
    let inAppCount = 0;
    if (mode !== 'push') {
      for (let start = 0; start < users.length; start += 200) {
        const batch = db.batch();
        for (const u of users.slice(start, start + 200)) {
          const payload = { title: n.title, body: n.body, imageUrl: n.imageUrl || '', campaign: n.campaign || '', description: n.description || '', type: n.action || 'admin_campaign', deliveryMode: mode, userId: u.id, requestId: n.requestId || null, createdAt: admin.firestore.FieldValue.serverTimestamp(), read: false };
          batch.set(u.ref.collection('notifications').doc(doc.id), payload, { merge: true });
          batch.set(db.collection('notifications').doc(`${u.id}_${doc.id}`), payload, { merge: true });
        }
        await batch.commit();
      }
      inAppCount = users.length;
    }
    if (mode !== 'in_app' && tokens.length === 0) { failed = users.length; lastError = 'لا توجد أجهزة مسجلة لاستقبال إشعارات Push'; }
    const finalStatus = failed > 0 && inAppCount === 0 && sent === 0 ? 'failed' : failed > 0 ? 'partial' : 'sent';
    await doc.ref.update({ status: finalStatus, sentCount: sent, inAppCount, failedCount: failed, lastError: lastError || '', attemptedAt: admin.firestore.FieldValue.serverTimestamp(), sentAt: admin.firestore.FieldValue.serverTimestamp() });
  }
});

/** Automatically restore users whose temporary ban has expired. */
exports.expireUserBans = require('./shim').scheduler.onSchedule('every 15 minutes', async () => {
  const now = admin.firestore.Timestamp.now();
  const snap = await db.collection('users').where('status', '==', 'blocked').where('bannedUntil', '<=', now).limit(100).get();
  for (const d of snap.docs) {
    try {
      await admin.auth().updateUser(d.id, { disabled: false });
      await d.ref.set({ status: 'active', banReason: admin.firestore.FieldValue.delete(), banDays: admin.firestore.FieldValue.delete(), bannedAt: admin.firestore.FieldValue.delete(), bannedUntil: admin.firestore.FieldValue.delete() }, { merge: true });
    } catch (e) { console.error('expire ban', d.id, e); }
  }
});

/** إصدار Agora RTC Token قصير الصلاحية. App Certificate يبقى على السيرفر فقط. */
exports.getAgoraMeetingToken = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  const profile = (await db.collection('users').doc(uid).get()).data() || {};
  if (profile.status === 'blocked') throw new HttpsError('permission-denied', 'الحساب محظور');
  const requestId = String(request.data?.requestId || '').trim();
  if (!requestId) throw new HttpsError('invalid-argument', 'معرّف المحاضرة مطلوب');
  const meetingSnap = await db.collection('istifhams').doc(requestId).get();
  if (!meetingSnap.exists) throw new HttpsError('not-found', 'المحاضرة غير موجودة');
  const meeting = meetingSnap.data() || {};
  const isAdmin = profile.isAdmin === true || profile.role === 'admin';
  const participant = uid === meeting.mustafhemId || uid === meeting.mufhemId || isAdmin;
  if (!participant) throw new HttpsError('permission-denied', 'لست من أطراف هذه المحاضرة');
  if (meeting.status !== 'paid' && !isAdmin) throw new HttpsError('failed-precondition', 'المحاضرة لم يتم تفعيلها بالدفع');
  const startMs = meeting.meetingTime?.toDate ? meeting.meetingTime.toDate().getTime() : new Date(meeting.meetingTime || '').getTime();
  if (Number.isFinite(startMs) && Date.now() < startMs - 5 * 60 * 1000 && !isAdmin) throw new HttpsError('failed-precondition', 'لم يحن موعد المحاضرة بعد');
  if (Number.isFinite(startMs) && Date.now() > startMs + 6 * 60 * 60 * 1000 && !isAdmin) throw new HttpsError('failed-precondition', 'انتهت مدة الدخول للمحاضرة');

  const appId = String(process.env.AGORA_APP_ID || '').trim();
  const certificate = String(process.env.AGORA_APP_CERTIFICATE || '').trim();
  if (!appId || !certificate) throw new HttpsError('failed-precondition', 'إعدادات الاجتماع غير مكتملة على الخادم', { cause: 'ناقص في Vercel: ' + [!appId && 'AGORA_APP_ID', !certificate && 'AGORA_APP_CERTIFICATE'].filter(Boolean).join(', ') + '.', fix: 'أضف المتغيرات من Agora Console ← Project Management ثم Redeploy.' });

  // التسجيل الإجباري لكل محاضرة: عندما يطلب الطرفان (الطالب والمُفهم) توكن الدخول يبدأ بوت التسجيل
  // تلقائيًا من السيرفر، بدون الاعتماد على التطبيق. لا يسجَّل انتظار طرف واحد وحده توفيرًا للتكلفة.
  if (!isAdmin) {
    try {
      const side = uid === meeting.mustafhemId ? 'mustafhem' : (uid === meeting.mufhemId ? 'mufhem' : null);
      if (side) {
        await meetingSnap.ref.update({ [`meetingJoins.${side}`]: Date.now() }).catch(() => {});
        const joined = { ...(meeting.meetingJoins || {}), [side]: Date.now() };
        if (joined.mustafhem && joined.mufhem && !(meeting.recordingOpen || meeting.recordingStopped || meeting.recordingJob)) {
          await require('./session-recordings')._ensureIstifhamRecording(requestId);
        }
      }
    } catch (e) { console.error('auto-start istifham recording failed', requestId, e); }
  }

  const { RtcTokenBuilder, RtcRole } = require('agora-access-token');
  const channel = `Fahimni_${requestId}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  let numericUid = 0;
  for (const ch of `${uid}:${requestId}`) numericUid = (Math.imul(numericUid, 31) + ch.charCodeAt(0)) >>> 0;
  numericUid = (numericUid % 2147483646) + 1;
  const expire = Math.floor(Date.now() / 1000) + 60 * 60;
  const token = RtcTokenBuilder.buildTokenWithUid(appId, certificate, channel, numericUid, RtcRole.PUBLISHER, expire);
  return { appId, channel, uid: numericUid, token, expiresAt: expire };
});

/** Mint a short-lived JaaS JWT for an authenticated app user. */
exports.getJaasMeetingToken = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  const profile = await db.collection('users').doc(uid).get();
  const p = profile.data() || {};
  if (p.status === 'blocked') throw new HttpsError('permission-denied', 'الحساب محظور');
  const requestId = String(request.data?.requestId || '').trim();
  if (requestId) {
    const meetingDoc = await db.collection('istifhams').doc(requestId).get();
    if (!meetingDoc.exists) throw new HttpsError('not-found', 'المحاضرة غير موجودة');
    const m = meetingDoc.data() || {};
    const participant = uid === m.mustafhemId || uid === m.mufhemId || p.isAdmin === true || p.role === 'admin';
    if (!participant) throw new HttpsError('permission-denied', 'لست من أطراف هذه المحاضرة');
    if (m.status !== 'paid' && p.isAdmin !== true && p.role !== 'admin') throw new HttpsError('failed-precondition', 'المحاضرة لم يتم تفعيلها بالدفع');
    const start = new Date(String(m.meetingTime || '')).getTime();
    if (Number.isFinite(start) && Date.now() < start - 5 * 60 * 1000 && p.isAdmin !== true && p.role !== 'admin') throw new HttpsError('failed-precondition', 'لم يحن موعد المحاضرة بعد');
  }
  const appId = process.env.JAAS_APP_ID || 'vpaas-magic-cookie-4ddd1f4050174a1b89a6ce9a82ade034';
  const keyId = process.env.JAAS_KEY_ID || '09cb60';
  const privateKey = process.env.JAAS_PRIVATE_KEY;
  if (!appId || !keyId || !privateKey) throw new HttpsError('failed-precondition', 'إعدادات الاجتماع غير مكتملة على الخادم', { cause: 'ناقص في Vercel: ' + [!appId && 'JAAS_APP_ID', !keyId && 'JAAS_KEY_ID', !privateKey && 'JAAS_PRIVATE_KEY'].filter(Boolean).join(', ') + '.', fix: 'أضف المتغيرات الناقصة من JaaS Console ← API Keys (المفتاح الخاص .pk كاملًا) ثم Redeploy.' });
  const suppliedRoom = String(request.data?.room || '').trim();
  const room = suppliedRoom || (requestId ? `Fahimni_${requestId}` : '');
  if (!room || room.includes('/')) throw new HttpsError('invalid-argument', 'اسم الغرفة غير صحيح');
  const now = Math.floor(Date.now() / 1000);
  const moderator = p.isAdmin === true || p.role === 'admin' || p.mode === 'mofahhem';
  const token = jwt.sign({
    aud: 'jitsi',
    iss: 'chat',
    sub: appId,
    room,
    nbf: now - 5,
    exp: now + 2 * 60 * 60,
    context: { user: { id: uid, name: String(p.name || request.auth.token.name || request.auth.token.email || uid), email: String(p.email || request.auth.token.email || ''), avatar: String(p.photoUrl || ''), moderator: String(moderator) }, features: { recording: moderator, livestreaming: false, transcription: false } }
  }, privateKey.replace(/\\n/g, '\n'), { algorithm: 'RS256', keyid: keyId, header: { typ: 'JWT' } });
  return { token, appId, room: `${appId}/${room}` };
});

/** JaaS webhook: forward the recording URL to the Cloudflare Worker.
 * The Worker downloads the recording and stores it in R2, so this function
 * no longer needs R2 S3 credentials / Firebase Secret Manager.
 */
const R2_WORKER_URL = 'https://fahmny-r2.mohamedragabewiess.workers.dev';
exports.jaasRecordingWebhook = require('./shim').https.onRequest(async (req, res) => {
  try {
    const response = await fetch(`${R2_WORKER_URL}/__jaas/recording`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body || {}),
    });
    const body = await response.text();
    res.status(response.status).send(body);
  } catch (e) {
    console.error(e);
    res.status(500).send('webhook proxy error');
  }
});


/** Record privacy-conscious product analytics server-side. */
exports.logAnalyticsEvent = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  const event = String(request.data?.event || '').trim().slice(0, 80);
  if (!event) throw new HttpsError('invalid-argument', 'اسم الحدث مطلوب');
  await db.collection('analyticsEvents').add({
    uid, event, data: request.data?.data || {},
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  });
  return { ok: true };
});

/** Record important user activity server-side for the admin Activity Log. */
exports.logUserActivity = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  const type = String(request.data?.type || '').trim();
  if (!type) throw new HttpsError('invalid-argument', 'نوع العملية مطلوب');
  await db.collection('activityLogs').add({
    uid, type,
    courseId: request.data?.courseId ? String(request.data.courseId) : null,
    metadata: request.data?.metadata || {},
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  });
  return { ok: true };
});

/** Send an immediate campaign to selected users and persist it in their inbox. */
exports.sendNotificationCampaign = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  const me = await db.collection('users').doc(uid).get();
  const adminUser = request.auth.token?.admin === true || me.data()?.isAdmin === true || me.data()?.role === 'admin';
  if (!adminUser) throw new HttpsError('permission-denied', 'ليس لديك صلاحية الأدمن');
  const title = String(request.data?.title || '').trim();
  const body = String(request.data?.body || '').trim();
  const imageUrl = String(request.data?.imageUrl || '').trim();
  const targetUids = Array.isArray(request.data?.userIds) ? request.data.userIds.map(String).filter(Boolean) : [];
  if (!title || !body || !targetUids.length) throw new HttpsError('invalid-argument', 'العنوان والنص والمستلمون مطلوبون');
  let sent = 0;
  for (const target of targetUids) {
    await db.collection('users').doc(target).collection('notifications').add({ title, body, imageUrl, type: 'campaign', read: false, createdAt: admin.firestore.FieldValue.serverTimestamp() });
    const tokenSnap = await db.collection('users').doc(target).collection('fcmTokens').get();
    const tokens = tokenSnap.docs.map(d => d.data()?.token).filter(Boolean);
    for (let i = 0; i < tokens.length; i += 500) {
      const result = await admin.messaging().sendEachForMulticast({
        tokens: tokens.slice(i, i + 500),
        notification: { title, body, ...(imageUrl ? { imageUrl } : {}) },
        data: { type: 'campaign' },
      });
      sent += result.successCount;
    }
  }
  await db.collection('notificationCampaigns').add({ title, body, imageUrl, targetUids, sent, createdBy: uid, createdAt: admin.firestore.FieldValue.serverTimestamp() });
  return { ok: true, sent };
});

/** Create a referral code for a user. */
exports.ensureReferralCode = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  const ref = db.collection('users').doc(uid);
  const snap = await ref.get();
  const existing = snap.data()?.referralCode;
  if (existing) return { code: String(existing) };
  const code = `FAH-${uid.slice(0, 6).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  await ref.set({ referralCode: code }, { merge: true });
  return { code };
});

/** Admin-only: write R2 manifests for every published course (run once for courses published before syncCourseManifest existed). */
exports.backfillCourseManifests = onCall({ secrets: R2_SECRETS, timeoutSeconds: 540 }, async (request) => {
  if (!(await isAdminRequest(request))) throw new HttpsError('permission-denied', 'ليس لديك صلاحية الأدمن');
  const snap = await db.collection('courses').get();
  let count = 0;
  for (const c of snap.docs) {
    const data = c.data();
    if (data.status && data.status !== 'published' && data.isPublished !== true) continue;
    const lessonsSnap = await c.ref.collection('lessons').orderBy('order').get();
    const lessons = lessonsSnap.docs.map(d => ({ id: d.id, ...d.data() }));
    await putObject(`courses/${c.id}/manifest.json`, Buffer.from(JSON.stringify({ id: c.id, ...data, lessons })), 'application/json');
    count++;
  }
  return { ok: true, count };
});


// ⚠️ تنبيه ترتيب: السطور اللي تحت بتسجّل دوال Cloud Functions من موديولات منفصلة،
// وكل Object.assign بيكتب فوق أي دالة بنفس الاسم اتسجلت قبله — يعني **الترتيب هو اللي بيحدد السلوك**.
// الأسماء دي موجودة في أكتر من موديول دلوقتي، والنسخة اللي بتفوز هي الأخيرة في الترتيب (زي ما هي متسجلة فعلًا):
//   _cleanupExpiredRecordings      session → session-recordings   (تفوز: session-recordings)
//   _ensureIstifhamRecording       session → session-recordings   (تفوز: session-recordings)
//   adminCompleteRefund            refunds → refund-core   (تفوز: refund-core)
//   adminDecideRefund              refunds → refund-core   (تفوز: refund-core)
//   adminResolveSessionComplaint   session → session-complaints   (تفوز: session-complaints)
//   adminRetrySessionRecording     session → session-recordings   (تفوز: session-recordings)
//   completeIstifham               istifham → session-money   (تفوز: session-money)
//   endIstifhamRecording           session → session-recordings   (تفوز: session-recordings)
//   fileSessionComplaint           session → session-complaints   (تفوز: session-complaints)
//   getSessionRecordingUrl         session → session-recordings   (تفوز: session-recordings)
//   requestCourseRefund            refunds → refund-policy   (تفوز: refund-policy)
//   setSessionRetention            session → session-recordings   (تفوز: session-recordings)
//   startIstifhamRecording         session → session-recordings   (تفوز: session-recordings)
// لو اتغيّر ترتيب السطور دي (أو اتضاف موديول جديد بيعيد تعريف أي اسم فوق)، النسخة القديمة هتشتغل
// في صمت من غير أي خطأ بناء أو خطأ وقت تشغيل. راجع الجدول ده قبل أي إعادة ترتيب.
// المجموعات
Object.assign(exports, require('./groups'));
Object.assign(exports, require('./payments-admin'));
Object.assign(exports, require('./recordings'));
Object.assign(exports, require('./system-check'));
Object.assign(exports, require('./app-updates'));
Object.assign(exports, require('./security'));
Object.assign(exports, require('./istifham'));
Object.assign(exports, require('./session'));
Object.assign(exports, require('./refunds'));
// SHR-01…12 · SHR-31 · SHR-32 — الجلسات والشكاوى والاسترداد (ملفات موديول منفصلة، بتتقدّم على أي دالة بنفس الاسم)
Object.assign(exports, require('./session-shared'));
Object.assign(exports, require('./session-recordings'));
Object.assign(exports, require('./session-complaints'));
Object.assign(exports, require('./session-money'));
Object.assign(exports, require('./refund-core'));
Object.assign(exports, require('./refund-policy'));
Object.assign(exports, require('./public-istifhams'));
Object.assign(exports, require('./progress'));
Object.assign(exports, require('./course-quizzes'));
Object.assign(exports, require('./course-files'));
Object.assign(exports, require('./course-captions'));
Object.assign(exports, require('./receipts'));
Object.assign(exports, require('./group-plans'));
Object.assign(exports, require('./group-storage'));
Object.assign(exports, require('./drafts'));
Object.assign(exports, require('./watch-time'));
Object.assign(exports, require('./video-access'));
Object.assign(exports, require('./course-pricing'));
Object.assign(exports, require('./diagnose'));
Object.assign(exports, require('./device-recording'));
// رموز التحقق (OTP) عبر واتساب
Object.assign(exports, require('./whatsapp-otp'));

// فريق الإدارة: أدمن بصلاحيات محدودة
Object.assign(exports, require('./staff-admin'));
Object.assign(exports, require('./whatsapp-complaints'));
Object.assign(exports, require('./public-profiles'));
Object.assign(exports, require('./identity'));
Object.assign(exports, require('./account-deletion'));
Object.assign(exports, require('./terms-acceptance'));
Object.assign(exports, require('./admin-claims'));
Object.assign(exports, require('./support-messages'));
Object.assign(exports, require('./app-releases'));
Object.assign(exports, require('./email-settings'));
// طبقة الدفع الموحدة (Paymob): تسجيل دوال الدفع للعملاء عبر /api/fn
(() => { const p = require('./payments-api'); p.attach(exports); })();
