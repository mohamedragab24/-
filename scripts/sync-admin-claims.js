/**
 * مزامنة claims الأدمنة — نسخة سكربت للسيرفر (نفس منطق syncAdminClaims في
 * src/server/functions/admin-claims.js بالحرف).
 *
 * الاستخدام:
 *   FIREBASE_SERVICE_ACCOUNT='<json>' node scripts/sync-admin-claims.js            # dryRun (افتراضي)
 *   FIREBASE_SERVICE_ACCOUNT='<json>' node scripts/sync-admin-claims.js --apply    # تنفيذ فعلي
 *
 * ملاحظات:
 *  - الافتراضي dryRun: مفيش أي كتابة على Auth ولا Firestore.
 *  - المخرجات مقنّعة (إيميل مقتطع + أول ٦ حروف من uid) لأن الريبو عام وlogs الـActions ظاهرة للكل.
 *  - منطق القرار: ماستر (uid أو إيميل من master-admins.js) ⇒ {admin,master} | موظف ⇒ {staff}
 *    | isAdmin/role=admin ⇒ {admin} | غير كده ⇒ تتشال منه أي claim إدارية.
 */
const admin = require('firebase-admin');
const { MASTER_EMAILS, MASTER_UID, isMaster } = require('../src/server/functions/master-admins');

const APPLY = process.argv.includes('--apply');

const raw = process.env.FIREBASE_SERVICE_ACCOUNT || process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
if (!raw) {
  console.error('FIREBASE_SERVICE_ACCOUNT / FIREBASE_SERVICE_ACCOUNT_JSON مش موجود في البيئة');
  process.exit(2);
}

let creds;
try {
  creds = JSON.parse(raw);
} catch (e) {
  console.error('قيمة الـservice account مش JSON صالح');
  process.exit(2);
}

admin.initializeApp({ credential: admin.credential.cert(creds) });
const db = admin.firestore();

const mask = (email) => {
  const s = String(email || '');
  const at = s.indexOf('@');
  if (at <= 0) return '(بلا إيميل)';
  return s.slice(0, 2) + '***' + s.slice(at);
};
const short = (uid) => String(uid || '').slice(0, 6) + '…';

const sameClaims = (a = {}, b = {}) =>
  ['admin', 'master', 'staff'].every((k) => Boolean(a?.[k]) === Boolean(b?.[k]));

(async () => {
  const masterSet = new Set(MASTER_EMAILS.map((e) => String(e).toLowerCase()));
  const report = { scanned: 0, masters: 0, admins: 0, staff: 0, cleared: 0, unchanged: 0, changed: [], dryRun: !APPLY };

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

      const next = { ...current };
      delete next.admin; delete next.master; delete next.staff;
      Object.assign(next, desired);

      const role = isMasterUser ? 'master' : (doc.isStaff === true ? 'staff' : (desired.admin ? 'admin' : 'cleared'));
      const entry = { uid: short(uid), email: mask(email), role, was: Object.keys(current).filter((k) => ['admin', 'master', 'staff'].includes(k) && current[k]).join('+') || 'none' };

      if (APPLY) {
        try {
          await admin.auth().setCustomUserClaims(uid, next);
          if (desired.admin) await db.collection('users').doc(uid).set({ isAdmin: true }, { merge: true }).catch(() => {});
        } catch (e) {
          entry.error = String(e?.message || e).slice(0, 120);
        }
      }
      if (!Object.keys(desired).length) report.cleared++;
      report.changed.push(entry);
    }
    pageToken = page.pageToken;
  } while (pageToken);

  if (APPLY) {
    await db.collection('adminLogs').add({
      action: 'sync_admin_claims',
      adminUid: 'ci-script',
      counts: { scanned: report.scanned, masters: report.masters, admins: report.admins, staff: report.staff, cleared: report.cleared },
      timestamp: admin.firestore.FieldValue.serverTimestamp(),
    }).catch(() => {});
  }

  console.log('=== syncAdminClaims ' + (APPLY ? 'APPLY' : 'DRY RUN') + ' ===');
  console.log(JSON.stringify({ scanned: report.scanned, masters: report.masters, admins: report.admins, staff: report.staff, cleared: report.cleared, unchanged: report.unchanged, toChange: report.changed.length }, null, 2));
  console.log('--- الحسابات اللي هتتغير (مقنّعة) ---');
  for (const c of report.changed) console.log(`${c.role.padEnd(8)} ${c.was.padEnd(12)} -> ${c.email}  uid=${c.uid}${c.error ? '  ERROR: ' + c.error : ''}`);
  process.exit(0);
})().catch((e) => {
  console.error('فشل السكربت:', String(e?.message || e));
  process.exit(1);
});
