/**
 * WEB-22 — الـclaim هو مصدر الصلاحية.
 *
 * `syncAdminClaims` بيمشي على كل حسابات الـAuth ويظبط الـclaims:
 *   - الماستر (قائمة master-admins.js أو MASTER_UID) → { admin: true, master: true }
 *   - أدمن كامل (users.isAdmin === true أو role === 'admin') ومش موظف → { admin: true }
 *   - موظف بصلاحيات محدودة (isStaff === true) → { staff: true } بدون admin
 *   - أي حد تاني → تتشال منه أي claim إدارية
 *
 * بتتشغل يدويًا مرة قبل نشر القواعد الجديدة (ونشر القواعد ممنوع قبل نجاحها).
 * الحساب اللي شغّالها مايتغيّرش عنه حاجة غير لو كان مستحقًا.
 */
const { onCall, HttpsError } = require('./shim').https;
const admin = require('firebase-admin');
const { MASTER_EMAILS, MASTER_UID, isMaster } = require('./master-admins');

const db = admin.firestore();

const isOwnerReq = (request) => {
  const a = request.auth;
  if (!a?.uid) return false;
  if (a.token?.staff === true) return false;
  return isMaster(a.uid, a.token?.email);
};

const sameClaims = (a = {}, b = {}) => {
  const keys = ['admin', 'master', 'staff'];
  return keys.every((k) => Boolean(a?.[k]) === Boolean(b?.[k]));
};

exports.syncAdminClaims = onCall(async (request) => {
  if (!isOwnerReq(request)) throw new HttpsError('permission-denied', 'مزامنة الصلاحيات للمالك فقط');
  const dryRun = request.data?.dryRun === true;

  const masterSet = new Set(MASTER_EMAILS.map((e) => String(e).toLowerCase()));
  const report = { scanned: 0, masters: 0, admins: 0, staff: 0, cleared: 0, unchanged: 0, changed: [], dryRun };

  let pageToken;
  do {
    const page = await admin.auth().listUsers(1000, pageToken);
    for (const user of page.users) {
      report.scanned++;
      const email = String(user.email || '').toLowerCase();
      const uid = user.uid;
      const isMasterUser = uid === MASTER_UID || masterSet.has(email) || isMaster(uid, email);

      let doc = {};
      try { doc = (await db.collection('users').doc(uid).get()).data() || {}; } catch (_) {}

      let desired;
      if (isMasterUser) { desired = { admin: true, master: true }; report.masters++; }
      else if (doc.isStaff === true) { desired = { staff: true }; report.staff++; }
      else if (doc.isAdmin === true || doc.role === 'admin') { desired = { admin: true }; report.admins++; }
      else { desired = {}; }

      const current = user.customClaims || {};
      if (sameClaims(current, desired)) { report.unchanged++; continue; }

      // نبني الـclaims الجديدة على القديمة مع تصفير المفاتيح الإدارية
      const next = { ...current };
      delete next.admin; delete next.master; delete next.staff;
      Object.assign(next, desired);

      report.changed.push({
        uid,
        email,
        role: isMasterUser ? 'master' : (doc.isStaff === true ? 'staff' : (desired.admin ? 'admin' : 'cleared')),
      });

      if (!dryRun) {
        try {
          await admin.auth().setCustomUserClaims(uid, next);
          if (desired.admin) await db.collection('users').doc(uid).set({ isAdmin: true }, { merge: true }).catch(() => {});
        } catch (e) {
          report.changed[report.changed.length - 1].error = String(e?.message || e).slice(0, 160);
        }
      }
      if (!Object.keys(desired).length) report.cleared++;
    }
    pageToken = page.pageToken;
  } while (pageToken);

  if (!dryRun) {
    await db.collection('adminLogs').add({
      action: 'sync_admin_claims',
      adminUid: request.auth.uid,
      counts: { scanned: report.scanned, masters: report.masters, admins: report.admins, staff: report.staff, cleared: report.cleared },
      timestamp: admin.firestore.FieldValue.serverTimestamp(),
    }).catch(() => {});
  }

  return { ok: true, ...report, changed: report.changed.slice(0, 200) };
});

/** حالة الـclaims للحساب الحالي (للواجهة: من غير قراءة مستند المستخدم) */
exports.getMyClaims = onCall(async (request) => {
  const t = request.auth?.token || {};
  return {
    ok: true,
    admin: t.admin === true,
    master: t.master === true,
    staff: t.staff === true,
    email: t.email || '',
    uid: request.auth?.uid || '',
  };
});
