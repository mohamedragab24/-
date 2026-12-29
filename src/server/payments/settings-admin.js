/**
 * إعدادات الدفع من الموقع نفسه — بلا كود وبلا نشر جديد.
 *
 * - المفاتيح تُخزَّن مشفّرة (AES-256-GCM) في settings/payments، ومتظهرش كاملة بعد الحفظ (مقنّعة).
 * - القراءة للعرض الإداري فقط، وما فيهاش قيمة سر كاملة أبدًا.
 * - إضافة/تعديل وسائل الدفع، وتشغيل/إيقاف المزوّد، وتدوير سر الـingest.
 * - المحفظة ممنوعة كوسيلة دفع: أي محاولة لإضافتها تُرفض.
 */
const admin = require('firebase-admin');
const { seal, open, openWithStatus, mask, encryptionAvailable, isSealed, getKey } = require('./crypto');
const { loadPaymentSettings, resetPaymentSettingsCache, isForbiddenMethod, paymobReadiness } = require('./settings');

const DOC = 'payments';
const db = () => admin.firestore();
const str = (v) => (v === undefined || v === null ? '' : String(v).trim());

const SECRET_FIELDS = ['secretKey', 'publicKey', 'apiKey', 'hmacSecret'];

async function readRaw() {
  const snap = await db().collection('settings').doc(DOC).get();
  return snap.exists ? (snap.data() || {}) : {};
}

/** إعدادات للعرض الإداري: كل سر مقنّع + هل مضبوط. */
async function getAdminSettings() {
  const raw = await readRaw();
  const cfg = await loadPaymentSettings(true);
  const ready = paymobReadiness(cfg);
  const paymobRaw = raw.paymob || {};
  const secrets = {};
  let decryptFailed = false;
  SECRET_FIELDS.forEach((f) => {
    const stored = str(paymobRaw[f]);
    const { value, error } = stored ? openWithStatus(stored) : { value: '', error: '' };
    if (error === 'decrypt-failed' || error === 'no-key') decryptFailed = true;
    secrets[f] = {
      configured: Boolean(value), masked: value ? mask(value) : '', storedEncrypted: isSealed(stored),
      error: error || '', needsReentry: error === 'decrypt-failed' || error === 'no-key',
    };
  });
  return {
    ok: true,
    provider: 'paymob',
    currency: cfg.currency,
    enabled: cfg.paymob.enabled,
    mode: cfg.paymob.mode,
    baseUrl: cfg.paymob.baseUrl,
    checkoutBaseUrl: cfg.paymob.checkoutBaseUrl,
    iframeId: cfg.paymob.iframeId,
    integrationIds: cfg.paymob.integrationIds || {},
    providerCost: cfg.paymob.providerCost,
    secrets,
    readiness: ready,
    methods: (raw.methods && Array.isArray(raw.methods) ? raw.methods : cfg.methods).map((m) => ({
      key: str(m.key), label: str(m.label) || str(m.key), provider: str(m.provider) || 'paymob',
      integrationId: str(m.integrationId), active: m.active !== false,
    })),
    ingest: {
      enabled: cfg.ingest.enabled,
      secrets: cfg.ingest.secrets.map((s) => ({ id: s.id, status: s.status, masked: mask(s.secret), addedAt: s.addedAt, deprecatedAt: s.deprecatedAt })),
    },
    encryption: {
      available: encryptionAvailable(),
      source: getKey().source, // env | service-account | missing
      decryptFailed,
      note: decryptFailed
        ? 'فيه مفاتيح متخزّنة مش بتتفك بمفتاح التشفير الحالي — لازم تتكتب تاني من الشاشة.'
        : '',
    },
    updatedAtMs: Number(raw.updatedAtMs || 0),
  };
}

/**
 * حفظ الإعدادات. patch: { enabled, mode, currency, iframeId, integrationIds, providerCost, methods, ingestEnabled, secrets:{secretKey?,...} }
 * أي سر جديد يتشفّر قبل التخزين. السر اللي ييجي فاضي أو مقنّع = يفضل زي ما هو.
 */
