/**
 * دفتر المدفوعات الموحّد — payments_ledger (SHR-16).
 *
 * القاعدة: كل عملية دفع مقابل خدمة = سطر واحد، بيتكتب لحظة تأكيد العملية فقط.
 * - منع التكرار بمفتاح مركّب: providerKey + providerTxId (نفس عملية المزوّد ما تتسجلش مرتين).
 * - السطر immutable بعد الكتابة: التصحيح بسطر جديد، مش بتعديل القديم.
 * - الاسترداد: سطر جديد نوعه refund بقيمة سالبة + حالة refunded على السطر الأصلي.
 * - الكتابة من السيرفر فقط (firestore.rules: allow write: if false).
 * - تكلفة وسيلة الدفع (providerCost) مش بتتسجل هنا أبدًا — مكانها مستند الدفع نفسه (SHR-36).
 */
const admin = require('firebase-admin');

const COLLECTION = 'payments_ledger';
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const clean = (s) => String(s || '').replace(/[^A-Za-z0-9_-]/g, '');

/** معرّف ثابت يمنع تسجيل نفس عملية المزوّد مرتين. */
function ledgerIdFor(providerKey, providerTxId) {
  const pk = clean(providerKey || 'paymob');
  const tx = clean(providerTxId);
  if (!tx) return null;
  return `${pk}__${tx}`.slice(0, 400);
}

const db = () => admin.firestore();

/**
 * يكتب سطر شحن داخل ترانساكشن التأكيد (t = Transaction من Firestore).
 * يرجّع { id, created } — created=false معناها السطر موجود بالفعل (تكرار).
 */
async function writeCharge(t, data) {
  const firestore = db();
  const id = ledgerIdFor(data.providerKey, data.providerTxId) || firestore.collection(COLLECTION).doc().id;
  const ref = firestore.collection(COLLECTION).doc(id);
  const existing = await t.get(ref);
  if (existing.exists) return { id, created: false, entry: existing.data() };
  const now = admin.firestore.FieldValue.serverTimestamp();
  const entry = {
    uid: String(data.uid || ''),
    kind: String(data.kind || data.service || ''),
    service: String(data.service || data.kind || ''),
    refId: String(data.refId || ''),
    amount: round2(data.amount),
    currency: String(data.currency || 'EGP'),
    status: 'paid',
    providerKey: String(data.providerKey || 'paymob'),
    providerTxId: String(data.providerTxId || ''),
    orderNumber: String(data.orderNumber || ''),
    paymentId: String(data.paymentId || ''),
    method: String(data.method || ''),
    methodLabel: String(data.methodLabel || ''),
    source: String(data.source || ''),
    immutable: true,
    createdAt: now,
    paidAt: data.paidAt || now,
    meta: data.meta && typeof data.meta === 'object' ? data.meta : {},
  };
  t.set(ref, entry);
  return { id, created: true, entry };
}

/**
 * يكتب سطر استرداد داخل ترانساكشن: سطر جديد بقيمة سالبة + حالة refunded على السطر الأصلي.
 * refundTxId: رقم عملية الاسترداد عند المزوّد (لو موجود) — يمنع تكرار نفس الاسترداد.
 */
