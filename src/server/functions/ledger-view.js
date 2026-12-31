/**
 * SHR-14 · SHR-16 · SHR-17 · SHR-20 · SHR-43 — دفترا المستخدم: «مدفوعاتي» و«مستحقاتي».
 *
 * القاعدة: مفيش رصيد مخزّن (SHR-18/41). كل الأرقام بتتحسب على السيرفر من الدفاتر نفسها،
 * والواجهة بتعرضهم بس — مفيش أي جمع في المتصفح.
 *
 * مصادر القراءة (كلها موجودة بالفعل، مفيش كوليكشن جديد ومفيش ترحيل):
 *  - payments_ledger   ← طبقة الدفع (src/server/payments/ledger.js): سطر لكل عملية مؤكدة، وحالة refunded على الأصل.
 *  - payments          ← العمليات المعلّقة (pending_verification / دفع خارجي مستني مطابقة).
 *  - sessionEarnings   ← حصص الجلسات (محجوز/متاح) من وكيل الجلسات (session-money.js).
 *  - ledgerEntries     ← حصص الكورسات والاسترداد المستحق والمطالبات (session-shared.addLedgerEntry).
 *  - payoutRequests    ← طلبات السحب (الحساب مقنّع: آخر ٤ أرقام).
 *
 * الأمان (SHR-21): الدالة بتقرا للحساب اللي في التوكن بس، وبترفض أي uid جاي في الريكوست،
 * ومابترجّعش أي حقل إداري (اسم الأدمن، adminUid، روابط الإيصالات).
 */
const { onCall, HttpsError } = require('./shim').https;
const admin = require('firebase-admin');

const db = () => admin.firestore();
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const toMs = (v) => {
  if (!v) return 0;
  if (typeof v === 'number') return v;
  if (typeof v?.toMillis === 'function') return v.toMillis();
  if (v instanceof Date) return v.getTime();
  const n = Date.parse(String(v));
  return Number.isFinite(n) ? n : 0;
};

const PAYMENT_KIND_LABELS = {
  istifham: 'جلسة',
  session: 'جلسة',
  course: 'كورس',
  group_plan: 'اشتراك مجموعة',
  group_tier: 'ترقية شريحة',
  group_students: 'طالب إضافي',
  group_storage_addon: 'إضافة مساحة',
  group: 'اشتراك مجموعة',
  refund: 'استرداد',
};
const EARNING_KIND_LABELS = {
  istifham_share: 'حصة جلسة',
  session_share: 'حصة جلسة',
  course_share: 'حصة كورس',
  refund_due: 'استرداد مستحق',
  claim: 'مطالبة',
  compensation: 'تعويض',
};
const PAYMENT_STATE_LABELS = { paid: 'خالصة', pending: 'معلقة', refunded: 'مستردة' };
const EARNING_STATE_LABELS = { held: 'محجوز', available: 'متاح', paid_out: 'مصروف', claim: 'مطالبة' };
const WITHDRAWAL_STATE_LABELS = { pending: 'معلقة', requested: 'معلقة', approved: 'موافق عليها', completed: 'تم الصرف', paid: 'تم الصرف', rejected: 'مرفوضة' };

const PENDING_PAYMENT_STATUSES = ['pending', 'pending_verification', 'awaiting_verification', 'awaiting_transfer', 'processing'];

/** يقنّع رقم الحساب/الآيبان: آخر ٤ أرقام بس. */
function maskAccount(value) {
  const s = String(value || '').replace(/\s+/g, '');
  if (!s) return '';
  const digits = s.replace(/[^0-9A-Za-z]/g, '');
  const tail = digits.slice(-4);
  return tail ? `•••• ${tail}` : '';
}

async function safe(promise, fallback, label) {
  try { return await promise; } catch (e) {
    console.error(`ledger-view(${label}) failed:`, e?.message || e);
    return fallback;
  }
}

