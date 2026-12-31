'use strict';
/**
 * تصنيفات فهمت الموحّدة — المصدر الوحيد للحقيقة (مواصفة محمد ٣١ ديسمبر ٢٠٢٦).
 *
 * - الجدول هنا بالحرف كما في المواصفة، وأي عميل بيجيبه من getCategories (ممنوع هاردكود في التطبيقات).
 * - التخزين على أي عنصر: categoryGroupId · categoryOptionId · categoryPath · categoryOtherText،
 *   و`category` النصي بيتزامن مع categoryPath عشان الشاشات القديمة متتكسرش.
 * - التحقق: أي معرّف مش من الجدول ⇒ invalid-argument، وfreeText من غير نص ⇒ invalid-argument.
 */
const { onCall, HttpsError } = require('./shim').https;

const VERSION = 1;

const GROUPS = [
  {
    id: 'academic', name: 'التعليم الأكاديمي',
    options: [
      { id: 'primary', label: 'الابتدائية', path: 'التعليم ما قبل الجامعي › الابتدائية' },
      { id: 'prep', label: 'الإعدادية', path: 'التعليم ما قبل الجامعي › الإعدادية' },
      { id: 'sec_sci', label: 'الثانوية (علمي)', path: 'التعليم ما قبل الجامعي › الثانوية (علمي)' },
      { id: 'sec_art', label: 'الثانوية (أدبي)', path: 'التعليم ما قبل الجامعي › الثانوية (أدبي)' },
      { id: 'uni_medical', label: 'كليات طبية (أكاديمي)', path: 'التعليم الجامعي › كليات طبية (أكاديمي)' },
      { id: 'uni_eng', label: 'كليات هندسية', path: 'التعليم الجامعي › كليات هندسية' },
      { id: 'uni_theory', label: 'كليات نظرية', path: 'التعليم الجامعي › كليات نظرية' },
      { id: 'lang_ar', label: 'لغة عربية', path: 'إتقان اللغات › لغة عربية' },
      { id: 'lang_en', label: 'لغة إنجليزية', path: 'إتقان اللغات › لغة إنجليزية' },
      { id: 'lang_other', label: 'لغات أخرى', path: 'إتقان اللغات › لغات أخرى', freeText: true },
    ],
  },
  {
    id: 'tech', name: 'التقنية والبرمجة',
    options: [
      { id: 'web_dev', label: 'برمجة الويب', path: 'البرمجيات › برمجة الويب' },
      { id: 'mobile_dev', label: 'تطبيقات الجوال', path: 'البرمجيات › تطبيقات الجوال' },
      { id: 'ai', label: 'الذكاء الاصطناعي', path: 'الذكاء الاصطناعي' },
      { id: 'tech_sol', label: 'حلول تقنية', path: 'حلول تقنية' },
    ],
  },
  {
    id: 'design', name: 'التصميم والإبداع',
    options: [
      { id: 'graphic', label: 'الجرافيك', path: 'الجرافيك' },
      { id: 'montage', label: 'المونتاج', path: 'المونتاج' },
      { id: 'design_other', label: 'غير ذلك', path: 'غير ذلك', freeText: true },
    ],
  },
  {
    id: 'crafts', name: 'مهارات وحرف',
    options: [
      { id: 'maintenance', label: 'صيانة', path: 'صيانة' },
      { id: 'handwork', label: 'أعمال يدوية', path: 'أعمال يدوية' },
      { id: 'cooking', label: 'الطبخ', path: 'الطبخ' },
      { id: 'crafts_other', label: 'غير ذلك', path: 'غير ذلك', freeText: true },
    ],
  },
  {
    id: 'work_self', name: 'العمل والذات',
    options: [
      { id: 'marketing', label: 'التسويق', path: 'العمل الحر › التسويق' },
      { id: 'development', label: 'تطوير', path: 'العمل الحر › تطوير' },
      { id: 'soft_skills', label: 'مهارات شخصية', path: 'العمل الحر › مهارات شخصية' },
      { id: 'freelance_other', label: 'غير ذلك', path: 'العمل الحر › غير ذلك', freeText: true },
    ],
  },
  {
    id: 'other', name: 'غير ذلك',
    options: [
      { id: 'other_text', label: 'غير ذلك', path: 'غير ذلك', freeText: true },
    ],
  },
];

const GROUP_BY_ID = new Map(GROUPS.map((g) => [g.id, g]));
const OPTION_INDEX = new Map();
GROUPS.forEach((g) => g.options.forEach((o) => OPTION_INDEX.set(`${g.id}:${o.id}`, { group: g, option: o })));

/** getCategories — عام، من غير توكن. */
exports.getCategories = onCall(async () => ({ ok: true, version: VERSION, groups: GROUPS }));

/** الشكل الكامل لعنصر من الجدول. */
function findOption(groupId, optionId) {
  return OPTION_INDEX.get(`${String(groupId || '').trim()}:${String(optionId || '').trim()}`) || null;
}

/**
 * يقرأ تصنيف من حمولة العميل (بأي من الأسماء القديمة/الجديدة) ويحوله للحقول القياسية.
 * بيرجّع null لو مفيش تصنيف خالص في الحمولة.
 */
