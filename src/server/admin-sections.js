/**
 * كتالوج أقسام لوحة الإدارة: مصدر واحد للقائمة الجانبية (الواجهة) وللصلاحيات (السيرفر).
 * السيرفر (api/fn) يمنع حساب الموظف (staff) من أي دالة لا تنتمي لأقسامه.
 */
const SECTIONS = {
  overview: { label: 'الإحصائيات العامة', functions: [] },
  approvals: {
    label: 'مركز الاعتماد (مراجعة واعتماد)',
    functions: ['reviewCourse', 'adminDecideDeviceRequest', 'adminResetDeviceLock'],
  },
  complaints: {
    label: 'الشكاوى والتسجيلات',
    functions: [
      'adminAgoraRecordingCheck', 'adminBotRecordingDiag',
      'adminDecideComplaint', 'adminListComplaints', 'adminRetrySessionRecording', 'adminSetBotRecordingMode', 'getRecordingNotice',
      'getLectureRecordingUrl', 'getSessionRecordingUrl',
      'adminListWaComplaints', 'adminLookupLecturer', 'adminMarkWaComplaint', 'adminWarnFromComplaint',
    ],
  },
  orders: { label: 'الاستفهامات والطلبات والمجموعات', functions: [] },
  users: { label: 'المستخدمون والحظر والتوثيق', functions: ['setUserBan'] },
  finance: {
    label: 'المالية والمحافظ والكوبونات',
    functions: [
      'adminCheckTransactionStatus', 'adminCompletePayout', 'adminCompleteRefund',
      'adminDecideRefund', 'adminDeleteGateway', 'adminListPendingPayments', 'adminRejectPayout',
      'adminReviewPayment', 'adminSaveGateway',
    ],
  },
  content: {
    label: 'محتوى الموقع والمعرض والأقسام',
    functions: ['createMediaUploadUrl', 'createR2UploadUrl', 'transferContentToMe', 'publishTermsVersion', 'getTermsAcceptanceReport'],
  },
  notifications: {
    label: 'الإشعارات وتحديثات التطبيق',
    functions: [
      'scheduleNotification', 'sendNotificationCampaign',
      'createAppUpdateUploadUrl', 'deleteAppUpdate', 'publishAppUpdate', 'adminPublishAppRelease', 'getAppReleases',
      'adminCheckAppRelease', 'adminDecideAppRelease',
    ],
  },
  support: {
    label: 'الدعم وبوت واتساب',
    functions: [
      'getBridgeStatus', 'getWhatsappProfile', 'setWhatsappProfile', 'getWhatsappSmart', 'setWhatsappSmart',
      'listCampaignRecipients', 'listWhatsappOptOut', 'previewCampaignAudience', 'removeFromWhatsappOptOut',
      'setBridgeRestriction', 'setBridgeSlot', 'setWhatsappCampaignStatus', 'createWhatsappCampaign',
      'deleteWhatsappCampaign', 'updateWhatsappCampaign', 'testWhatsappCampaign', 'sendWhatsappOtpTest',
      'adminListWaKnowledge', 'adminSaveWaKnowledge', 'adminDeleteWaKnowledge', 'adminSetWhatsappWebsite',
    ],
  },
  jobs: { label: 'التوظيف', functions: [] },
  system: {
    label: 'النظام والفحص والذكاء الاصطناعي',
    functions: ['systemCheck', 'backfillCourseManifests', 'backfillPublicIds', 'syncAdminClaims', 'getMyClaims', 'saveEmailSettings', 'getEmailSettingsStatus'],
  },
};

/** دوال مسموحة لأي حساب موظف مسجل دخوله (لا تمنح بيانات إدارية). */
const STAFF_COMMON = ['getMyIp', 'logAnalyticsEvent', 'getMyPurchasedCourseIds'];

