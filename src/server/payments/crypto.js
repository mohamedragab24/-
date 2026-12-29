/**
 * تشفير مفاتيح الدفع في قاعدة البيانات (AES-256-GCM).
 *
 * مصدر مفتاح التشفير:
 *   1) الافتراضي والمعتمد: اشتقاق من FIREBASE_SERVICE_ACCOUNT_JSON بـHKDF — شغّال من غير أي إعداد إضافي.
 *   2) PAYMENTS_SETTINGS_KEY (64 حرف hex أو base64 لـ32 بايت) — اختياري، ولو موجود بيتقدّم على الاشتقاق.
 *
 * تحذير: المفاتيح المتخزّنة بتتفك بنفس المصدر اللي اتكتبت بيه. تغيير المصدر
 * (ضبط/إزالة PAYMENTS_SETTINGS_KEY أو تغيير الـservice account) معناه إن المفاتيح القديمة
 * تبقى غير قابلة للفك ولازم تتكتب تاني من شاشة «إعدادات الدفع».
 *
 * مفيش أي مفتاح مكتوب في الكود. القيمة المشفّرة بشكلها: "v1:<iv>:<tag>:<cipher>" (base64).
 */
const crypto = require('crypto');

const SALT = 'fahemt/payments/v1';
const INFO = 'payments-settings';

function parseKey(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (/^[0-9a-fA-F]{64}$/.test(s)) return Buffer.from(s, 'hex');
  try {
    const b = Buffer.from(s, 'base64');
    if (b.length === 32) return b;
  } catch (_) {}
  if (s.length === 32) return Buffer.from(s, 'utf8');
  return null;
}

function derivedFromServiceAccount() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) return null;
  return crypto.hkdfSync('sha256', Buffer.from(String(raw), 'utf8'), Buffer.from(SALT, 'utf8'), Buffer.from(INFO, 'utf8'), 32);
}

function getKey() {
  const direct = parseKey(process.env.PAYMENTS_SETTINGS_KEY);
  if (direct) return { key: Buffer.from(direct), source: 'env' };
  const derived = derivedFromServiceAccount();
  if (derived) return { key: Buffer.from(derived), source: 'service-account' };
  return { key: null, source: 'missing' };
}

function encryptionAvailable() { return Boolean(getKey().key); }

/** يشفّر نصًا سريًا. لو مفيش مفتاح متاح يرجّع null — والنداء الأعلى يرفض الحفظ برسالة واضحة. */
function seal(plain) {
  const { key } = getKey();
  if (!key) return null;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([c.update(Buffer.from(String(plain), 'utf8')), c.final()]);
  return `v1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${enc.toString('base64')}`;
}

/** يفك التشفير. القيم القديمة غير المشفّرة (بلا بادئة v1:) تُرجّع كما هي للتوافق. */
function open(sealed) {
  const s = String(sealed || '');
  if (!s) return '';
  if (!s.startsWith('v1:')) return s;
  const { key } = getKey();
  if (!key) return '';
  const [, ivB64, tagB64, dataB64] = s.split(':');
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
    d.setAuthTag(Buffer.from(tagB64, 'base64'));
    return Buffer.concat([d.update(Buffer.from(dataB64, 'base64')), d.final()]).toString('utf8');
  } catch (e) {
    console.error('payments secret decrypt failed', e?.message);
    return '';
  }
}

const isSealed = (v) => String(v || '').startsWith('v1:');

/**
 * فك التشفير مع حالة واضحة: { value, error }.
 * error: '' | 'no-key' | 'decrypt-failed' | 'plaintext'
 * الفرق مهم في الشاشة: قيمة متخزّنة بلا مفتاح مطابق = لازم إعادة إدخال، مش «غير مضبوط».
 */
function openWithStatus(sealed) {
  const s = String(sealed || '');
  if (!s) return { value: '', error: '' };
  if (!s.startsWith('v1:')) return { value: s, error: 'plaintext' };
  const { key } = getKey();
  if (!key) return { value: '', error: 'no-key' };
  const [, ivB64, tagB64, dataB64] = s.split(':');
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
    d.setAuthTag(Buffer.from(tagB64, 'base64'));
    const value = Buffer.concat([d.update(Buffer.from(dataB64, 'base64')), d.final()]).toString('utf8');
    return { value, error: '' };
  } catch (e) {
    console.error('payments secret decrypt failed', e?.message);
    return { value: '', error: 'decrypt-failed' };
  }
}

/** شكل مقنّع للعرض: آخر 4 حروف فقط. */
function mask(secret) {
  const s = String(secret || '');
  if (!s) return '';
  if (s.length <= 4) return '••••';
  return `${'•'.repeat(Math.min(12, s.length - 4))}${s.slice(-4)}`;
}

module.exports = { seal, open, openWithStatus, mask, isSealed, encryptionAvailable, getKey };
