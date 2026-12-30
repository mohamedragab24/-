/**
 * كتالوج أقسام لوحة الإدارة: مصدر واحد للقائمة الجانبية (الواجهة) وللصلاحيات (السيرفر).
 * السيرفر (api/fn) يمنع حساب الموظف (staff) من أي دالة لا تنتمي لأقسامه.
 */
const SECTIONS = {
  overview: { label: 'الإحصائيات العامة', functions: ['adminFinanceOverview'] },
  approvals: {
    label: 'مركز الاعتماد (مراجعة واعتماد)',
    functions: ['reviewCourse', 'adminDecideDeviceRequest', 'adminResetDeviceLock'],
  },
  complaints: {
    label: 'الشكاوى والتسجيلات',
    functions: [
      'adminAgoraRecordingCheck', 'adminBotRecordingDiag', 'adminDeleteLectureRecording',
      'adminResolveSessionComplaint', 'adminRetrySessionRecording', 'adminSetBotRecordingMode',
      'getLectureRecordingUrl', 'getSessionRecordingUrl',
      'adminListWaComplaints', 'adminLookupLecturer', 'adminMarkWaComplaint', 'adminWarnFromComplaint',
      'adminDecideComplaint',
    ],
  },
  orders: {
    label: 'الاستفهامات والطلبات والمجموعات',
    functions: [
      'adminListCertificates', 'adminUpdateCertificate', 'adminSetCertificateSettings',
      'adminListGroupEvents', 'adminListGroupSubscriptions', 'adminGroupAction',
    ],
  },
  users: {
    label: 'المستخدمون والحظر والتوثيق',
    functions: ['setUserBan', 'adminDecideIdentity', 'adminGetIdentityDocs', 'liftIstifhamRestriction', 'adminListDeletionRequests', 'adminProcessDeletionRequest'],
  },
  finance: {
    label: 'المالية والمستحقات والكوبونات',
    functions: [
      'adminAdjustWallet', 'adminCheckTransactionStatus', 'adminCompletePayout', 'adminCompleteRefund',
      'adminDecideRefund', 'adminDeleteGateway', 'adminListPendingPayments', 'adminRejectPayout',
      'adminReviewPayment', 'adminSaveGateway',
      'adminGetGroupPricing', 'adminSetGroupPricing',
    ],
  },
  content: {
    label: 'محتوى الموقع والمعرض والأقسام',
    functions: ['createMediaUploadUrl', 'createR2UploadUrl', 'transferContentToMe'],
  },
  notifications: {
    label: 'الإشعارات وتحديثات التطبيق',
    functions: [
      'scheduleNotification', 'sendNotificationCampaign', 'deleteNotification', 'updateNotification',
      'createAppUpdateUploadUrl', 'deleteAppUpdate', 'publishAppUpdate',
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
    functions: ['systemCheck', 'backfillCourseManifests', 'backfillPublicIds'],
  },
};

/** دوال مسموحة لأي حساب موظف مسجل دخوله (لا تمنح بيانات إدارية). */
const STAFF_COMMON = ['getMyIp', 'logAnalyticsEvent', 'getMyPurchasedCourseIds', 'getPublicProfiles', 'purchaseCourse'];

/**
 * القائمة الجانبية: مجموعة لكل قسم، وكل عنصر جوه مجموعة قسمه بالظبط (#18).
 * 'owner' = المالك فقط، 'admin' = الأدمن الكامل (مش موظف).
 */
const NAV = [
  { id: 'overview', title: SECTIONS.overview.label, items: [
    { label: 'الإحصائيات', href: '/admin', section: 'overview' },
  ] },
  { id: 'approvals', title: SECTIONS.approvals.label, items: [
    { label: 'مركز الاعتماد', href: '/admin/approvals', section: 'approvals' },
    { label: 'مراجعة الكورسات وقرارها', href: '/admin/course-reviews', section: 'approvals' },
    { label: 'مراجعة الأعمال وقرارها', href: '/admin/portfolio-approvals', section: 'approvals' },
    { label: 'طلبات تغيير الجهاز', href: '/admin/device-requests', section: 'approvals' },
  ] },
  { id: 'complaints', title: SECTIONS.complaints.label, items: [
    { label: 'الشكاوى على الجلسات', href: '/admin/complaints', section: 'complaints' },
    { label: 'تسجيلات الجلسات', href: '/admin/session-recordings', section: 'complaints' },
    { label: 'تسجيلات المحاضرات والميتنجات', href: '/admin/lecture-recordings', section: 'complaints' },
    { label: 'شكاوى واتساب', href: '/admin/wa-complaints', section: 'complaints' },
    { label: 'مركز الطعون', href: '/admin/appeals', section: 'complaints' },
  ] },
  { id: 'orders', title: SECTIONS.orders.label, items: [
    { label: 'كافة الاستفهامات', href: '/admin/all-requests', section: 'orders' },
    { label: 'الطلبات المكتملة', href: '/admin/completed-orders', section: 'orders' },
    { label: 'الاستفهامات المعلقة', href: '/admin/pending-requests', section: 'orders' },
    { label: 'المجموعات والفواتير', href: '/admin/groups', section: 'orders' },
    { label: 'المحادثات المباشرة', href: '/admin/direct-chats', section: 'orders' },
    { label: 'تقدم الطلاب في الكورسات', href: '/admin/course-progress', section: 'orders' },
    { label: 'الشهادات', href: '/admin/certificates', section: 'orders' },
  ] },
  { id: 'users', title: SECTIONS.users.label, items: [
    { label: 'المفهمين', href: '/admin/mufahems', section: 'users' },
    { label: 'المستفهمين', href: '/admin/mustafhems', section: 'users' },
    { label: 'بحث الحسابات', href: '/admin/accounts', section: 'users' },
    { label: 'حظر مستخدم', href: '/admin/user-bans', section: 'users' },
    { label: 'توثيق الهوية', href: '/admin/verification', section: 'users' },
  ] },
  { id: 'finance', title: SECTIONS.finance.label, items: [
    { label: 'إدارة المالية', href: '/admin/finance', section: 'finance' },
    { label: 'تفاصيل عمليات الدفع', href: '/admin/payment-receipts', section: 'finance' },
    { label: 'مراجعة عمليات الدفع', href: '/admin/payment-review', section: 'finance' },
    { label: 'طلبات الاسترداد', href: '/admin/refunds', section: 'finance' },
    { label: 'نسبة المنصة ومستحقات المفهم', href: '/admin/commission', section: 'finance' },
    { label: 'تسعيرة واشتراكات المجموعات', href: '/admin/group-pricing', section: 'finance' },
    { label: 'بوابات الدفع ووسائل التحصيل', href: '/admin/payment-methods', section: 'finance' },
    { label: 'الكوبونات', href: '/admin/coupons', section: 'finance' },
  ] },
  { id: 'content', title: SECTIONS.content.label, items: [
    { label: 'المحرر الفائق و SEO', href: '/admin/manual-editor', section: 'content' },
    { label: 'إدارة الكورسات', href: '/admin/course-management', section: 'content' },
    { label: 'الأصول البصرية', href: '/admin/assets', section: 'content' },
    { label: 'الأقسام والتخصصات', href: '/admin/categories', section: 'content' },
    { label: 'التخصيص الأساسي', href: '/admin/customize', section: 'content' },
    { label: 'روابط التواصل', href: '/admin/social-management', section: 'content' },
    { label: 'الرقابة على المنشور', href: '/admin/portfolio-management', section: 'content' },
    { label: 'سجل نسخ الشروط', href: '/admin/terms', section: 'content' },
    { label: 'إعدادات السياسة', href: '/admin/policies', section: 'content' },
  ] },
  { id: 'notifications', title: SECTIONS.notifications.label, items: [
    { label: 'الإشعارات والحملات', href: '/admin/notifications', section: 'notifications' },
    { label: 'تحديثات التطبيق', href: '/admin/app-updates', section: 'notifications' },
  ] },
  { id: 'support', title: SECTIONS.support.label, items: [
    { label: 'تذاكر الدعم', href: '/admin/support', section: 'support' },
    { label: 'بوت واتساب', href: '/admin/whatsapp', section: 'support' },
    { label: 'معرفة البوت', href: '/admin/wa-knowledge', section: 'support' },
    { label: 'الشات العائم', href: '/admin/floating-chats', section: 'support' },
  ] },
  { id: 'jobs', title: SECTIONS.jobs.label, items: [
    { label: 'إدارة التوظيف', href: '/admin/jobs', section: 'jobs' },
  ] },
  { id: 'system', title: SECTIONS.system.label, items: [
    { label: 'فحص النظام والأخطاء', href: '/admin/system-check', section: 'system' },
    { label: 'سجل إجراءات الأدمن', href: '/admin/logs', section: 'system' },
    { label: 'الذكاء الاصطناعي', href: '/admin/ai', section: 'system' },
    { label: 'المزامنة vNext', href: '/admin/deployment', section: 'system' },
    { label: 'اختبار المراسلات', href: '/admin/comm-test', section: 'system' },
  ] },
  { id: 'admin', title: 'الأدمن والرتب', items: [
    { label: 'الرتب والأدمن', href: '/admin/roles', section: 'admin' },
    { label: 'طلبات حذف الحسابات', href: '/admin/deletion-requests', section: 'admin' },
  ] },
  { id: 'owner', title: 'المالك', items: [
    { label: 'فريق الإدارة (صلاحيات محدودة)', href: '/admin/staff', section: 'owner' },
  ] },
];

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

const FN_TO_SECTION = {};
for (const [key, s] of Object.entries(SECTIONS)) for (const f of s.functions) FN_TO_SECTION[f] = key;

module.exports = { SECTIONS, NAV, STAFF_COMMON, FN_TO_SECTION, staffCanCall, sectionForPath };
