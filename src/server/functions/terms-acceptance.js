/**
 * SHR-13 — سجل قبول الشروط (acceptance_log) وإصدارات الشروط (terms_versions).
 *
 * - كل حساب بيسجل قبوله للشروط مرة واحدة على الأقل، مع رقم الإصدار ووقت القبول والمنصة.
 * - السجل يكتبه السيرفر فقط (مفيش كتابة من العميل).
 * - نسخة الشروط الحالية معتمدة من: Fahemt-Legal-Final-Text-v9 (27 ديسمبر 2026).
 */
const { onCall, HttpsError } = require('./shim').https;
const admin = require('firebase-admin');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;

const TERMS_VERSION = 'v9-2026-12-27';
const TERMS_SOURCE = 'Fahemt-Legal-Final-Text-v9';
const PLATFORMS = new Set(['web', 'android', 'windows', 'ios']);

/** تسجيل قبول الشروط للحساب الحالي. data: { version?, platform? } */
exports.logTermsAcceptance = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  const version = String(request.data?.version || TERMS_VERSION).trim().slice(0, 40);
  const platformRaw = String(request.data?.platform || 'web').toLowerCase();
  const platform = PLATFORMS.has(platformRaw) ? platformRaw : 'web';

  // نسخة الشروط: تتسجل مرة واحدة لكل إصدار
  const verRef = db.collection('terms_versions').doc(version);
  const verSnap = await verRef.get();
  if (!verSnap.exists) {
    await verRef.set({
      version, source: TERMS_SOURCE, publishedAt: new Date().toISOString(),
      createdAt: FV.serverTimestamp(), createdBy: uid,
    }, { merge: true });
  }

  await db.collection('acceptance_log').add({
    uid, version, platform,
    email: String(request.auth?.token?.email || ''),
    acceptedAt: new Date().toISOString(),
    createdAt: FV.serverTimestamp(),
  });
  return { ok: true, version };
});

/** آخر قبول للحساب الحالي (للواجهة: هل لازم يعيد القبول بعد تحديث الشروط؟) */
exports.getMyTermsAcceptance = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  const snap = await db.collection('acceptance_log')
    .where('uid', '==', uid).orderBy('createdAt', 'desc').limit(1).get();
  const last = snap.empty ? null : (snap.docs[0].data() || {});
  return {
    ok: true,
    currentVersion: TERMS_VERSION,
    acceptedVersion: last?.version || '',
    needsAcceptance: (last?.version || '') !== TERMS_VERSION,
    acceptedAt: last?.acceptedAt || '',
  };
});

exports.TERMS_VERSION = TERMS_VERSION;
