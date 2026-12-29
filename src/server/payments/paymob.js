/**
 * عميل باي موب — البوابة الوحيدة للدفع (قرار محمد 29 ديسمبر 2026).
 *
 * مساران:
 *   1) Intention API + Unified Checkout  (المعتمد): POST /v1/intention/ ← client_secret ← صفحة الدفع
 *   2) Legacy: auth token ← order ← payment_key ← iframe  (احتياطي لو الإعدادات فيها API Key + iframe ID بس)
 *
 * المراجع (متحققة من توثيق باي موب):
 *   Intention:      POST {base}/v1/intention/      Authorization: "Token <secret key>"
 *   Checkout:       {base}/unifiedcheckout/?publicKey=...&clientSecret=...
 *   Legacy:         POST {base}/api/auth/tokens  →  POST /api/ecommerce/orders  →  POST /api/acceptance/payment_keys
 *   Iframe:         {base}/api/acceptance/iframes/{iframeId}?payment_token=...
 *   Inquiry:        GET  {base}/api/acceptance/transactions/{id}?token=<auth token>
 *   Refund:         POST {base}/api/acceptance/void_refund/refund   Authorization: "Token <secret key>"
 *   Webhook HMAC:   SHA512 على الحقول بالترتيب الموضح في verifyTransactionHmac
 *
 * تكلفة وسيلة الدفع (SHR-36): تُحسب هنا وتُخزَّن على عملية الدفع في providerCost فقط،
 * ممنوع تظهر في دفتر المستخدم أو في أي نص أو حساب للمستخدم.
 */
const crypto = require('crypto');

const CENTS = 100;

class PaymobError extends Error {
  constructor(code, message, detail) {
    super(message);
    this.code = code;
    this.detail = detail || null;
  }
}

const toCents = (amount) => Math.round((Number(amount) || 0) * CENTS);

async function call(url, { method = 'POST', headers = {}, body } = {}) {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (_) { json = { raw: text }; }
  if (!res.ok) {
    throw new PaymobError(`paymob/http-${res.status}`, `رفض باي موب الطلب (${res.status})`, { url, response: json });
  }
  return json;
}

const secretHeaders = (cfg) => ({ Authorization: `Token ${cfg.paymob.secretKey}` });

/** بيانات الفاتورة المطلوبة في Intention API (phone_number إجباري). */
function billingData(customer = {}) {
  const name = String(customer.name || customer.fullName || '').trim();
  const [first, ...rest] = name.split(/\s+/);
  return {
    first_name: first || 'Fahemt',
    last_name: rest.join(' ') || 'Customer',
    email: String(customer.email || 'no-reply@fahemt.app'),
    phone_number: String(customer.phone || '').trim() || 'NA',
    apartment: 'NA', floor: 'NA', street: 'NA', building: 'NA',
    shipping_method: 'NA', postal_code: 'NA', city: 'NA', state: 'NA', country: 'EGY',
  };
}