/** القائمة الجانبية: عناصرها تُربط بقسم صلاحيات. 'owner' = المالك فقط، 'admin' = الأدمن الكامل (ليس موظفًا). */
const NAV = [
  { id: 'home', title: 'الرئيسية', items: [
    { label: 'الإحصائيات', href: '/admin', section: 'overview' },
  ] },
  { id: 'approvals', title: 'مركز الاعتماد', items: [
    { label: 'مركز الاعتماد الموحد', href: '/admin/approvals', section: 'approvals' },
    { label: 'الاستفهامات المعلقة', href: '/admin/pending-requests', section: 'orders' },
    { label: 'مراجعة المحاضرات', href: '/admin/sessions', section: 'approvals' },
    { label: 'مراجعة الكورسات', href: '/admin/course-management', section: 'approvals' },
    { label: 'مراجعة معرض الأعمال', href: '/admin/portfolio-approvals', section: 'approvals' },
    { label: 'توثيق الهوية', href: '/admin/verification', section: 'users' },
    { label: 'طلبات تغيير الجهاز', href: '/admin/device-requests', section: 'approvals' },
    { label: 'طلبات الاسترداد', href: '/admin/refunds', section: 'finance' },
    { label: 'تقدم الطلاب في الكورسات', href: '/admin/course-progress', section: 'orders' },
    { label: 'الشهادات', href: '/admin/certificates', section: 'orders' },
    { label: 'إيصالات الدفع', href: '/admin/payment-receipts', section: 'finance' },
    { label: 'تسعيرة واشتراكات المجموعات', href: '/admin/group-pricing', section: 'finance' },
    { label: 'عمولة المنصة', href: '/admin/commission', section: 'finance' },
    { label: 'مراجعة عمليات الدفع', href: '/admin/payment-review', section: 'finance' },
    { label: 'إعدادات الدفع', href: '/admin/payment-settings', section: 'finance' },
  ] },
  { id: 'complaints', title: 'الشكاوى والتسجيلات', items: [
    { label: 'الشكاوى على الجلسات', href: '/admin/complaints', section: 'complaints' },
    { label: 'تسجيلات الجلسات (الشكاوى)', href: '/admin/session-recordings', section: 'complaints' },
    { label: 'تسجيلات المحاضرات والميتنجات', href: '/admin/lecture-recordings', section: 'complaints' },
    { label: 'شكاوى واتساب', href: '/admin/wa-complaints', section: 'complaints' },
    { label: 'رسائل اتصل بنا', href: '/admin/support-messages', section: 'support' },
    { label: 'ملفات التطبيقات (APK/exe)', href: '/admin/app-binaries', section: 'admin' },
    { label: 'إعدادات البريد', href: '/admin/email-settings', section: 'admin' },
    { label: 'مركز الطعون', href: '/admin/appeals', section: 'complaints' },
  ] },
  { id: 'orders', title: 'الاستفهامات والجلسات', items: [
    { label: 'كافة الاستفهامات', href: '/admin/all-requests', section: 'orders' },
    { label: 'الطلبات المكتملة', href: '/admin/completed-orders', section: 'orders' },
    { label: 'المجموعات والفواتير', href: '/admin/groups', section: 'orders' },
    { label: 'المحادثات المباشرة', href: '/admin/direct-chats', section: 'orders' },
  ] },
  { id: 'users', title: 'المستخدمون', items: [
    { label: 'المفهمين', href: '/admin/mufahems', section: 'users' },
    { label: 'المستفهمين', href: '/admin/mustafhems', section: 'users' },
    { label: 'الحسابات وكلمات المرور', href: '/admin/accounts', section: 'users' },
    { label: 'طلبات حذف الحسابات', href: '/admin/deletion-requests', section: 'admin' },
    { label: 'حظر مستخدم', href: '/admin/user-bans', section: 'users' },
    { label: 'الحظر التلقائي', href: '/admin/auto-bans', section: 'users' },
    { label: 'الرتب والأدمن', href: '/admin/roles', section: 'admin' },
    { label: 'فريق الإدارة (صلاحيات محدودة)', href: '/admin/staff', section: 'owner' },
  ] },
  { id: 'finance', title: 'المالية', items: [
    { label: 'إدارة المالية', href: '/admin/finance', section: 'finance' },
    { label: 'إدارة المحافظ', href: '/admin/payment-methods', section: 'finance' },
    { label: 'الكوبونات', href: '/admin/coupons', section: 'finance' },
  ] },
  { id: 'content', title: 'محتوى الموقع', items: [
    { label: 'المحرر الفائق و SEO', href: '/admin/manual-editor', section: 'content' },
    { label: 'الأصول البصرية', href: '/admin/assets', section: 'content' },
    { label: 'الأقسام والتخصصات', href: '/admin/categories', section: 'content' },
    { label: 'أقسام المفهمين', href: '/admin/teacher-categories', section: 'content' },
    { label: 'التخصيص الأساسي', href: '/admin/customize', section: 'content' },
    { label: 'روابط التواصل', href: '/admin/social-management', section: 'content' },
    { label: 'قبول الشروط والإصدارات', href: '/admin/terms', section: 'admin' },
    { label: 'إدارة المعرض', href: '/admin/portfolio-management', section: 'content' },
  ] },
  { id: 'support', title: 'التواصل والدعم', items: [
    { label: 'تذاكر الدعم', href: '/admin/support', section: 'support' },
    { label: 'بوت واتساب', href: '/admin/whatsapp', section: 'support' },
    { label: 'معرفة البوت', href: '/admin/wa-knowledge', section: 'support' },
    { label: 'الشات العائم', href: '/admin/floating-chats', section: 'support' },
    { label: 'الإشعارات والحملات', href: '/admin/notifications', section: 'notifications' },
    { label: 'تحديثات التطبيق', href: '/admin/app-updates', section: 'notifications' },
    { label: 'إدارة التوظيف', href: '/admin/jobs', section: 'jobs' },
  ] },
  { id: 'system', title: 'النظام', items: [
    { label: 'فحص النظام والأخطاء', href: '/admin/system-check', section: 'system' },
    { label: 'إشعارات الأدمن (السجل)', href: '/admin/logs', section: 'system' },
    { label: 'الذكاء الاصطناعي', href: '/admin/ai', section: 'system' },
    { label: 'المزامنة vNext', href: '/admin/deployment', section: 'system' },
    { label: 'اختبار المراسلات', href: '/admin/comm-test', section: 'system' },
  ] },
];

const FN_TO_SECTION = {};
for (const [key, s] of Object.entries(SECTIONS)) for (const f of s.functions) FN_TO_SECTION[f] = key;

/** هل يقدر موظف أقسامه sections يستدعي الدالة name؟ (الافتراضي: ممنوع) */
function staffCanCall(name, sections) {
  if (STAFF_COMMON.includes(name)) return true;
  const sec = FN_TO_SECTION[name];
  return !!sec && Array.isArray(sections) && sections.includes(sec);
}

/** القسم المطلوب لمسار صفحة داخل /admin (null = غير معروف: للمالك/الأدمن الكامل فقط) */
function sectionForPath(pathname) {
  let best = null;
  for (const g of NAV) for (const it of g.items) {
    if (pathname === it.href || (it.href !== '/admin' && pathname.startsWith(it.href + '/'))) {
      if (!best || it.href.length > best.href.length) best = it;
    }
  }
  return best ? best.section : null;
}

module.exports = { SECTIONS, NAV, STAFF_COMMON, FN_TO_SECTION, staffCanCall, sectionForPath };