function requireUid(request) {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  const asked = String(request.data?.uid || request.data?.userId || '').trim();
  if (asked && asked !== uid) throw new HttpsError('permission-denied', 'مش مسموح تقرا دفتر حساب تاني');
  return uid;
}

/* ------------------------------ المدفوعات ------------------------------ */

/** رصيد المحفظة المتاح — محسوب من الدفتر (مفيش حقل مخزّن). */
async function walletBalance(uid) {
  return safe(require('./wallet-balance').availableBalance(uid), 0, 'wallet-balance');
}

async function readPaymentLedger(uid) {
  return safe((async () => {
    const snap = await db().collection('payments_ledger').where('uid', '==', uid).limit(500).get();
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  })(), [], 'payments_ledger');
}

async function readPendingPayments(uid) {
  return safe((async () => {
    const snap = await db().collection('payments').where('uid', '==', uid).limit(300).get();
    return snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((p) => PENDING_PAYMENT_STATUSES.includes(String(p.status || '').toLowerCase()));
  })(), [], 'payments');
}

function paymentItem(row) {
  const kind = String(row.kind || row.service || row.type || '');
  const status = String(row.status || '').toLowerCase();
  return {
    id: String(row.id || ''),
    kind,
    kindLabel: PAYMENT_KIND_LABELS[kind] || 'عملية',
    reference: String(row.orderNumber || row.reference || row.refId || ''),
    refId: String(row.refId || ''),
    amount: round2(row.amount),
    currency: String(row.currency || 'EGP'),
    status,
    stateLabel: PAYMENT_STATE_LABELS[status === 'refunded' ? 'refunded' : (PENDING_PAYMENT_STATUSES.includes(status) ? 'pending' : 'paid')],
    providerKey: String(row.providerKey || ''),
    providerTxId: String(row.providerTxId || ''),
    method: String(row.method || row.paymentMethod || ''),
    methodLabel: String(row.methodLabel || row.paymentMethodName || ''),
    createdAtMs: toMs(row.createdAt) || toMs(row.createdAtMs) || 0,
    paidAtMs: toMs(row.paidAt) || toMs(row.paidAtMs) || 0,
    refundOf: String(row.refundOf || ''),
  };
}

async function buildPayments(uid) {
  const [ledgerRows, pendingRows] = await Promise.all([readPaymentLedger(uid), readPendingPayments(uid)]);
  const settled = [];
  const pending = [];
  const refunded = [];

  ledgerRows.forEach((row) => {
    const item = paymentItem(row);
    const status = item.status;
    if (item.kind === 'refund' || status === 'refunded') { refunded.push(item); return; }
    if (PENDING_PAYMENT_STATUSES.includes(status)) { pending.push(item); return; }
    if (status === 'paid' || status === 'completed' || status === 'settled') { settled.push(item); return; }
    // rejected/expired/failed: مش عملية دفع — مش بتتحسب في أي إجمالي ومش بتتعرض في الدفتر
  });

  // عمليات لسه بتتأكد: موجودة في payments ومش لسه اتكتب لها سطر في payments_ledger
  const ledgerKeys = new Set(ledgerRows.map((r) => String(r.paymentId || r.id || '')));
  pendingRows.forEach((row) => {
    if (ledgerKeys.has(String(row.id || ''))) return;
    pending.push(paymentItem(row));
  });

  const byNewest = (a, b) => (b.paidAtMs || b.createdAtMs) - (a.paidAtMs || a.createdAtMs);
  settled.sort(byNewest); pending.sort(byNewest); refunded.sort(byNewest);

  return {
    settled: { items: settled, total: round2(settled.reduce((a, r) => a + r.amount, 0)) },
    pending: { items: pending, total: round2(pending.reduce((a, r) => a + r.amount, 0)) },
    refunded: { items: refunded, total: round2(refunded.reduce((a, r) => a + Math.abs(r.amount), 0)) },
  };
}