async function saveAdminSettings(patch = {}, actorUid = '') {
  const p = patch || {};
  const raw = await readRaw();
  const next = { ...raw };
  const paymob = { ...(raw.paymob || {}) };
  const changed = [];

  if (typeof p.enabled === 'boolean') { paymob.enabled = p.enabled; changed.push('enabled'); }
  if (p.mode === 'test' || p.mode === 'live') { paymob.mode = p.mode; changed.push('mode'); }
  if (p.currency) { next.currency = str(p.currency).toUpperCase().slice(0, 3); changed.push('currency'); }
  if (p.baseUrl) { paymob.baseUrl = str(p.baseUrl).replace(/\/+$/, ''); changed.push('baseUrl'); }
  if (p.checkoutBaseUrl) { paymob.checkoutBaseUrl = str(p.checkoutBaseUrl); changed.push('checkoutBaseUrl'); }
  if (p.iframeId !== undefined) { paymob.iframeId = str(p.iframeId); changed.push('iframeId'); }
  if (p.integrationIds && typeof p.integrationIds === 'object') {
    const clean = {};
    Object.entries(p.integrationIds).forEach(([k, v]) => {
      const key = str(k).toLowerCase();
      if (isForbiddenMethod(key)) return;
      const id = str(v);
      if (id) clean[key] = id;
    });
    paymob.integrationIds = clean; changed.push('integrationIds');
  }
  if (p.providerCost && typeof p.providerCost === 'object') {
    paymob.providerCost = {
      pct: Number.isFinite(Number(p.providerCost.pct)) ? Number(p.providerCost.pct) : 0,
      fixed: Number.isFinite(Number(p.providerCost.fixed)) ? Number(p.providerCost.fixed) : 0,
    };
    changed.push('providerCost');
  }

  // المفاتيح: تُشفَّر قبل الحفظ، والقيمة المقنّعة أو الفاضية تُتجاهل.
  if (p.secrets && typeof p.secrets === 'object') {
    const incoming = Object.entries(p.secrets).filter(([k, v]) => SECRET_FIELDS.includes(k) && str(v) && !str(v).includes('•'));
    if (incoming.length && !encryptionAvailable()) {
      const err = new Error('تشفير المفاتيح غير متاح: مفيش لا PAYMENTS_SETTINGS_KEY ولا FIREBASE_SERVICE_ACCOUNT_JSON في البيئة، فمفيش مفتاح يتشتق منه. ضبط أي واحد منهم يكفي.');
      err.code = 'config/encryption-key-missing';
      throw err;
    }
    incoming.forEach(([k, v]) => { paymob[k] = seal(str(v)); changed.push(k); });
  }

  // وسائل الدفع
  if (Array.isArray(p.methods)) {
    const list = p.methods.map((m) => ({
      key: str(m.key).toLowerCase(), label: str(m.label) || str(m.key),
      provider: str(m.provider) || 'paymob', integrationId: str(m.integrationId), active: m.active !== false,
    })).filter((m) => m.key);
    const forbidden = list.filter((m) => isForbiddenMethod(m.key)).map((m) => m.key);
    if (forbidden.length) {
      const err = new Error(`المحفظة ممنوعة كوسيلة دفع: ${forbidden.join(', ')}`);
      err.code = 'invalid/forbidden-method';
      throw err;
    }
    if (!list.length) {
      const err = new Error('لازم وسيلة دفع واحدة مفعّلة على الأقل');
      err.code = 'invalid/methods';
      throw err;
    }
    next.methods = list; changed.push('methods');
  }
  if (typeof p.ingestEnabled === 'boolean') {
    next.ingest = { ...(raw.ingest || {}), enabled: p.ingestEnabled };
    changed.push('ingestEnabled');
  }

  next.paymob = paymob;
  next.updatedAtMs = Date.now();
  next.updatedBy = str(actorUid);
  next.updatedFields = changed.slice(0, 40);
  await db().collection('settings').doc(DOC).set(next, { merge: true });
  resetPaymentSettingsCache();
  return { ok: true, changed };
}

/** تدوير سر الـingest: السر الجديد active، والقديم deprecated (يفضل شغال لحد ما تقفله). */
async function rotateIngestSecret({ newSecret, actorUid = '', keepOld = true }) {
  const value = str(newSecret);
  if (value.length < 24) {
    const err = new Error('السر الجديد لازم يكون 24 حرفًا على الأقل');
    err.code = 'invalid/secret';
    throw err;
  }
  const raw = await readRaw();
  const current = Array.isArray(raw?.ingest?.secrets) ? raw.ingest.secrets.map((s) => ({ ...s })) : [];
  if (!encryptionAvailable()) {
    const err = new Error('تشفير السرّات غير متاح: اضبط PAYMENTS_SETTINGS_KEY أولًا');
    err.code = 'config/encryption-key-missing';
    throw err;
  }
  const list = current.map((s) => (keepOld && s.status === 'active' ? { ...s, status: 'deprecated', deprecatedAt: Date.now() } : s));
  list.push({ id: `s${Date.now().toString(36)}`, secret: seal(value), status: 'active', addedAt: Date.now(), addedBy: str(actorUid) });
  const trimmed = list.slice(-8); // آخر 8 سرّات كحد أقصى
  await db().collection('settings').doc(DOC).set({ ingest: { ...(raw.ingest || {}), secrets: trimmed }, updatedAtMs: Date.now() }, { merge: true });
  resetPaymentSettingsCache();
  return { ok: true, active: trimmed.filter((s) => s.status === 'active').length, deprecated: trimmed.filter((s) => s.status === 'deprecated').length };
}

module.exports = { getAdminSettings, saveAdminSettings, rotateIngestSecret, SECRET_FIELDS };
