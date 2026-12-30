'use strict';
/**
 * شاشة الأدمن لطلبات شحن المحفظة (تطبيقات أندرويد/ويندوز بتنادي الاسمين دول).
 * - adminListWalletTopUps: قايمة طلبات الشحن (المعلّقة افتراضيًا) — أدمن فقط.
 * - adminDecideWalletTopUp: موافقة/رفض. **مفيش زيادة رصيد يدوية**: الموافقة بتعيد التحقق من
 *   المزوّد عبر tryConfirmPayment (نفس مسار الشحن التلقائي)، والرفض بيعلّم العملية rejected
 *   من غير أي سطر في الدفتر.
 */
const { onCall, HttpsError } = require('./shim').https;
const admin = require('firebase-admin');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

async function requireAdmin(request) {
  const uid = request?.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول');
  const me = (await db.collection('users').doc(uid).get()).data() || {};
  if (!(me.isAdmin === true || me.role === 'admin' || request.auth.token?.admin === true)) {
    throw new HttpsError('permission-denied', 'للأدمن فقط');
  }
  return uid;
}

const isTopup = (p) => String(p?.kind || p?.service || '') === 'wallet_topup';

/** adminListWalletTopUps({ status?, limit? }) → { ok, count, requests:[…] } */
exports.adminListWalletTopUps = onCall(async (request) => {
  await requireAdmin(request);
  const status = String(request.data?.status || 'pending_verification').trim();
  const limit = Math.min(200, Math.max(1, Number(request.data?.limit || 100)));

  let snap;
  if (status === 'all') {
    snap = await db.collection('payments').orderBy('createdAt', 'desc').limit(500).get();
  } else {
    snap = await db.collection('payments').where('status', '==', status).limit(500).get();
  }
  const requests = snap.docs
    .map((d) => ({ id: d.id, ...(d.data() || {}) }))
    .filter(isTopup)
    .sort((a, b) => Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0))
    .slice(0, limit)
    .map((p) => ({
      id: p.id,
      paymentId: p.id,
      uid: String(p.uid || ''),
      userName: String(p.userName || p.name || ''),
      amount: round2(p.amount),
      currency: String(p.currency || 'EGP'),
      status: String(p.status || ''),
      method: String(p.method || p.methodLabel || ''),
      orderNumber: String(p.orderNumber || ''),
      createdAtMs: Number(p.createdAtMs || 0),
      createdAt: p.createdAt || null,
      meta: p.meta || {},
    }));
  // سطح المكتب بينادي {items} — بنرجّع الاتنين للتوافق
  return { ok: true, count: requests.length, items: requests, requests };
});

/** adminDecideWalletTopUp({ paymentId, action:'approve'|'reject', note? }) → { ok, status } */
exports.adminDecideWalletTopUp = onCall(async (request) => {
  const adminUid = await requireAdmin(request);
  const paymentId = String(request.data?.paymentId || request.data?.id || '').trim();
  const action = String(request.data?.decision || request.data?.action || '').trim().toLowerCase();
  const alreadyDone = (st) => ({ ok: true, alreadyDone: true, status: st });
  const note = String(request.data?.note || '').trim().slice(0, 300);
  if (!paymentId) throw new HttpsError('invalid-argument', 'رقم العملية مطلوب');
  if (!['approve', 'reject'].includes(action)) throw new HttpsError('invalid-argument', 'الإجراء لازم يكون approve أو reject');

  const ref = db.collection('payments').doc(paymentId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'العملية مش موجودة');
  const p = snap.data() || {};
  if (!isTopup(p)) throw new HttpsError('failed-precondition', 'العملية دي مش شحن محفظة');
  if (['completed', 'rejected', 'refunded'].includes(String(p.status || ''))) {
    // سطح المكتب بيتوقع {alreadyDone} بدل خطأ لما العملية تكون اتعالجت
    return alreadyDone(String(p.status || ''));
  }

  if (action === 'reject') {
    await ref.set({ status: 'rejected', rejectedAtMs: Date.now(), rejectedBy: adminUid, rejectionNote: note, updatedAt: FV.serverTimestamp() }, { merge: true });
    await db.collection('adminLogs').add({ action: 'wallet_topup_reject', paymentId, targetUserId: String(p.uid || ''), amount: round2(p.amount), note, adminUid, timestamp: FV.serverTimestamp() });
    return { ok: true, alreadyDone: false, status: 'rejected' };
  }

  // موافقة = إعادة تحقق من المزوّد. مفيش أي كتابة رصيد يدوية.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { tryConfirmPayment } = require('./payment-verify');
  const res = await tryConfirmPayment(paymentId);
  const after = (await ref.get()).data() || {};
  await db.collection('adminLogs').add({
    action: 'wallet_topup_approve_attempt', paymentId, targetUserId: String(p.uid || ''),
    amount: round2(p.amount), providerResult: String(res?.status || ''), note,
    adminUid, timestamp: FV.serverTimestamp(),
  });
  if (String(after.status || '') === 'completed') return { ok: true, alreadyDone: false, status: 'completed' };
  throw new HttpsError('failed-precondition',
    `المزوّد لسه ما أكّدش العملية (${String(res?.status || 'unknown')}). الرصيد ما اتزودش — جرّب تاني بعد ما الدفع يتأكد.`,
    { providerStatus: String(res?.status || '') });
});

/**
 * createWalletTopUpReceiptUrl({ fileName, contentType, size }) → { url, key, publicUrl }
 * رابط رفع موقّع قصير العمر لإيصال التحويل اليدوي (R2). الملف بيمر على الـWorker للعرض العام.
 */
exports.createWalletTopUpReceiptUrl = onCall(async (request) => {
  const uid = request?.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول');
  const fileName = String(request.data?.fileName || 'receipt').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80);
  const contentType = String(request.data?.contentType || 'image/jpeg').slice(0, 80);
  const size = Number(request.data?.size || 0);
  if (size > 10 * 1024 * 1024) throw new HttpsError('invalid-argument', 'أقصى حجم للإيصال 10 ميجا');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { presignedUrl } = require('./r2');
  const key = `wallet-receipts/${uid}/${Date.now()}-${fileName}`;
  const signed = presignedUrl({ method: 'PUT', key, expiresSeconds: 900 });
  const url = typeof signed === 'string' ? signed : String(signed?.url || '');
  const base = process.env.R2_PUBLIC_BASE_URL || 'https://fahmny-r2.mohamedragabewiess.workers.dev';
  return { ok: true, url, key, publicUrl: `${base}/${key}`, contentType, expiresAtMs: signed?.expiresAtMs || Date.now() + 900000 };
});