/** يختار Integration ID للطريقة المطلوبة (كارت افتراضيًا). */
function integrationFor(cfg, methodKey) {
  const m = (cfg.methods || []).find((x) => x.key === methodKey) || (cfg.methods || [])[0];
  const id = m?.integrationId || cfg.paymob.integrationIds?.[methodKey] || cfg.paymob.integrationIds?.card;
  const n = Number(id);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * إنشاء نيّة دفع (Intention) — المسار المعتمد.
 * يرجّع { intentionId, orderId, clientSecret, checkoutUrl }.
 */
async function createIntention(cfg, opts) {
  if (!cfg.paymob.secretKey) throw new PaymobError('config/missing-secret-key', 'مفتاح Paymob السري (Secret Key) غير مضبوط');
  if (!cfg.paymob.publicKey) throw new PaymobError('config/missing-public-key', 'المفتاح العام (Public Key) غير مضبوط');
  const integrationId = integrationFor(cfg, opts.method);
  if (!integrationId) throw new PaymobError('config/missing-integration-id', 'Integration ID غير مضبوط في إعدادات الدفع');

  const amountCents = toCents(opts.amount);
  if (!(amountCents > 0)) throw new PaymobError('invalid/amount', 'مبلغ الدفع غير صحيح');

  const body = {
    amount: amountCents,
    currency: opts.currency || cfg.currency,
    payment_methods: [integrationId],
    items: [{ name: String(opts.title || 'خدمة فهمت').slice(0, 120), amount: amountCents, quantity: 1, description: String(opts.description || '').slice(0, 250) }],
    billing_data: billingData(opts.customer),
    customer: {
      first_name: billingData(opts.customer).first_name,
      last_name: billingData(opts.customer).last_name,
      email: billingData(opts.customer).email,
    },
    special_reference: String(opts.orderNumber || ''),
    notification_url: opts.notificationUrl,
    redirection_url: opts.redirectionUrl,
    extras: { service: String(opts.service || ''), refId: String(opts.refId || ''), uid: String(opts.uid || ''), paymentId: String(opts.paymentId || '') },
  };

  const json = await call(`${cfg.paymob.baseUrl}/v1/intention/`, { headers: secretHeaders(cfg), body });
  if (!json?.client_secret) throw new PaymobError('paymob/no-client-secret', 'باي موب لم ترجّع client_secret', json);
  const base = String(cfg.paymob.checkoutBaseUrl || '').replace(/\?+$/, '');
  const sep = base.includes('?') ? '&' : '?';
  return {
    intentionId: String(json.id || ''),
    orderId: String(json.intention_order_id || ''),
    clientSecret: String(json.client_secret),
    checkoutUrl: `${base}${sep}publicKey=${encodeURIComponent(cfg.paymob.publicKey)}&clientSecret=${encodeURIComponent(json.client_secret)}`,
  };
}

/** مسار قديم (Legacy): auth token ← order ← payment_key ← iframe. */
async function createLegacyCheckout(cfg, opts) {
  if (!cfg.paymob.apiKey) throw new PaymobError('config/missing-api-key', 'API Key غير مضبوط (مطلوب للمسار الاحتياطي)');
  if (!cfg.paymob.iframeId) throw new PaymobError('config/missing-iframe-id', 'iframe ID غير مضبوط (مطلوب للمسار الاحتياطي)');
  const integrationId = integrationFor(cfg, opts.method);
  if (!integrationId) throw new PaymobError('config/missing-integration-id', 'Integration ID غير مضبوط');

  const auth = await call(`${cfg.paymob.baseUrl}/api/auth/tokens`, { body: { api_key: cfg.paymob.apiKey } });
  const token = String(auth?.token || '');
  if (!token) throw new PaymobError('paymob/no-auth-token', 'باي موب لم ترجّع auth token', auth);

  const amountCents = toCents(opts.amount);
  const order = await call(`${cfg.paymob.baseUrl}/api/ecommerce/orders`, {
    body: {
      auth_token: token, delivery_needed: false, amount_cents: amountCents,
      currency: opts.currency || cfg.currency, merchant_order_id: String(opts.orderNumber || ''),
      items: [{ name: String(opts.title || 'خدمة فهمت').slice(0, 120), amount_cents: amountCents, quantity: 1 }],
    },
  });
  const orderId = String(order?.id || '');
  if (!orderId) throw new PaymobError('paymob/no-order-id', 'باي موب لم ترجّع رقم طلب', order);

  const key = await call(`${cfg.paymob.baseUrl}/api/acceptance/payment_keys`, {
    body: {
      auth_token: token, amount_cents: amountCents, expiration: 3600, order_id: Number(orderId),
      billing_data: billingData(opts.customer), currency: opts.currency || cfg.currency,
      integration_id: integrationId, lock_order_when_paid: true,
    },
  });
  const paymentToken = String(key?.token || '');
  if (!paymentToken) throw new PaymobError('paymob/no-payment-key', 'باي موب لم ترجّع payment key', key);

  return {
    intentionId: '',
    orderId,
    clientSecret: '',
    checkoutUrl: `${cfg.paymob.baseUrl}/api/acceptance/iframes/${encodeURIComponent(cfg.paymob.iframeId)}?payment_token=${encodeURIComponent(paymentToken)}`,
  };
}

/** إنشاء عملية دفع: Intention لو المفاتيح الجديدة متاحة، وإلا المسار القديم. */
async function createCheckout(cfg, opts) {
  if (cfg.paymob.secretKey && cfg.paymob.publicKey) return createIntention(cfg, opts);
  return createLegacyCheckout(cfg, opts);
}

async function legacyAuthToken(cfg) {
  if (!cfg.paymob.apiKey) throw new PaymobError('config/missing-api-key', 'API Key غير مضبوط (مطلوب للاستعلام والاسترداد القديم)');
  const auth = await call(`${cfg.paymob.baseUrl}/api/auth/tokens`, { body: { api_key: cfg.paymob.apiKey } });
  const token = String(auth?.token || '');
  if (!token) throw new PaymobError('paymob/no-auth-token', 'باي موب لم ترجّع auth token', auth);
  return token;
}

/** استعلام عن عملية بعينها (شبكة أمان لما الـwebhook يوصل متأخر أو يضيع). */
async function getTransaction(cfg, transactionId) {
  const token = await legacyAuthToken(cfg);
  return call(`${cfg.paymob.baseUrl}/api/acceptance/transactions/${encodeURIComponent(String(transactionId))}?token=${encodeURIComponent(token)}`, { method: 'GET' });
}

/**
 * استعلام عن آخر عملية لطلب بمعرّفنا (merchant_order_id = رقم طلبنا) — تُستخدم في التسوية
 * لأننا مش بنعرف رقم عملية باي موب قبل التأكيد. POST /api/ecommerce/orders/transaction_inquiry
 */
async function inquiryByOrder(cfg, { merchantOrderId, orderId } = {}) {
  const token = await legacyAuthToken(cfg);
  const body = merchantOrderId ? { merchant_order_id: String(merchantOrderId) } : { order_id: Number(orderId) };
  return call(`${cfg.paymob.baseUrl}/api/ecommerce/orders/transaction_inquiry?token=${encodeURIComponent(token)}`, { body });
}

/** استرداد (كلي أو جزئي) لعملية باي موب. */
async function refund(cfg, { transactionId, amountCents }) {
  if (!cfg.paymob.secretKey) throw new PaymobError('config/missing-secret-key', 'Secret Key غير مضبوط (مطلوب للاسترداد)');
  const id = Number(transactionId);
  if (!Number.isFinite(id) || id <= 0) throw new PaymobError('invalid/transaction-id', 'رقم عملية باي موب غير صحيح');
  const cents = Math.round(Number(amountCents) || 0);
  if (!(cents > 0)) throw new PaymobError('invalid/amount', 'مبلغ الاسترداد غير صحيح');
  return call(`${cfg.paymob.baseUrl}/api/acceptance/void_refund/refund`, {
    headers: secretHeaders(cfg),
    body: { transaction_id: id, amount_cents: cents },
  });
}

/* ------------------------------ HMAC ------------------------------ */

/** ترتيب حقول الـHMAC الرسمي لعملية (Processed = POST، Response = GET). */
const HMAC_FIELDS_POST = [
  'amount_cents', 'created_at', 'currency', 'error_occured', 'has_parent_transaction', 'obj.id',
  'integration_id', 'is_3d_secure', 'is_auth', 'is_capture', 'is_refunded', 'is_standalone_payment',
  'is_voided', 'order.id', 'owner', 'pending', 'source_data.pan', 'source_data.sub_type',
  'source_data.type', 'success',
];
const HMAC_FIELDS_GET = [
  'amount_cents', 'created_at', 'currency', 'error_occured', 'has_parent_transaction', 'id',
  'integration_id', 'is_3d_secure', 'is_auth', 'is_capture', 'is_refunded', 'is_standalone_payment',
  'is_voided', 'order_id', 'owner', 'pending', 'source_data.pan', 'source_data.sub_type',
  'source_data.type', 'success',
];

function pickPath(obj, path) {
  return path.split('.').reduce((acc, k) => (acc === undefined || acc === null ? undefined : acc[k]), obj);
}

function stringify(v) {
  if (v === undefined || v === null) return '';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'object') return '';
  return String(v);
}

