/**
 * WEB-16 — إعدادات البريد مشفّرة على السيرفر (settings/email).
 *
 * نفس تشفير settings/payments بالحرف: AES-256-GCM بمفتاح مشتق من FIREBASE_SERVICE_ACCOUNT_JSON
 * (أو PAYMENTS_SETTINGS_KEY لو مضبوط) عبر src/server/payments/crypto.js.
 *
 * - المفتاح بيتكتب من شاشة /admin/email-settings ومش بيرجع للواجهة أبدًا.
 * - الاختبار اليومي بيقرا من هنا الأول، وبعدين من RESEND_API_KEY في البيئة لو موجود.
 * - قراءة settings/email مقفولة على الأدمن في القواعد (زي settings/payments).
 */
const { onCall, HttpsError } = require('./shim').https;
const admin = require('firebase-admin');
const crypto = require('../payments/crypto');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;
const REF = () => db.collection('settings').doc('email');

const isAdminReq = async (request) => {
  if (!request.auth?.uid) return false;
  if (request.auth.token?.admin === true) return true;
  const p = (await db.collection('users').doc(request.auth.uid).get()).data() || {};
  return p.isAdmin === true || p.role === 'admin';
};

/** للاستخدام الداخلي (الكرون): بيرجع المفتاح مفكوك، أو null. */
async function readEmailSettings() {
  let d = {};
  try { d = (await REF().get()).data() || {}; } catch (_) {}
  const sealed = String(d.apiKeySealed || '');
  let apiKey = '';
  if (sealed) {
    try { apiKey = String(crypto.open(sealed) || ''); } catch (_) { apiKey = ''; }
  }
  if (!apiKey) apiKey = String(process.env.RESEND_API_KEY || '');
  return {
    apiKey,
    from: String(d.from || process.env.SUPPORT_MAIL_FROM || 'Fahemt <onboarding@resend.dev>'),
    source: sealed ? 'settings' : (process.env.RESEND_API_KEY ? 'env' : 'none'),
    updatedAt: String(d.updatedAtISO || ''),
  };
}
exports._readEmailSettings = readEmailSettings;

/** حفظ/تحديث إعدادات البريد (الأدمن فقط). data: { apiKey?, from? } */
exports.saveEmailSettings = onCall(async (request) => {
  if (!(await isAdminReq(request))) throw new HttpsError('permission-denied', 'إعدادات البريد للمسؤول فقط');
  const apiKey = String(request.data?.apiKey || '').trim();
  const from = String(request.data?.from || '').trim().slice(0, 160);

  if (!crypto.encryptionAvailable()) {
    throw new HttpsError('failed-precondition', 'التشفير غير متاح: مفيش FIREBASE_SERVICE_ACCOUNT_JSON في البيئة، فمفيش مفتاح يتشتق منه.');
  }
  if (apiKey && !/^re_[A-Za-z0-9_\-]{8,}$/.test(apiKey)) {
    throw new HttpsError('invalid-argument', 'مفتاح Resend لازم يبدأ بـ re_');
  }

  const patch = { provider: 'resend', updatedAt: FV.serverTimestamp(), updatedAtISO: new Date().toISOString(), updatedBy: request.auth.uid };
  if (apiKey) patch.apiKeySealed = crypto.seal(apiKey);
  if (from) patch.from = from;
  if (!apiKey && !from) throw new HttpsError('invalid-argument', 'اكتب المفتاح أو عنوان المرسل');

  await REF().set(patch, { merge: true });
  await db.collection('adminLogs').add({
    action: 'save_email_settings',
    details: apiKey ? 'تحديث مفتاح بريد الدعم (مشفّر)' : 'تحديث عنوان المرسل',
    adminUid: request.auth.uid, createdAt: FV.serverTimestamp(),
  }).catch(() => {});
  return { ok: true, keyUpdated: Boolean(apiKey) };
});

/** حالة إعدادات البريد للأدمن — من غير أي قيمة سرية. */
exports.getEmailSettingsStatus = onCall(async (request) => {
  if (!(await isAdminReq(request))) throw new HttpsError('permission-denied', 'إعدادات البريد للمسؤول فقط');
  const d = (await REF().get()).data() || {};
  const eff = await readEmailSettings();
  return {
    ok: true,
    configured: Boolean(eff.apiKey),
    source: eff.source,           // settings | env | none
    from: eff.from,
    updatedAt: String(d.updatedAtISO || ''),
    encryptionAvailable: crypto.encryptionAvailable(),
    hasStoredKey: Boolean(d.apiKeySealed),
  };
});
