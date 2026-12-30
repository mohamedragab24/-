/**
 * رصيد المحفظة المتاح — **محسوب من الدفتر، مش مخزّن**.
 *
 * مصدر الحقيقة الوحيد هو `payments_ledger`:
 *   + سطور الشحن            kind = 'wallet_topup' وحالتها paid
 *   + أي رد بيرجع للرصيد     kind = 'refund' والوسيلة wallet
 *   − أي دفع من الرصيد       providerKey = 'wallet' (سطر مدين بيتكتب لحظة الدفع)
 * مفيش أي كتابة على `users.balance` ولا على `wallets` في أي مسار.
 */
const admin = require('firebase-admin');

const db = () => admin.firestore();
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const COLLECTION = 'payments_ledger';
const MAX_ROWS = 1000;

/** يحسب الرصيد من سطور الدفتر. */
function computeBalance(rows) {
  let credits = 0;
  let debits = 0;
  for (const r of Array.isArray(rows) ? rows : []) {
    const amount = Math.abs(Number(r.amount) || 0);
    if (!amount) continue;
    const kind = String(r.kind || '');
    const status = String(r.status || '');
    const provider = String(r.providerKey || '');
    if (kind === 'wallet_topup' && status === 'paid') { credits += amount; continue; }
    if (kind === 'refund' && String(r.method || '') === 'wallet') { credits += amount; continue; }
    if (provider === 'wallet' && kind !== 'refund') {
      if (status === 'refunded') continue;   // العملية اترجعت فمش مدين
      debits += amount;
    }
  }
  return round2(credits - debits);
}

/** سطور الدفتر للحساب (داخل transaction لو اتبعت t). */
async function ledgerRows(uid, t) {
  const q = db().collection(COLLECTION).where('uid', '==', String(uid)).limit(MAX_ROWS);
  const snap = t ? await t.get(q) : await q.get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

/** الرصيد المتاح للحساب. بترمي لو الدفتر مش موجود؟ لأ — بترجع 0. */
async function availableBalance(uid, t) {
  try {
    return computeBalance(await ledgerRows(uid, t));
  } catch (e) {
    console.error('wallet-balance failed:', e?.message || e);
    return 0;
  }
}

module.exports = { computeBalance, availableBalance, ledgerRows, COLLECTION };
