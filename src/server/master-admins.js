/**
 * #42 — قائمة الماستر أدمن في مكان واحد.
 *
 * كانت مكتوبة بأيد في ١١ ملف واجهة و٣ ملفات سيرفر، وفيها إيميل غلط (mohamedmin2006@gamil.com)
 * فالحساب التالت مكانش بيتعرف عليه في أي مكان. الملف ده هو المصدر الوحيد.
 *
 * الاستخدام في الواجهة:  import { MASTER_ADMIN_EMAILS, isMasterAdminEmail } from "@/server/master-admins";
 * وفي السيرفر:           const { MASTER_ADMIN_EMAILS } = require('./master-admins');
 */
const MASTER_ADMIN_EMAILS = Object.freeze([
  'mohamed76y@gmail.com',
  'mohamjedminijd2006@gmail.com',
  'mohamedmini2006@gmail.com',
]);

const MASTER_ADMIN_UIDS = Object.freeze([
  'ee87e6bwIbaSb5JoVLl4dcrHAjn2',
]);

const norm = (e) => String(e || '').trim().toLowerCase();

/** هل الإيميل ده ماستر أدمن؟ (مقارنة بدون حساسية لحالة الحروف ولا مسافات) */
function isMasterAdminEmail(email) {
  const v = norm(email);
  return !!v && MASTER_ADMIN_EMAILS.includes(v);
}

/** هل الـuid ده ماستر أدمن؟ */
function isMasterAdminUid(uid) {
  return !!uid && MASTER_ADMIN_UIDS.includes(String(uid));
}

module.exports = { MASTER_ADMIN_EMAILS, MASTER_ADMIN_UIDS, isMasterAdminEmail, isMasterAdminUid };
