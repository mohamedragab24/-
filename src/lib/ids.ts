/**
 * حماية المعرّفات على الواجهة (P0): أي id جاي من رابط أو حالة عميل لازم يتحقق
 * قبل ما يتبعت للسيرفر. السبب: `String(undefined)` = النص "undefined" وده اللي
 * أنتج مستند `istifhams/undefined` التالف.
 */
const JUNK = new Set([
  "undefined", "null", "nan", "infinity", "false", "true", "[object object]",
  "none", "nil", "n/a", "na", "{}", "[]",
]);

export function isPlausibleId(v: unknown): boolean {
  if (typeof v !== "string") return false;
  const s = v.trim();
  if (!s || s.length > 200) return false;
  if (JUNK.has(s.toLowerCase())) return false;
  if (/\s/.test(s)) return false;
  if (s.includes("/")) return false;
  if (s === "." || s === "..") return false;
  return true;
}

/** يرجّع النص المنظّف لو سليم، وإلا سلسلة فاضية (عشان الكود يتصرف كأن الـid مش موجود). */
export function cleanId(v: unknown): string {
  const s = typeof v === "string" ? v.trim() : "";
  return isPlausibleId(s) ? s : "";
}
