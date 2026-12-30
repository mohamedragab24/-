'use strict';
/**
 * بند ٤٧ (لوحة التحكم): نظرة مالية موحّدة من الدفترين — مفيش أرقام محسوبة في الواجهة.
 * adminFinanceOverview → { payments: {settled, pending, total}, earnings: {settled, pending, total}, generatedAtMs }
 * المصادر: payments_ledger (الدفتر الموحّد) و payments (العمليات المعلّقة) و earnings_ledger (المستحقات).
 */
const { onCall, HttpsError } = require('./shim').https;
const admin = require('firebase-admin');

const db = admin.firestore();
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const PENDING_PAYMENT_STATUSES = ['pending', 'pending_verification', 'processing', 'created', 'new'];
const EARNINGS_SETTLED = ['available', 'settled', 'paid', 'paid_out', 'completed'];

async function sumCollection(col, limit = 5000) {
  const snap = await db.collection(col).limit(limit).get();
  return snap.docs.map((d) => d.data() || {});
}

exports.adminFinanceOverview = onCall(async (request) => {
  const uid = request?.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول');
  const me = (await db.collection('users').doc(uid).get()).data() || {};
  const isAdmin = me.isAdmin === true || me.role === 'admin' || request.auth.token?.admin === true;
  if (!isAdmin) throw new HttpsError('permission-denied', 'للأدمن فقط');

  const [ledger, payments, earnings] = await Promise.all([
    sumCollection('payments_ledger'),
    sumCollection('payments'),
    sumCollection('earnings_ledger'),
  ]);

  // المدفوعات: الدفتر هو المصدر (سطر الاسترداد سالب فبيخصم لوحده)
  let paySettled = 0;
  for (const row of ledger) {
    const st = String(row.status || 'paid').toLowerCase();
    if (st === 'refunded' || st === 'paid') paySettled += Number(row.amount || 0);
  }
  // المعلّق: عمليات لسه ما اتأكدتش في الدفتر
  let payPending = 0;
  for (const p of payments) {
    if (PENDING_PAYMENT_STATUSES.includes(String(p.status || '').toLowerCase())) payPending += Number(p.amount || p.total || 0);
  }

  // المستحقات
  let earnSettled = 0; let earnPending = 0;
  for (const row of earnings) {
    const st = String(row.status || '').toLowerCase();
    const amt = Number(row.amount || 0);
    if (EARNINGS_SETTLED.includes(st)) earnSettled += amt;
    else if (st !== 'cancelled' && st !== 'reversed') earnPending += amt;
  }

  // W-07: إجماليات الدفتر الثاني (المستحقات/الصرف/الاسترداد) — كلها من السيرفر
  const [ledgerRows, payouts, refunds] = await Promise.all([
    sumCollection('ledgerEntries'),
    sumCollection('payoutRequests', 2000),
    sumCollection('refundRequests', 2000),
  ]);
  let refundDue = 0; let held2 = 0; let avail = 0; let paidOut = 0;
  for (const row of ledgerRows) {
    const a = Number(row.amount || 0);
    if (String(row.kind) === 'refund_due') { refundDue += a; continue; }
    const st = String(row.status || '');
    if (st === 'pending') held2 += a;
    else if (st === 'available') avail += a;
    else if (st === 'paid_out' || st === 'settled') paidOut += a;
  }
  let payoutPending = 0; let payoutApproved = 0; let payoutPaid = 0;
  for (const r of payouts) {
    const a = Number(r.amount || 0); const st = String(r.status || '');
    if (st === 'requested' || st === 'pending') payoutPending += a;
    else if (st === 'approved') payoutApproved += a;
    else if (st === 'paid' || st === 'completed') payoutPaid += a;
  }
  let refundPending = 0;
  for (const r of refunds) if (String(r.status) === 'pending') refundPending += Number(r.amount || 0);

  return {
    payments: { settled: round2(paySettled), pending: round2(payPending), total: round2(paySettled + payPending) },
    ledger: {
      held: round2(held2), available: round2(avail), paidOut: round2(paidOut), refundDue: round2(refundDue),
      payouts: { pending: round2(payoutPending), approved: round2(payoutApproved), paid: round2(payoutPaid) },
      refundsPending: round2(refundPending),
    },
    earnings: { settled: round2(earnSettled), pending: round2(earnPending), total: round2(earnSettled + earnPending) },
    counts: { ledgerRows: ledger.length, paymentsRows: payments.length, earningsRows: earnings.length },
    generatedAtMs: Date.now(),
  };
});
