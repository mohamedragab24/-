/**
 * المصدر الوحيد لقائمة الماستر أدمن (WEB-17 / WEB-19).
 * أي كود سيرفر محتاج يعرف هل الحساب ماستر: يستورد من هنا فقط.
 * القائمة معتمدة من قرار حسن 28 ديسمبر 2026 (7 حسابات).
 * ملاحظة: مشروع التطبيقات (أندرويد/ويندوز) مسؤول عن الجزء الخاص به.
 */
const MASTER_EMAILS = Object.freeze([
  // قرار ٢ يناير ٢٠٢٧: حساب محمد رجب (مالك المنصة) اتضاف للقائمة بعد ما اتشالت مقارنة الإيميل من الدوال
  'mohamedragabewiess@gmail.com',
  'mohamed.cto@fahemt.online',
  'hassan.ceo@fahemt.online',
  'mohamed76y@gmail.com',
  'hassanahmed200118@gmail.com',
  'dr.hassanahmed.fahemtmanager1@gmail.com',
  'mohamjedminijd2006@gmail.com',
  'mohamedmini2006@gmail.com',
]);

// حساب المالك الأساسي (نفس القيمة المستخدمة في staff-admin)
const MASTER_UID = 'ee87e6bwIbaSb5JoVLl4dcrHAjn2';

const norm = (email) => String(email || '').trim().toLowerCase();

const isMasterEmail = (email) => MASTER_EMAILS.includes(norm(email));

const isMasterUid = (uid) => String(uid || '') === MASTER_UID;

/** ماستر عبر uid أو إيميل (للاستخدام في الدوال السحابية) */
const isMaster = (uid, email) => isMasterUid(uid) || isMasterEmail(email);

/** ماستر من توكن الطلب، مع احترام استثناء الموظف */
const isMasterRequest = (request) => {
  const a = request?.auth;
  if (!a?.uid) return false;
  if (a.token?.staff === true) return false;
  return isMaster(a.uid, a.token?.email);
};

module.exports = { MASTER_EMAILS, MASTER_UID, isMasterEmail, isMasterUid, isMaster, isMasterRequest };