function normalizeCategoryInput(data) {
  const d = data || {};
  let groupId = String(d.categoryGroupId || '').trim();
  let optionId = String(d.categoryOptionId || '').trim();
  const otherText = String(d.categoryOtherText || d.categoryOther || d.categoryCustom || '').trim().slice(0, 120);
  // دعم الأسماء القديمة اللي كانت مستخدمة في الاستفهامات والكورسات
  if (!groupId && !optionId) {
    const legacy = String(d.categoryOpt || d.category || '').trim();
    const legacySub = String(d.categorySub || '').trim();
    if (legacy || legacySub) {
      const guess = matchLegacy(`${legacy} ${legacySub}`.trim());
      if (guess) { groupId = guess.groupId; optionId = guess.optionId; }
      else if (legacy) { groupId = 'other'; optionId = 'other_text'; }
    }
  }
  if (!groupId && !optionId) return null;
  return { groupId, optionId, otherText };
}

/**
 * التحقق: أي معرّف مش من الجدول ⇒ invalid-argument.
 * freeText: لازم نص، والـpath بيبقى «{path} › {النص}» و`category` بيتزامن معاه.
 */
function assertCategory(input, { required = false, label = 'التصنيف' } = {}) {
  if (!input) {
    if (required) throw new HttpsError('invalid-argument', `${label} مطلوب`);
    return null;
  }
  const group = GROUP_BY_ID.get(input.groupId);
  if (!group) throw new HttpsError('invalid-argument', `${label}: مجموعة غير معروفة (${input.groupId || 'فاضي'})`);
  const option = group.options.find((o) => o.id === input.optionId);
  if (!option) throw new HttpsError('invalid-argument', `${label}: اختيار غير معروف (${input.optionId || 'فاضي'}) داخل «${group.name}»`);
  let path = option.path;
  let otherText = '';
  if (option.freeText === true) {
    otherText = String(input.otherText || '').trim().slice(0, 120);
    if (!otherText) throw new HttpsError('invalid-argument', `${label}: اكتب النص الحر لاختيار «${option.label}»`);
    path = `${option.path} › ${otherText}`;
  }
  return { categoryGroupId: group.id, categoryOptionId: option.id, categoryPath: path, categoryOtherText: otherText, category: path };
}

/**
 * بياخد حمولة العميل ويرجّع حقول التصنيف الجاهزة للكتابة (أو null لو مفيش تصنيف).
 * required: يرفض لو مفيش تصنيف خالص.
 */
function categoryFields(data, opts = {}) {
  const input = normalizeCategoryInput(data);
  const out = assertCategory(input, opts);
  if (!out) return null;
  return out;
}

/** مطابقة نص قديم بأقرب عنصر في الجدول (لأغراض الترحيل والتوافق). */
const LEGACY_HINTS = [
  [/ابتدائ|primary/i, 'academic', 'primary'],
  [/اعداد|إعداد|prep/i, 'academic', 'prep'],
  [/ثانوي.*علم|sec.*sci/i, 'academic', 'sec_sci'],
  [/ثانوي.*ادب|ثانوي.*أدب|sec.*art/i, 'academic', 'sec_art'],
  [/طب|طبي|medical|صيدل|أسنان|علاج طبيعي/i, 'academic', 'uni_medical'],
  [/هندس|eng/i, 'academic', 'uni_eng'],
  [/نظر|أدبي|ادبي|تجار|حقوق|آداب|اداب/i, 'academic', 'uni_theory'],
  [/لغة عربية|عربي|arabic/i, 'academic', 'lang_ar'],
  [/انجليز|إنجليز|english/i, 'academic', 'lang_en'],
  [/لغات|لغة/i, 'academic', 'lang_other'],
  [/ويب|web/i, 'tech', 'web_dev'],
  [/موبايل|جوال|تطبيقات|mobile|android|ios/i, 'tech', 'mobile_dev'],
  [/ذكاء|اصطناع|ai|تعلم آلة/i, 'tech', 'ai'],
  [/حلول|تقني|تقنية|tech/i, 'tech', 'tech_sol'],
  [/جرافيك|graphic|تصميم/i, 'design', 'graphic'],
  [/مونتاج|montage|مونتاژ/i, 'design', 'montage'],
  [/صيانة|maintenance/i, 'crafts', 'maintenance'],
  [/يدوي|handwork|حرف/i, 'crafts', 'handwork'],
  [/طبخ|cook|طعام/i, 'crafts', 'cooking'],
  [/تسويق|market/i, 'work_self', 'marketing'],
  [/تطوير|development/i, 'work_self', 'development'],
  [/مهارات شخصية|soft/i, 'work_self', 'soft_skills'],
  [/عمل حر|فريلانس|freelance/i, 'work_self', 'freelance_other'],
];

function matchLegacy(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  for (const [re, groupId, optionId] of LEGACY_HINTS) {
    if (re.test(t)) return { groupId, optionId };
  }
  return null;
}

module.exports = {
  getCategories: exports.getCategories,
  VERSION,
  GROUPS,
  findOption,
  normalizeCategoryInput,
  assertCategory,
  categoryFields,
  matchLegacy,
  _categories: { GROUPS, findOption, normalizeCategoryInput, assertCategory, categoryFields, matchLegacy },
};
