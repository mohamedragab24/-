/**
 * دوال الدفع للعملاء (ويب/أندرويد/ديسكتوب) عبر /api/fn/<name>.
 *
 * العقد المعتمد مع التلات منصات:
 *   createPaymentIntent({ kind, id, meta?, method?, phone? })
 *     kind: course | istifham | group_plan | group_tier | group_students | storage_addon
 *           (وبنقبل الاختصار group → group_plan و storage → storage_addon)
 *     → { ok, paymentId, checkoutUrl, expiresAt, amountEgp, currency, orderNumber, kind, id }
 *     أو { ok:false, code:"provider-unavailable", message, missing } لما مفاتيح باي موب ناقصة
 *   getPaymentStatus({ paymentId } | { orderNumber })
 *     → { ok, status: pending|paid|failed|expired|refunded, kind, id, amountEgp, paidAtMs, entitlement }
 *   getMyPaymentLedger({ limit? })
 *     → { ok, rows, summary }
 *
 * المبلغ بيتحدد على السيرفر فقط — أي مبلغ جاي من العميل بيتجاهل.
 */
const { onCall, HttpsError } = require('./shim').https;

// eslint-disable-next-line global-require
const adapter = require('../payments/adapter');

const KIND_ALIASES = { group: 'group_plan', group_subscription: 'group_plan', subscription: 'group_plan', storage: 'storage_addon', space: 'storage_addon' };
const normalizeKind = (k) => {
  const raw = String(k || '').trim();
  return KIND_ALIASES[raw] || raw;
};

const requireUid = (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  return uid;
};

exports.createPaymentIntent = onCall(async (request) => {
  const uid = requireUid(request);
  const data = request.data || {};
  const kind = normalizeKind(data.kind || data.service);
  const id = String(data.id || data.refId || '').trim();
  if (!kind) throw new HttpsError('invalid-argument', 'نوع الخدمة مطلوب');

  try {
    const res = await adapter.createIntent({
      uid,
      service: kind,
      refId: id,
      meta: data.meta && typeof data.meta === 'object' ? data.meta : {},
      method: String(data.method || 'card'),
      source: String(data.source || 'app'),
      idempotencyKey: String(data.idempotencyKey || ''),
      customer: {
        name: data.name || request.auth?.token?.name || '',
        email: data.email || request.auth?.token?.email || '',
        phone: data.phone || '',
      },
    });
    return {
      ok: true,
      paymentId: res.paymentId,
      checkoutUrl: res.checkoutUrl,
      expiresAt: res.expiresAtMs || Date.now() + 60 * 60000,
      amountEgp: res.amount,
      currency: res.currency,
      orderNumber: res.orderNumber,
      kind,
      id,
    };
  } catch (e) {
    if (e && e.code === 'config/provider-not-ready') {
      // مش استثناء: العميل لازم يعرض «الدفع غير متاح حاليًا» بدل ما التطبيق يقع.
      return { ok: false, code: 'provider-unavailable', message: require('../payments/settings').PAYMENT_UNAVAILABLE_MESSAGE, missing: e.detail?.missing || [] };
    }
    const code = String(e?.code || 'internal');
    if (code === 'unauthenticated') throw new HttpsError('unauthenticated', e.message);
    if (code === 'permission-denied') throw new HttpsError('permission-denied', e.message);
    if (code === 'not-found') throw new HttpsError('not-found', e.message);
    if (code.startsWith('invalid/') || code === 'failed-precondition') throw new HttpsError('invalid-argument', e.message);
    throw new HttpsError('internal', String(e?.message || e));
  }
});

exports.getPaymentStatus = onCall(async (request) => {
  const uid = requireUid(request);
  const data = request.data || {};
  const paymentId = String(data.paymentId || '').trim();
  const orderNumber = String(data.orderNumber || '').trim();
  if (!paymentId && !orderNumber) throw new HttpsError('invalid-argument', 'paymentId أو orderNumber مطلوب');
  const res = await adapter.getStatus({ paymentId, orderNumber, uid });
  if (res.status === 'not_found') throw new HttpsError('not-found', 'عملية الدفع غير موجودة');
  if (res.status === 'forbidden') throw new HttpsError('permission-denied', 'العملية دي مش بتاعتك');
  const statusMap = { pending_verification: 'pending', completed: 'paid', rejected: 'failed', expired: 'expired', refunded: 'refunded', partially_refunded: 'paid' };
  return {
    ok: true,
    paymentId: res.paymentId,
    status: statusMap[res.status] || res.status,
    kind: res.service,
    id: res.refId,
    amountEgp: res.amount,
    currency: res.currency,
    paidAtMs: res.paidAt ? (typeof res.paidAt.toMillis === 'function' ? res.paidAt.toMillis() : Number(res.paidAt) || null) : null,
    entitlement: res.entitlement || '',
  };
});

exports.getMyPaymentLedger = onCall(async (request) => {
  const uid = requireUid(request);
  const limit = Number(request.data?.limit || 100);
  const rows = await adapter.ledger.listForUser(uid, { limit });
  const summary = await adapter.ledger.summarize(uid);
  return {
    ok: true,
    summary,
    rows: rows.map((r) => ({
      id: r.id, kind: r.kind, service: r.service, refId: r.refId, amount: r.amount, currency: r.currency,
      status: r.status, providerKey: r.providerKey, providerTxId: r.providerTxId, orderNumber: r.orderNumber,
      method: r.method, methodLabel: r.methodLabel, paidAtMs: r.paidAt?.toMillis ? r.paidAt.toMillis() : null,
      refundOf: r.refundOf || '',
    })),
  };
});

/** تسجيل الدوال في exports بتاع index.js (سطر واحد هناك). */
exports.attach = (target) => {
  target.createPaymentIntent = exports.createPaymentIntent;
  target.getPaymentStatus = exports.getPaymentStatus;
  target.getMyPaymentLedger = exports.getMyPaymentLedger;
  if (!target.getMyLedger) target.getMyLedger = exports.getMyPaymentLedger;
};