/** يبني السلسلة التي تُشفّر بـHMAC. obj هنا هو كائن العملية نفسه (obj في الـPOST أو الـquery في الـGET). */
function hmacString(obj, mode = 'post') {
  const fields = mode === 'get' ? HMAC_FIELDS_GET : HMAC_FIELDS_POST;
  return fields.map((f) => stringify(pickPath(obj, f))).join('');
}

function safeEqualHex(a, b) {
  const x = String(a || '').toLowerCase().trim();
  const y = String(b || '').toLowerCase().trim();
  if (!x || !y || x.length !== y.length) return false;
  try { return crypto.timingSafeEqual(Buffer.from(x, 'utf8'), Buffer.from(y, 'utf8')); } catch (_) { return false; }
}

/** تحقق HMAC لعملية واردة. mode: 'post' للـwebhook، 'get' لصفحة الرجوع. */
function verifyTransactionHmac(cfg, obj, receivedHmac, mode = 'post') {
  if (!cfg.paymob.hmacSecret) return { ok: false, reason: 'config/missing-hmac-secret' };
  if (!obj || typeof obj !== 'object') return { ok: false, reason: 'invalid/payload' };
  if (!receivedHmac) return { ok: false, reason: 'missing/hmac' };
  const expected = crypto.createHmac('sha512', cfg.paymob.hmacSecret).update(hmacString(obj, mode)).digest('hex');
  return { ok: safeEqualHex(expected, receivedHmac), reason: 'ok' };
}

/** تكلفة وسيلة الدفع على المنصة (تُخزَّن على عملية الدفع فقط — SHR-36). */
function providerCost(cfg, amount) {
  const pct = Number(cfg?.paymob?.providerCost?.pct || 0);
  const fixed = Number(cfg?.paymob?.providerCost?.fixed || 0);
  const cost = Math.round(((Number(amount) || 0) * pct / 100 + fixed) * 100) / 100;
  return { pct, fixed, amount: cost };
}

module.exports = {
  PaymobError,
  createCheckout,
  createIntention,
  createLegacyCheckout,
  getTransaction,
  inquiryByOrder,
  refund,
  verifyTransactionHmac,
  hmacString,
  providerCost,
  toCents,
  integrationFor,
  billingData,
};
