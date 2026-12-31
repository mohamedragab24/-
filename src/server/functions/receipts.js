/**
 * إيصالات الدفع: المستخدم يرفع صورة/PDF لإيصال التحويل على طلبه (شراء كورس أو شحن محفظة)،
 * وتتخزن على R2 (خاصة) ويشوفها الأدمن عند مراجعة الدفع. الإيصال معلومة مساندة فقط ومش بيأكد الدفع بنفسه.
 * اشتراكات/فواتير المجموعات بتتسدد من رصيد المحفظة، فإيصالها هو إيصال شحن الرصيد نفسه.
 * المستند: payments/{id}.receipts = [{ key, name, contentType, size, uploadedAtMs }] (آخر 3)
 */
const { onCall, HttpsError } = require('./shim').https;
const { optionalId } = require('./validate-id');
const admin = require('firebase-admin');
const crypto = require('crypto');
const { presignedUrl } = require('./r2');

const db = admin.firestore();
const R2_SECRETS = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET'];
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_RECEIPTS = 3;

const reqUid = (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  return uid;
};
const isAdminReq = async (request) => {
  const uid = request.auth?.uid;
  if (!uid) return false;
  const p = (await db.collection('users').doc(uid).get()).data() || {};
  return request.auth.token?.admin === true || p.isAdmin === true || p.role === 'admin';
};
const ownPayment = async (uid, paymentId) => {
  if (!paymentId) throw new HttpsError('invalid-argument', 'الطلب غير محدد');
  const ref = db.collection('payments').doc(paymentId);
  const snap = await ref.get();
  const p = snap.data();
  if (!p || p.uid !== uid) throw new HttpsError('permission-denied', 'الطلب غير موجود أو لا يخص حسابك');
  return { ref, p };
};

/** رابط رفع مؤقت (PUT) مباشر إلى R2. data: { paymentId, fileName, contentType, size } */
exports.createPaymentReceiptUploadUrl = onCall({ secrets: R2_SECRETS }, async (request) => {
  const uid = reqUid(request);
  const paymentId = optionalId(request.data?.paymentId, 'paymentId');
  await ownPayment(uid, paymentId);
  const contentType = String(request.data?.contentType || '').toLowerCase();
  const size = Number(request.data?.size || 0);
  if (!(contentType.startsWith('image/') || contentType === 'application/pdf')) throw new HttpsError('invalid-argument', 'الإيصال لازم يكون صورة أو PDF');
  if (!(size > 0) || size > MAX_BYTES) throw new HttpsError('invalid-argument', 'الحد الأقصى لحجم الإيصال 8 ميجا');
  const safe = String(request.data?.fileName || 'receipt').replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80) || 'receipt';
  const key = `payment-receipts/${uid}/${paymentId}/${Date.now()}_${crypto.randomBytes(3).toString('hex')}_${safe}`;
  const signed = presignedUrl({ method: 'PUT', key, expiresSeconds: 900, contentType });
  return { ...signed, key, contentType };
});

/** بعد اكتمال الرفع: يسجّل الإيصال على الطلب. data: { paymentId, key, fileName, contentType, size } */
exports.attachPaymentReceipt = onCall(async (request) => {
  const uid = reqUid(request);
  const paymentId = optionalId(request.data?.paymentId, 'paymentId');
  const { ref } = await ownPayment(uid, paymentId);
  const key = String(request.data?.key || '');
  if (!key.startsWith(`payment-receipts/${uid}/${paymentId}/`) || key.includes('..')) throw new HttpsError('invalid-argument', 'ملف الإيصال غير صحيح');
  const item = {
    key, name: String(request.data?.fileName || '').slice(0, 120), contentType: String(request.data?.contentType || '').slice(0, 60),
    size: Math.max(0, Math.floor(Number(request.data?.size || 0))), uploadedAtMs: Date.now(),
  };
  const out = await db.runTransaction(async (tx) => {
    const cur = ((await tx.get(ref)).data() || {}).receipts;
    const list = [...(Array.isArray(cur) ? cur : []).filter((r) => r.key !== key), item].slice(-MAX_RECEIPTS);
    tx.update(ref, { receipts: list, receiptCount: list.length, lastReceiptAtMs: item.uploadedAtMs });
    return list;
  });
  return { ok: true, receipts: out.map(({ key: k, ...r }) => r) };
});

/** رابط عرض مؤقت (10 دقايق) لإيصال. صاحب الطلب أو الأدمن. data: { paymentId, index? } */
exports.getPaymentReceiptUrl = onCall({ secrets: R2_SECRETS }, async (request) => {
  const uid = reqUid(request);
  const paymentId = optionalId(request.data?.paymentId, 'paymentId');
  const p = (await db.collection('payments').doc(paymentId).get()).data();
  if (!p) throw new HttpsError('not-found', 'الطلب غير موجود');
  if (p.uid !== uid && !(await isAdminReq(request))) throw new HttpsError('permission-denied', 'غير مسموح');
  const list = Array.isArray(p.receipts) ? p.receipts : [];
  const idx = Math.min(Math.max(Math.floor(Number(request.data?.index ?? list.length - 1)), 0), Math.max(list.length - 1, 0));
  const r = list[idx];
  if (!r) throw new HttpsError('not-found', 'لا يوجد إيصال لهذا الطلب');
  const signed = presignedUrl({ method: 'GET', key: r.key, expiresSeconds: 600 });
  return { ok: true, url: signed.url, name: r.name || '', contentType: r.contentType || '', count: list.length };
});

/** الأدمن: آخر الطلبات اللي عليها إيصالات (للمراجعة). data: { status?, q? } */
exports.adminListPaymentReceipts = onCall(async (request) => {
  if (!(await isAdminReq(request))) throw new HttpsError('permission-denied', 'للأدمن فقط');
  const status = String(request.data?.status || '').trim();
  const q = String(request.data?.q || '').trim().toLowerCase();
  const snap = await db.collection('payments').where('receiptCount', '>', 0).orderBy('receiptCount').limit(300).get();
  let items = snap.docs.map((d) => {
    const p = d.data();
    return {
      id: d.id, orderNumber: p.orderNumber || '', type: p.type || 'course', courseName: p.courseName || '', amount: p.amount, status: p.status || '',
      userName: p.userName || '', email: p.email || '', publicId: p.publicId || '', paymentPhone: p.paymentPhone || '', paymentMethodName: p.paymentMethodName || '',
      providerTxId: p.providerTxId || '', receiptCount: p.receiptCount || 0, lastReceiptAtMs: p.lastReceiptAtMs || 0,
      createdAtMs: p.createdAt?.toMillis ? p.createdAt.toMillis() : 0,
    };
  });
  if (status) items = items.filter((i) => i.status === status);
  if (q) items = items.filter((i) => [i.orderNumber, i.userName, i.email, i.publicId, i.paymentPhone, i.providerTxId, i.courseName].some((v) => String(v || '').toLowerCase().includes(q)));
  items.sort((a, b) => b.lastReceiptAtMs - a.lastReceiptAtMs);
  return { ok: true, items: items.slice(0, 150) };
});
