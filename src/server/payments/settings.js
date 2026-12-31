/**
 * إعدادات طبقة الدفع — المصدر الوحيد لمفاتيح المزوّد وطرق الدفع والسرّات.
 *
 * قواعد ثابتة (قرار محمد 29 ديسمبر 2026):
 *  - باي موب هي البوابة الوحيدة. مفيش تليجرام ولا بوت في مسار الدفع.
 *  - المحفظة ممنوعة كوسيلة دفع. أي طريقة اسمها wallet/balance تُرفض من هنا.
 *  - المفاتيح مش في الكود: تُقرأ من settings/payments أولًا، وبعدها من متغيرات البيئة.
 *
 * الترتيب في القراءة:
 *   1) settings/payments            (لوحة التحكم — المصدر المعتمد)
 *   2) متغيرات البيئة               (PAYMOB_* / PAYMENT_INGEST_*)
 *   3) القيم الافتراضية تحت          (بلا أي مفتاح: أي محاولة دفع بلا مفاتيح تفشل برسالة واضحة)
 */
const admin = require('firebase-admin');

const TTL_MS = 20000;
let _cache = { at: 0, v: null };

const ENV = process.env;

/** طرق الدفع الممنوعة نهائيًا (قرار محمد: المحفظة تتشال حتى كوسيلة دفع). */
const FORBIDDEN_METHODS = ['wallet', 'balance', 'wallet_topup', 'topup', 'credit', 'رصيد', 'محفظة'];

/** الرسالة الموحّدة للمستخدم لما الدفع الأونلاين مش متاح (قرار محمد ٣١ ديسمبر ٢٠٢٦). */
const PAYMENT_UNAVAILABLE_MESSAGE = 'الدفع الأونلاين غير متاح حاليًا — تواصل مع الدعم';

const DEFAULT_METHODS = [
  { key: 'card', label: 'بطاقة بنكية (فيزا / ماستركارد)', provider: 'paymob', active: true },
];

const DEFAULTS = {
  provider: 'paymob',
  currency: 'EGP',
  paymob: {
    enabled: true,
    mode: 'test',
    baseUrl: 'https://accept.paymob.com',
    checkoutBaseUrl: 'https://accept.paymob.com/unifiedcheckout/',
    iframeId: '',
    integrationIds: {},          // { card: "123456" } — من Developers ← Payment Integrations
    providerCost: { pct: 0, fixed: 0 }, // تكلفة وسيلة الدفع على المنصة فقط (SHR-36)
    redirectionPath: '/api/payments/paymob/return',
    notificationPath: '/api/payments/paymob/webhook',
  },
  methods: DEFAULT_METHODS,
  ingest: { enabled: true, secrets: [] },
};

const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
const str = (v, d = '') => (v === undefined || v === null ? d : String(v).trim());
const bool = (v, d) => (typeof v === 'boolean' ? v : d);

function parseJson(v, d) {
  if (!v) return d;
  if (typeof v === 'object') return v;
  try { return JSON.parse(String(v)); } catch (_) { return d; }
}

function isForbiddenMethod(key) {
  const k = String(key || '').toLowerCase().trim();
  return !k || FORBIDDEN_METHODS.includes(k);
}

/** سر الـ ingest: قائمة كاملة بالحالة، والقديم marked deprecated عشان التدوير يحصل من غير تعطيل. */
function normalizeIngestSecrets(fromSettings) {
  const out = [];
  const seen = new Set();
  const push = (entry) => {
    const secret = str(entry?.secret);
    if (!secret || seen.has(secret)) return;
    seen.add(secret);
    out.push({
      id: str(entry?.id) || `s${out.length + 1}`,
      secret,
      status: entry?.status === 'deprecated' ? 'deprecated' : 'active',
      addedAt: entry?.addedAt || null,
      deprecatedAt: entry?.deprecatedAt || null,
      note: str(entry?.note),
    });
  };
  (Array.isArray(fromSettings) ? fromSettings : []).forEach(push);
  parseJson(ENV.PAYMENT_INGEST_SECRETS, []).forEach(push);
  push({ id: 'env_active', secret: ENV.PAYMENT_INGEST_SECRET, status: 'active' });
  push({ id: 'env_legacy', secret: ENV.PAYMENT_INGEST_SECRET_OLD, status: 'deprecated' });
  return out;
}

function normalizeMethods(fromSettings, paymob) {
  const list = Array.isArray(fromSettings) && fromSettings.length ? fromSettings : DEFAULT_METHODS;
  return list
    .map((m) => ({
      key: str(m?.key).toLowerCase(),
      label: str(m?.label) || str(m?.key),
      provider: str(m?.provider) || 'paymob',
      integrationId: str(m?.integrationId) || str(paymob.integrationIds?.[str(m?.key).toLowerCase()]),
      active: m?.active !== false,
    }))
    .filter((m) => m.key && !isForbiddenMethod(m.key) && m.active);
}

