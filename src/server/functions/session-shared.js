/**
 * أدوات مشتركة لبنود الجلسات والشكاوى والاسترداد (SHR-01…12 و31 و32).
 * مفيش أي رقم أو مدة ثابتة هنا: كل المدد بتُقرأ من settings/legal عبر legal-settings.js
 * (SHR-15: الأرقام المعروضة والتي تُحسب لازم تيجي من السيرفر ومن مصدر واحد).
 */
const admin = require('firebase-admin');
const { getLegal } = require('./legal-settings');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const toMs = (v) => {
  if (!v) return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'string') return Date.parse(v) || 0;
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (typeof v.seconds === 'number') return v.seconds * 1000;
  return 0;
};

async function isAdminUid(uid) {
  if (!uid) return false;
  const p = (await db.collection('users').doc(uid).get()).data() || {};
  return p.isAdmin === true || p.role === 'admin';
}

/** كل حسابات الإدارة (للإشعار الفوري عند فشل التسجيل أو تجاوز SLA استرداد). */
async function adminUids() {
  const out = new Set();
  try {
    const [a, b] = await Promise.all([
      db.collection('users').where('isAdmin', '==', true).limit(50).get(),
      db.collection('users').where('role', '==', 'admin').limit(50).get(),
    ]);
    for (const d of [...a.docs, ...b.docs]) out.add(d.id);
  } catch (e) { console.error('adminUids failed', e?.message || e); }
  return [...out];
}

/** إشعار داخل التطبيق (نفس شكل بقية المنصة: users/{uid}/notifications + notifications). */
async function notifyUser(uid, title, body, extra = {}, docId) {
  if (!uid) return '';
  const id = docId || db.collection('users').doc(uid).collection('notifications').doc().id;
  const data = { title, body, read: false, createdAt: FV.serverTimestamp(), ...extra };
  try {
    await db.collection('users').doc(uid).collection('notifications').doc(id).set(data, { merge: true });
    await db.collection('notifications').doc(`${uid}_${id}`).set({ ...data, userId: uid }, { merge: true });
  } catch (e) { console.error('notifyUser failed', uid, e?.message || e); }
  try { await require('./push').pushToUser(uid, title, body, { ...extra, notificationId: id }); } catch (_) {}
  return id;
}

/** إشعار فوري لكل الإدارة + صف في adminAlerts (يظهر في لوحة الإدارة كتنبيه يحتاج إجراء). */
async function alertAdmins(kind, title, body, extra = {}) {
  const ref = await db.collection('adminAlerts').add({
    kind, title, body, ...extra, read: false, createdAt: FV.serverTimestamp(), atMs: Date.now(),
  });
  const uids = await adminUids();
  await Promise.all(uids.map((u) => notifyUser(u, title, body, { type: 'admin_alert', alertId: ref.id, ...extra })));
  return ref.id;
}

/**
 * دفتر الحركات الموحّد (يستهلكه دفتر المدفوعات/المستحقات في SHR-16/17/43).
 * كل سطر مال لازم يمر من هنا: كسب محجوز/متحرر/ملغي، أو استرداد مستحق.
 * kind: earning_hold | earning_release | earning_void | refund_due
 */
async function addLedgerEntry(entry) {
  const doc = {
    kind: String(entry.kind || ''),
    source: String(entry.source || ''),        // session | course | group
    refId: String(entry.refId || ''),
    uid: String(entry.uid || ''),
    amount: round2(entry.amount),
    status: String(entry.status || 'pending'), // pending | available | paid_out | void
    method: String(entry.method || ''),
    note: String(entry.note || '').slice(0, 300),
    complaintId: String(entry.complaintId || ''),
    payoutId: String(entry.payoutId || ''),
    paymentId: String(entry.paymentId || ''),
    atMs: Date.now(),
    at: FV.serverTimestamp(),
  };
  const ref = await db.collection('ledgerEntries').add(doc);
  return ref.id;
}

/** قراءة الإعدادات القانونية (نسب ومدد) مع قيمة افتراضية آمنة. */
async function legal(force = false) {
  try { return await getLegal(db, force); } catch (e) { console.error('legal settings failed', e?.message || e); return {}; }
}

/** مرجع وقت انتهاء الجلسة: ended_at الرسمي على مستند الجلسة، وإلا سجل التسجيل، وإلا صفر. */
async function sessionEndedAtMs({ requestId, sessionId, groupId }) {
  if (requestId) {
    const r = (await db.collection('istifhams').doc(requestId).get()).data() || {};
    const t = toMs(r.ended_at) || Number(r.ended_at_ms || 0);
    if (t) return t;
    const rec = (await db.collection('sessionRecordings').doc(requestId).get()).data() || {};
    return toMs(rec.ended_at) || Number(rec.endedAtMs || 0) || 0;
  }
  if (sessionId) {
    const a = (await db.collection('sessions_archive').doc(`${groupId || ''}_${sessionId}`).get()).data() || {};
    const t = toMs(a.ended_at) || Number(a.endedAtMs || 0);
    if (t) return t;
    const l = (await db.collection('lectureRecordings').doc(sessionId).get()).data() || {};
    return toMs(l.ended_at) || Number(l.endedAtMs || 0) || 0;
  }
  return 0;
}

/** كتابة ended_at الرسمي (نفس اللحظة اللي بتقفل الجلسة) — idempotent. */
async function stampSessionEnded(requestId, whenMs = Date.now()) {
  const ref = db.collection('istifhams').doc(requestId);
  const cur = (await ref.get()).data() || {};
  if (toMs(cur.ended_at)) return toMs(cur.ended_at);
  await ref.set({ ended_at: admin.firestore.Timestamp.fromMillis(whenMs), ended_at_ms: whenMs }, { merge: true });
  return whenMs;
}

module.exports = {
  db, FV, DAY, HOUR, round2, toMs,
  isAdminUid, adminUids, notifyUser, alertAdmins, addLedgerEntry, legal,
  sessionEndedAtMs, stampSessionEnded,
};
