/**
 * SHR-15 / SHR-33 / SHR-36 — الإعدادات القانونية كمصدر وحيد للنسب والمدد.
 *
 * الترتيب في القراءة:
 *   1) settings/legal            (المصدر الجديد المعتمد — قرار حسن 28 ديسمبر 2026)
 *   2) settings/platformCommission (التوافق مع الإعداد القديم للنسب فقط)
 *   3) القيم الافتراضية تحت
 *
 * كل رقم بيظهر للمستخدم (نسبة، مدة، سعة، سعر إضافة) لازم ييجي من هنا أو من
 * settings/* — ممنوع يتكتب ثابت في كود الواجهة.
 */
const DEFAULTS = Object.freeze({
  // جلسة التفهيم: نسبة المفهم 80% ونسبة المنصة 20%، وتُخصم من حصة المفهم فقط
  sessionMufhimPercent: 80,
  sessionPlatformPercent: 20,
  // الكورس الجاهز: 85% للمفهم و15% للمنصة، من حصة المفهم فقط
  courseMufhimPercent: 85,
  coursePlatformPercent: 15,
  // المستفهم/الطالب يدفع السعر المعلن فقط — لا نسب ولا رسوم عليه
  chargeStudentFees: false,
  studentPct: 0,
  // المدد
  sessionComplaintWindowHours: 24,
  earningsHoldDays: 14,
  earningsHoldMaxDaysWithComplaint: 35,
  sessionRecordingRetentionDays: 35,
  groupGraceDays: 3,
  groupReadOnlyDays: 10,
  groupSuspendRetentionDays: 30,
  groupEmptyRefundDays: 14,
  groupFreeTrialDays: 7,
  groupFreeTrialStudents: 50,
  groupFreeTrialGB: 25,
  // المساحة الإضافية للمجموعة
  addonBlockGB: 10,
  addonBlockPriceEGP: 25,
  maxAddonBlocks: 1,
});

let _cache = { at: 0, v: null };
const TTL_MS = 20000;

const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : d);

async function getLegal(db, force = false) {
  if (!force && _cache.v && Date.now() - _cache.at < TTL_MS) return _cache.v;
  let legal = {};
  let legacy = {};
  try {
    legal = (await db.collection('settings').doc('legal').get()).data() || {};
  } catch (_) {}
  try {
    legacy = (await db.collection('settings').doc('platformCommission').get()).data() || {};
  } catch (_) {}
  const v = {};
  for (const [k, d] of Object.entries(DEFAULTS)) {
    // النسب: settings/legal ثم الإعداد القديم ثم الافتراضي
    const fromLegal = legal[k];
    const fromLegacy = k === 'sessionPlatformPercent' ? legacy.teacherPct
      : k === 'studentPct' ? legacy.studentPct
        : undefined;
    v[k] = typeof d === 'boolean' ? (typeof legal[k] === 'boolean' ? legal[k] : d) : num(fromLegal ?? fromLegacy, d);
  }
  v.chargeStudentFees = legal.chargeStudentFees === true;
  _cache = { at: Date.now(), v };
  return v;
}

function resetLegalCache() { _cache = { at: 0, v: null }; }

module.exports = { LEGAL_DEFAULTS: DEFAULTS, getLegal, resetLegalCache };