function build(raw) {
  const doc = raw || {};
  const p = doc.paymob || {};
  const paymob = {
    enabled: bool(p.enabled, bool(ENV.PAYMOB_ENABLED === 'false', true)),
    mode: str(p.mode) || str(ENV.PAYMOB_MODE) || DEFAULTS.paymob.mode,
    baseUrl: (str(p.baseUrl) || str(ENV.PAYMOB_BASE_URL) || DEFAULTS.paymob.baseUrl).replace(/\/+$/, ''),
    checkoutBaseUrl: str(p.checkoutBaseUrl) || str(ENV.PAYMOB_CHECKOUT_BASE_URL) || DEFAULTS.paymob.checkoutBaseUrl,
    iframeId: str(p.iframeId) || str(ENV.PAYMOB_IFRAME_ID),
    integrationIds: {
      ...parseJson(ENV.PAYMOB_INTEGRATION_IDS, {}),
      ...(p.integrationIds && typeof p.integrationIds === 'object' ? p.integrationIds : {}),
      ...(ENV.PAYMOB_INTEGRATION_ID_CARD ? { card: str(ENV.PAYMOB_INTEGRATION_ID_CARD) } : {}),
    },
    providerCost: {
      pct: num(p?.providerCost?.pct ?? ENV.PAYMOB_PROVIDER_COST_PCT, DEFAULTS.paymob.providerCost.pct),
      fixed: num(p?.providerCost?.fixed ?? ENV.PAYMOB_PROVIDER_COST_FIXED, DEFAULTS.paymob.providerCost.fixed),
    },
    redirectionPath: str(p.redirectionPath) || DEFAULTS.paymob.redirectionPath,
    notificationPath: str(p.notificationPath) || DEFAULTS.paymob.notificationPath,
    // المفاتيح: الإعدادات أولًا ثم البيئة. مش بتطلع للعميل أبدًا.
    secretKey: str(p.secretKey) || str(ENV.PAYMOB_SECRET_KEY),
    publicKey: str(p.publicKey) || str(ENV.PAYMOB_PUBLIC_KEY),
    apiKey: str(p.apiKey) || str(ENV.PAYMOB_API_KEY),
    hmacSecret: str(p.hmacSecret) || str(ENV.PAYMOB_HMAC_SECRET),
  };
  const methods = normalizeMethods(doc.methods, paymob);
  const ingest = {
    enabled: bool(doc?.ingest?.enabled, true),
    secrets: normalizeIngestSecrets(doc?.ingest?.secrets),
  };
  return {
    provider: 'paymob',
    currency: str(doc.currency) || str(ENV.PAYMOB_CURRENCY) || DEFAULTS.currency,
    paymob,
    methods,
    ingest,
    updatedAtMs: num(doc.updatedAtMs, 0),
  };
}

async function loadPaymentSettings(force = false) {
  if (!force && _cache.v && Date.now() - _cache.at < TTL_MS) return _cache.v;
  let raw = {};
  try {
    const snap = await admin.firestore().collection('settings').doc('payments').get();
    raw = snap.exists ? (snap.data() || {}) : {};
  } catch (e) {
    console.warn('payments settings read failed', e?.message);
  }
  const v = build(raw);
  _cache = { at: Date.now(), v };
  return v;
}

function resetPaymentSettingsCache() { _cache = { at: 0, v: null }; }

/** ما يجوز إرساله للمتصفح: لا مفاتيح ولا سرّات. */
function publicPaymentConfig(cfg) {
  return {
    provider: cfg.provider,
    currency: cfg.currency,
    mode: cfg.paymob.mode,
    publicKey: cfg.paymob.publicKey,
    checkoutBaseUrl: cfg.paymob.checkoutBaseUrl,
    methods: cfg.methods.map((m) => ({ key: m.key, label: m.label, provider: m.provider })),
    ready: Boolean(cfg.paymob.enabled && cfg.paymob.secretKey && cfg.paymob.publicKey && cfg.methods.length),
  };
}

/** هل المفاتيح اللازمة لمسار باي موب مكتملة؟ (رسالة دقيقة للنقص) */
function paymobReadiness(cfg) {
  const missing = [];
  if (!cfg.paymob.secretKey) missing.push('PAYMOB_SECRET_KEY');
  if (!cfg.paymob.publicKey) missing.push('PAYMOB_PUBLIC_KEY');
  if (!cfg.paymob.hmacSecret) missing.push('PAYMOB_HMAC_SECRET');
  if (!cfg.methods.some((m) => m.integrationId)) missing.push('PAYMOB_INTEGRATION_ID');
  return { ready: missing.length === 0, missing };
}

module.exports = {
  DEFAULTS,
  FORBIDDEN_METHODS,
  isForbiddenMethod,
  PAYMENT_UNAVAILABLE_MESSAGE,
  loadPaymentSettings,
  resetPaymentSettingsCache,
  publicPaymentConfig,
  paymobReadiness,
};
