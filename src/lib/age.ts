/**
 * سن واحدة على المنصة كلها. الأعوام الكاملة من تاريخ الميلاد، مش فرق السنوات.
 * بيستخدمها تسجيل الويب (أ-٢) وصفحة البروفايل (أ-٣)، ونفس الرقم الثابت (504921600000)
 * مستخدم في قواعد Firestore في أ-٤.
 */
export const MIN_AGE_YEARS = 16;
export const MIN_AGE_MS = 16 * 365.25 * 24 * 60 * 60 * 1000; // 504921600000

export function ageInYears(birth: Date, now: Date = new Date()): number {
  let age = now.getFullYear() - birth.getFullYear();
  const m = now.getMonth() - birth.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < birth.getDate())) age--;
  return age;
}

export function isEligibleAge(birth: Date, now: Date = new Date()): boolean {
  if (Number.isNaN(birth.getTime())) return false;
  return ageInYears(birth, now) >= MIN_AGE_YEARS;
}