/* ------------------------------ المستحقات ------------------------------ */

async function readSessionEarnings(uid) {
  return safe((async () => {
    const snap = await db().collection('sessionEarnings').where('uid', '==', uid).limit(500).get();
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  })(), [], 'sessionEarnings');
}

async function readLedgerEntries(uid) {
  return safe((async () => {
    const snap = await db().collection('ledgerEntries').where('uid', '==', uid).limit(500).get();
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  })(), [], 'ledgerEntries');
}

async function readMyPayouts(uid) {
  return safe((async () => {
    const snap = await db().collection('payoutRequests').where('userId', '==', uid).limit(200).get();
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  })(), [], 'payoutRequests');
}

function earningItem(row, kind) {
  const state = String(row.state || row.status || '').toLowerCase();
  const normalized = state === 'settled' ? 'available' : state;
  return {
    id: String(row.id || ''),
    kind,
    kindLabel: EARNING_KIND_LABELS[kind] || 'مستحق',
    refId: String(row.refId || row.requestId || ''),
    title: String(row.title || row.note || ''),
    amount: round2(row.amount),
    currency: 'EGP',
    state: normalized,
    stateLabel: EARNING_STATE_LABELS[normalized] || 'محجوز',
    holdUntilMs: Number(row.releaseAtMs || row.holdUntilMs || 0) || 0,
    payoutId: String(row.payoutId || ''),
    createdAtMs: Number(row.heldAtMs || row.atMs || 0) || toMs(row.at),
    settledAtMs: Number(row.releasedAtMs || row.settledAtMs || 0) || 0,
  };
}

async function buildEarnings(uid) {
  const [sessionRows, ledgerRows, payoutRows] = await Promise.all([readSessionEarnings(uid), readLedgerEntries(uid), readMyPayouts(uid)]);
  const paidPayouts = new Set(payoutRows.filter((p) => ['completed', 'paid'].includes(String(p.status || '').toLowerCase())).map((p) => String(p.id)));
  const settled = [];
  const pending = [];

  sessionRows.forEach((row) => {
    const item = earningItem({ ...row, kind: 'istifham_share' }, 'istifham_share');
    if (item.state === 'void') return;                        // ملغي — مش مستحق ولا محجوز
    if (item.state === 'held') { pending.push(item); return; }
    if (item.state === 'available' || item.state === 'paid_out') {
      if (item.state !== 'paid_out' && item.payoutId && paidPayouts.has(item.payoutId)) item.state = 'paid_out';
      item.stateLabel = EARNING_STATE_LABELS[item.state] || item.stateLabel;
      settled.push(item);
    }
  });

  ledgerRows.forEach((row) => {
    const kind = String(row.kind || '');
    if (!kind || kind.startsWith('earning_')) return;         // سطور أحداث الحصة بتتقرا من sessionEarnings
    if (String(row.uid || '') !== uid) return;
    const item = earningItem(row, kind);
    if (item.state === 'void') return;
    if (kind === 'claim') { pending.push(item); return; }     // مطالبة مفتوحة تفضل في المعلّق
    if (item.state === 'held' || item.state === 'pending') { pending.push(item); return; }
    if (item.state === 'available' || item.state === 'paid_out') {
      if (item.state !== 'paid_out' && item.payoutId && paidPayouts.has(item.payoutId)) item.state = 'paid_out';
      item.stateLabel = EARNING_STATE_LABELS[item.state] || item.stateLabel;
      settled.push(item);
    }
  });

  const byNewest = (a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0);
  settled.sort(byNewest); pending.sort(byNewest);
  return {
    settled: { items: settled, total: round2(settled.reduce((a, r) => a + r.amount, 0)) },
    pending: { items: pending, total: round2(pending.reduce((a, r) => a + r.amount, 0)) },
  };
}

/* ------------------------------ السحوبات ------------------------------ */