async function writeRefund(t, data) {
  const firestore = db();
  const originalId = String(data.originalId || '');
  if (!originalId) throw new Error('refund/ledger: originalId مطلوب');
  const origRef = firestore.collection(COLLECTION).doc(originalId);
  const origSnap = await t.get(origRef);
  if (!origSnap.exists) throw new Error('refund/ledger: السطر الأصلي غير موجود');
  const orig = origSnap.data() || {};
  const amount = round2(data.amount);
  if (!(amount > 0)) throw new Error('refund/ledger: مبلغ الاسترداد غير صحيح');
  if (amount > round2(orig.amount) + 0.001) throw new Error('refund/ledger: مبلغ الاسترداد أكبر من قيمة العملية');

  const id = data.providerTxId ? ledgerIdFor(data.providerKey || orig.providerKey, `refund_${data.providerTxId}`) : firestore.collection(COLLECTION).doc().id;
  const ref = firestore.collection(COLLECTION).doc(id);
  const existing = await t.get(ref);
  if (existing.exists) return { id, created: false, entry: existing.data() };

  const now = admin.firestore.FieldValue.serverTimestamp();
  const entry = {
    uid: String(orig.uid || data.uid || ''),
    kind: 'refund',
    service: String(orig.service || orig.kind || ''),
    refId: String(orig.refId || ''),
    amount: -Math.abs(amount),
    currency: String(orig.currency || 'EGP'),
    status: 'paid',
    providerKey: String(data.providerKey || orig.providerKey || ''),
    providerTxId: String(data.providerTxId || ''),
    orderNumber: String(orig.orderNumber || ''),
    paymentId: String(data.paymentId || orig.paymentId || ''),
    method: String(orig.method || ''),
    methodLabel: String(orig.methodLabel || ''),
    source: String(data.source || 'admin'),
    reason: String(data.reason || '').slice(0, 300),
    refundOf: originalId,
    immutable: true,
    createdAt: now,
    paidAt: now,
  };
  t.set(ref, entry);
  t.update(origRef, {
    status: 'refunded',
    refundedAt: now,
    refundedAmount: round2(Number(orig.refundedAmount || 0) + amount),
    lastRefundId: id,
  });
  return { id, created: true, entry };
}

/** سطور دفتر المستخدم (الأحدث أولًا). */
async function listForUser(uid, { limit = 100 } = {}) {
  // FIX(index-required): where(uid) + orderBy(createdAt) محتاج فهرس مركب مش موجود — بنرتّب في الكود.
  const cap = Math.min(300, Math.max(1, Number(limit) || 100));
  const snap = await db().collection(COLLECTION).where('uid', '==', String(uid)).limit(cap).get();
  const ms = (v) => (v && typeof v.toMillis === 'function' ? v.toMillis() : (typeof v === 'number' ? v : Date.parse(String(v || '')) || 0));
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => ms(b.createdAt) - ms(a.createdAt));
}

/** ملخّص للمستخدم: مدفوع، مسترد، الصافي. */
async function summarize(uid) {
  const rows = await listForUser(uid, { limit: 300 });
  let paid = 0; let refunded = 0;
  rows.forEach((r) => {
    const a = Number(r.amount) || 0;
    if (r.kind === 'refund') refunded += Math.abs(a);
    else if (r.status !== 'refunded') paid += a;
    else paid += Math.max(0, a - Math.abs(Number(r.refundedAmount || 0)));
  });
  return { paid: round2(paid), refunded: round2(refunded), net: round2(paid - refunded), count: rows.length };
}

/** قائمة إدارية بفلاتر (شاشة مراجعة العمليات). */
async function listAll({ uid, kind, status, providerKey, fromMs, toMs, limit = 100 } = {}) {
  let q = db().collection(COLLECTION);
  if (uid) q = q.where('uid', '==', String(uid));
  if (kind) q = q.where('kind', '==', String(kind));
  if (status) q = q.where('status', '==', String(status));
  if (providerKey) q = q.where('providerKey', '==', String(providerKey));
  q = q.orderBy('createdAt', 'desc');
  if (Number(fromMs)) q = q.where('createdAt', '>=', admin.firestore.Timestamp.fromMillis(Number(fromMs)));
  if (Number(toMs)) q = q.where('createdAt', '<=', admin.firestore.Timestamp.fromMillis(Number(toMs)));
  const snap = await q.limit(Math.min(500, Math.max(1, Number(limit) || 100))).get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

async function getEntry(id) {
  const snap = await db().collection(COLLECTION).doc(String(id)).get();
  return snap.exists ? { id: snap.id, ...snap.data() } : null;
}

module.exports = { COLLECTION, ledgerIdFor, writeCharge, writeRefund, listForUser, listAll, summarize, getEntry };
