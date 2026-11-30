// قائمة الدول مرتبة أبجدياً بالعربية مع الأعلام وأطوال الأرقام وتنسيقات البداية
export interface CountryInfo {
  code: string;
  name: string;
  flag: string;
  length: number;
  start: string[];
  iso: string;
}

export const COUNTRIES: CountryInfo[] = [
  { code: "962", name: "الأردن", flag: "🇯🇴", length: 9, start: ["7"], iso: "JO" },
  { code: "971", name: "الإمارات", flag: "🇦🇪", length: 9, start: ["5"], iso: "AE" },
  { code: "973", name: "البحرين", flag: "🇧🇭", length: 8, start: ["3", "6"], iso: "BH" },
  { code: "213", name: "الجزائر", flag: "🇩🇿", length: 9, start: ["5", "6", "7"], iso: "DZ" },
  { code: "249", name: "السودان", flag: "🇸🇩", length: 9, start: ["9", "1"], iso: "SD" },
  { code: "966", name: "السعودية", flag: "🇸🇦", length: 9, start: ["5"], iso: "SA" },
  { code: "252", name: "الصومال", flag: "🇸🇴", length: 9, start: [], iso: "SO" },
  { code: "964", name: "العراق", flag: "🇮🇶", length: 10, start: ["7"], iso: "IQ" },
  { code: "965", name: "الكويت", flag: "🇰🇼", length: 8, start: ["5", "6", "9"], iso: "KW" },
  { code: "212", name: "المغرب", flag: "🇲🇦", length: 9, start: ["6", "7"], iso: "MA" },
  { code: "967", name: "اليمن", flag: "🇾🇪", length: 9, start: ["7"], iso: "YE" },
  { code: "216", name: "تونس", flag: "🇹🇳", length: 8, start: ["2", "4", "5", "9"], iso: "TN" },
  { code: "269", name: "جزر القمر", flag: "🇰🇲", length: 7, start: [], iso: "KM" },
  { code: "253", name: "جيبوتي", flag: "🇩🇯", length: 8, start: [], iso: "DJ" },
  { code: "963", name: "سوريا", flag: "🇸🇾", length: 9, start: ["9"], iso: "SY" },
  { code: "968", name: "عمان", flag: "🇴🇲", length: 8, start: ["7", "9"], iso: "OM" },
  { code: "970", name: "فلسطين", flag: "🇵🇸", length: 9, start: ["5"], iso: "PS" },
  { code: "974", name: "قطر", flag: "🇶🇦", length: 8, start: ["3", "5", "6", "7"], iso: "QA" },
  { code: "961", name: "لبنان", flag: "🇱🇧", length: 8, start: ["3", "7", "8"], iso: "LB" },
  { code: "218", name: "ليبيا", flag: "🇱🇾", length: 9, start: ["9"], iso: "LY" },
  { code: "20", name: "مصر", flag: "🇪🇬", length: 10, start: ["10", "11", "12", "15"], iso: "EG" },
  { code: "222", name: "موريتانيا", flag: "🇲🇷", length: 8, start: ["2", "3", "4"], iso: "MR" },
  { code: "1", name: "أمريكا", flag: "🇺🇸", length: 10, start: [], iso: "US" },
  { code: "44", name: "بريطانيا", flag: "🇬🇧", length: 10, start: [], iso: "GB" },
  { code: "90", name: "تركيا", flag: "🇹🇷", length: 10, start: ["5"], iso: "TR" },
  { code: "33", name: "فرنسا", flag: "🇫🇷", length: 9, start: ["6", "7"], iso: "FR" },
  { code: "49", name: "ألمانيا", flag: "🇩🇪", length: 11, start: ["1"], iso: "DE" },
].sort((a, b) => a.name.localeCompare(b.name, 'ar'));

export const DEFAULT_COUNTRY_CODE = "20";

export function getCountry(code: string): CountryInfo | undefined {
  return COUNTRIES.find((c) => c.code === code);
}

/** تفكيك رقم دولي كامل (أرقام فقط بدون +) لكود دولة + رقم محلي، بشرط طول صحيح */
export function splitFullPhone(fullDigits: string): { code: string; local: string } | null {
  let digits = String(fullDigits || "").replace(/\D/g, "");
  if (!digits) return null;
  if (digits.startsWith("00")) digits = digits.slice(2);
  const byLen = [...COUNTRIES].sort((a, b) => b.code.length - a.code.length);
  for (const c of byLen) {
    if (!digits.startsWith(c.code)) continue;
    let local = digits.slice(c.code.length);
    while (local.length > c.length && local.startsWith("0")) local = local.slice(1);
    if (local.length === c.length) return { code: c.code, local };
  }
  // أرقام مصر المخزنة قديمًا: 010xxxxxxxx أو 10xxxxxxxx
  if (digits.startsWith("0")) {
    const local = digits.replace(/^0+/, "");
    if (local.length === 10 && local.startsWith("1")) return { code: DEFAULT_COUNTRY_CODE, local };
  }
  if (digits.length === 10 && digits.startsWith("1")) return { code: DEFAULT_COUNTRY_CODE, local };
  return null;
}

/** تطبيع إدخال الرقم المحلي أثناء الكتابة أو اللصق: يقبل لصق الرقم الدولي كاملًا ويحدد الدولة تلقائيًا */
export function normalizePhoneInput(currentCode: string, raw: string): { code: string; local: string } {
  let digits = String(raw || "").replace(/\D/g, "");
  const full = splitFullPhone(digits);
  if (full) return full;
  const country = getCountry(currentCode);
  if (country) {
    while (digits.length > country.length && digits.startsWith("0")) digits = digits.slice(1);
    if (digits.length > country.length) digits = digits.slice(0, country.length);
  }
  return { code: currentCode, local: digits };
}

export function validatePhone(code: string, num: string): { valid: boolean; msg: string } {
  const country = getCountry(code);
  if (!country) return { valid: false, msg: "يرجى اختيار الدولة" };

  if (num.length !== country.length) {
    return {
      valid: false,
      msg: `في ${country.name}، يجب أن يتكون الرقم من ${country.length} أرقام بالضبط (بدون صفر البداية).`
    };
  }

  if (country.start.length > 0) {
    const matchesStart = country.start.some((prefix) => num.startsWith(prefix));
    if (!matchesStart) {
      return {
        valid: false,
        msg: `في ${country.name}، يجب أن يبدأ الرقم بـ: ${country.start.join(' أو ')}.`
      };
    }
  }

  return { valid: true, msg: "" };
}

/** الرقم الدولي النهائي بصيغة واتساب (بدون +) */
export function buildWaNumber(code: string, local: string): string {
  return `${code}${String(local || "").replace(/\D/g, "")}`;
}