function withdrawalItem(row) {
  const raw = String(row.status || '').toLowerCase();
  const status = raw === 'pending' || raw === 'requested' ? 'pending' : raw;
  return {
    id: String(row.id || ''),
    amount: round2(row.amount),
    status,
    statusLabel: WITHDRAWAL_STATE_LABELS[status] || WITHDRAWAL_STATE_LABELS[raw] || 'معلقة',
    method: String(row.method || ''),
    accountMasked: maskAccount(row.transferTarget || row.phoneNumber || row.accountNumber || ''),
    bankName: String(row.bankName || ''),
    requestedAtMs: toMs(row.timestamp) || Number(row.requestedAtMs || 0) || 0,
    approvedAtMs: Number(row.approvedAtMs || 0) || 0,
    paidAtMs: Number(row.paidAtMs || 0) || toMs(row.completedAt) || 0,
    rejectionReason: String(row.rejectionReason || ''),
  };
}

async function buildWithdrawals(uid) {
  const rows = await readMyPayouts(uid);
  return rows.map(withdrawalItem).sort((a, b) => (b.requestedAtMs || 0) - (a.requestedAtMs || 0));
}

/* ------------------------------ الدوال ------------------------------ */

/** SHR-43: {payments:{settled,pending,refunded}, earnings:{settled,pending}, withdrawals} — للحساب اللي في التوكن بس. */
exports.getMyLedgers = onCall(async (request) => {
  const uid = requireUid(request);
  const [payments, earnings, withdrawals, balance] = await Promise.all([buildPayments(uid), buildEarnings(uid), buildWithdrawals(uid), walletBalance(uid)]);
  // إجماليات لكل حالة — الواجهة مش بتجمع في المتصفح
  const bucket = (items) => ({ items, total: round2(items.reduce((a, r) => a + Number(r.amount || 0), 0)) });
  const earnItems = [...earnings.settled.items, ...earnings.pending.items];
  const g = { held: [], available: [], paid_out: [], claim: [] };
  for (const it of earnItems) {
    const st = String(it.state || '');
    if (st === 'claim') g.claim.push(it);
    else if (st === 'paid_out') g.paid_out.push(it);
    else if (st === 'available' || st === 'settled') g.available.push(it);
    else g.held.push(it);
  }
  const payItems = [...payments.settled.items, ...payments.pending.items, ...payments.refunded.items];
  return {
    ok: true, currency: 'EGP', wallet: { balance, currency: 'EGP' },
    payments: {
      ...payments,
      byState: {
        pending: bucket(payments.pending.items),
        settled: bucket(payments.settled.items),
        refunded: bucket(payments.refunded.items),
        rejected: bucket(payItems.filter((i) => String(i.state || i.status || '') === 'rejected')),
      },
    },
    earnings: {
      ...earnings,
      byState: { held: bucket(g.held), available: bucket(g.available), paid_out: bucket(g.paid_out), claim: bucket(g.claim) },
    },
    withdrawals,
  };
});

/** العقد القديم: قوايم مسطّحة {payments, earnings, withdrawals} — نفس البيانات بنفس الحساب. */
exports.getMyLedger = onCall(async (request) => {
  const uid = requireUid(request);
  const [payments, earnings, withdrawals, balance] = await Promise.all([buildPayments(uid), buildEarnings(uid), buildWithdrawals(uid), walletBalance(uid)]);
  return {
    ok: true,
    currency: 'EGP',
    wallet: { balance, currency: 'EGP' },
    payments: [...payments.settled.items, ...payments.pending.items, ...payments.refunded.items],
    earnings: [...earnings.settled.items, ...earnings.pending.items],
    withdrawals,
    totals: {
      payments: { settled: payments.settled.total, pending: payments.pending.total, refunded: payments.refunded.total },
      earnings: { settled: earnings.settled.total, pending: earnings.pending.total },
    },
  };
});

exports._ledgerView = { maskAccount, buildPayments, buildEarnings, buildWithdrawals };
