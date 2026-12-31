/**
 * سعر الكورس وشريحة السعة — SHR-28 / SHR-29.
 *
 * القاعدة: حجم الكورس ودقايقه بيتحسبوا على السيرفر من المحتوى الفعلي (دروس + ملفات + اختبارات)،
 * والسعر الأدنى بيتحدد من شريحة السعة اللي المحتوى محتاجها، مش من رقم يكتبه العميل.
 *   - عدّادات: عدد فيديوهات، ملفات، اختبارات، بايتات، دقايق، ودروس بدون مدة.
 *   - شريحة السعة: أصغر شريحة بتغطي الحجم المطلوب؛ الحد الأقصى 5 جيجا للكورس.
 *   - الحد الأدنى للسعر: سعر الشريحة (قابل للتعديل من settings/coursePricing).
 */
const { onCall, HttpsError } = require('./shim').https;
const { optionalId } = require('./validate-id');
const admin = require('firebase-admin');

const db = admin.firestore();
const GB = 1024 * 1024 * 1024;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const DEFAULT_COURSE_PRICING = {
  tiers: [
    { id: 'c1', gb: 1, price: 300, friendsFloor: 200 },
    { id: 'c2', gb: 2, price: 500, friendsFloor: 350 },
    { id: 'c3', gb: 3, price: 700, friendsFloor: 550 },
    { id: 'c5', gb: 5, price: 1300, friendsFloor: 1000 },
  ],
  maxGb: 5,
};

const reqUid = (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  return uid;
};
async function isAdminUid(uid) {
  const p = (await db.collection('users').doc(uid).get()).data() || {};
  return p.isAdmin === true || p.role === 'admin';
}

let _cache = { at: 0, v: null };
async function getSettings(force = false) {
  if (!force && _cache.v && Date.now() - _cache.at < 30000) return _cache.v;
  const s = (await db.collection('settings').doc('coursePricing').get().catch(() => null))?.data() || {};
  const tiers = (Array.isArray(s.tiers) && s.tiers.length ? s.tiers : DEFAULT_COURSE_PRICING.tiers)
    .map((t) => ({ id: String(t.id || `c${t.gb}`), gb: Number(t.gb), price: Number(t.price), friendsFloor: Number(t.friendsFloor || 0) }))
    .filter((t) => t.gb > 0 && t.price > 0)
    .sort((a, b) => a.gb - b.gb);
  const v = { tiers: tiers.length ? tiers : DEFAULT_COURSE_PRICING.tiers, maxGb: Number(s.maxGb || DEFAULT_COURSE_PRICING.maxGb) };
  _cache = { at: Date.now(), v };
  return v;
}

/** أصغر شريحة بتغطي الحجم المطلوب (أو أكبر شريحة لو المحتوى أكبر منها). */
function capacityTier(bytes, settings) {
  const need = Math.max(0, Number(bytes) || 0);
  const tiers = settings.tiers || [];
  const fit = tiers.find((t) => Number(t.gb) * GB >= need);
  const tier = fit || tiers[tiers.length - 1];
  return { ...tier, bytes: Number(tier.gb) * GB, over: !fit && need > Number(tier.gb) * GB, floorPrice: Number(tier.price) };
}

/** SHR-28: عدّادات محتوى الكورس من المستندات الفعلية. */
async function computeCourseContent(courseId) {
  const id = String(courseId || '').trim();
  if (!id) throw new HttpsError('invalid-argument', 'معرّف الكورس غير صحيح');
  const ref = db.collection('courses').doc(id);
  const course = (await ref.get()).data() || {};
  const [lessonsSnap, filesSnap, quizzesSnap] = await Promise.all([
    ref.collection('lessons').get(), ref.collection('files').get(), ref.collection('quizzes').get(),
  ]);
  let videoCount = 0, bytes = 0, minutes = 0, lessonsWithoutDuration = 0;
  lessonsSnap.forEach((d) => {
    const l = d.data() || {};
    const size = Number(l.videoFileSize || l.fileSize || l.size || 0);
    if (l.videoUrl || l.r2Key || l.videoStoragePath || size > 0) videoCount++;
    bytes += Math.max(0, size);
    const mins = Number(l.durationMinutes || 0) + Number(l.durationSeconds || 0) / 60;
    if (mins > 0) minutes += mins; else lessonsWithoutDuration++;
  });
  filesSnap.forEach((d) => { bytes += Math.max(0, Number(d.data()?.size || 0)); });
  const lessonCount = lessonsSnap.size;
  return {
    courseId: id, title: String(course.title || ''),
    videoCount, fileCount: filesSnap.size, quizCount: quizzesSnap.size, lessonCount,
    lessonsWithoutDuration, bytes, minutes: round2(minutes),
    price: Number(course.price || 0), currency: 'EGP',
  };
}

/** أقل سعر لعرض الصحاب — من settings (friendsPricing أولًا، وبعدها coursePricing/legal). */
async function getFriendsFloor() {
  const read = async (name) => (await db.collection('settings').doc(name).get().catch(() => null))?.data() || {};
  const friends = await read('friendsPricing');
  for (const k of ['friendsFloor', 'friendsMinPrice', 'minPrice', 'floor']) {
    const v = Number(friends[k]);
    if (Number.isFinite(v) && v > 0) return v;
  }
  for (const name of ['coursePricing', 'legal']) {
    const d = await read(name);
    for (const k of ['friendsFloor', 'friendsMinPrice']) {
      const v = Number(d[k]);
      if (Number.isFinite(v) && v > 0) return v;
    }
  }
  return 0;
}

/** SHR-28/29: التسعير الكامل لكورس (عدّادات + شريحة سعة + حد أدنى للسعر). */
exports.getCoursePricing = onCall(async (request) => {
  const uid = reqUid(request);
  const courseId = optionalId(request.data?.courseId, 'courseId');
  // FIX: شاشة «إضافة كورس» في التطبيقات بتطلب الشرائح قبل إنشاء الكورس (مفيش courseId)،
  // وكان بيرجع 400 invalid-argument فتظهر «لا يمكن تحميل الشرائح». بنرجّع الشرائح الافتراضية
  // من نفس إعدادات التسعير، بدون أي قراءة أو كتابة على مستند كورس، وبدون تغيير منطق التسعير.
  if (!courseId) {
    const settings = await getSettings();
    const tier = capacityTier(0, settings);
    return {
      ok: true, courseId: null, draft: true, title: '',
      videoCount: 0, fileCount: 0, quizCount: 0, lessonCount: 0, lessonsWithoutDuration: 0,
      bytes: 0, minutes: 0, price: 0, currency: 'EGP',
      capacityTier: { id: tier.id, gb: tier.gb, price: tier.price },
      maxBytes: Number(settings.maxGb) * GB, overCapacity: false,
      minPrice: Number(tier.price), priceOk: true,
      tiers: settings.tiers, friendsFloor: Number(tier.friendsFloor || 0),
    };
  }
  const content = await computeCourseContent(courseId);
  const settings = await getSettings();
  const tier = capacityTier(content.bytes, settings);
  const course = (await db.collection('courses').doc(courseId).get()).data() || {};
  const mine = [course.instructorId, course.ownerUid, course.instructorUid, course.createdBy].includes(uid);
  if (!mine && !(await isAdminUid(uid)) && course.isPublished !== true && course.status !== 'published') {
    throw new HttpsError('permission-denied', 'هذا الكورس ليس لك');
  }
  return {
    ok: true, ...content,
    capacityTier: { id: tier.id, gb: tier.gb, price: tier.price },
    maxBytes: Number(settings.maxGb) * GB, overCapacity: !!tier.over,
    minPrice: Number(tier.price), priceOk: Number(content.price) >= Number(tier.price),
    tiers: settings.tiers,
    // أرضية عرض الصحاب لكورس بعينه = أرضية شريحة سعته (مش رقم عام ومش صفر).
    // كان بيرجّع getFriendsFloor() وهي أرضية عامة من الإعدادات، وبتطلع 0 لما مفيش إعداد.
    friendsFloor: Number(tier.friendsFloor || 0),
  };
});

/** الحد الأدنى للسعر لكورس (للاستخدام الداخلي قبل النشر/الشراء). */
async function assertCoursePriceAtLeastFloor(courseId) {
  const content = await computeCourseContent(courseId);
  const settings = await getSettings();
  const tier = capacityTier(content.bytes, settings);
  const floor = Number(tier.price);
  const price = Number(content.price || 0);
  if (price < floor) {
    throw new HttpsError('failed-precondition', `سعر الكورس (${round2(price)} جنيه) أقل من الحد الأدنى لشريحة السعة (${floor} جنيه لـ${tier.gb} جيجا). ارفع السعر أو قلّل حجم المحتوى.`);
  }
  if (tier.over) {
    throw new HttpsError('failed-precondition', `حجم الكورس (${round2(content.bytes / GB)} جيجا) أكبر من أقصى شريحة (${settings.maxGb} جيجا). احذف جزء من المحتوى أو اضغط الملفات.`);
  }
  return { ok: true, floor, tier, content };
}

/**
 * SHR-29: أرضية سعر الفرد في عرض الصحاب لشريحة الكورس.
 * بترفض لو سعر الفرد أقل من أرضية الشريحة، أو إجمالي العرض أقل من الحد الأدنى.
 */
async function assertFriendsFloor(courseId, perStudentPrice, seats = 1) {
  const content = await computeCourseContent(courseId);
  const settings = await getSettings();
  const tier = capacityTier(content.bytes, settings);
  const floor = Number(tier.friendsFloor || 0);
  const price = Number(perStudentPrice || 0);
  const n = Math.max(1, Number(seats || 1));
  if (floor > 0 && price > 0 && price < floor) {
    throw new HttpsError('failed-precondition', `سعر الفرد (${round2(price)} جنيه) أقل من الحد الأدنى لشريحة الكورس (${round2(floor)} جنيه)`);
  }
  const total = round2(price * n);
  if (floor > 0 && total > 0 && total < floor) {
    throw new HttpsError('failed-precondition', 'إجمالي سعر العرض أقل من الحد الأدنى للشريحة');
  }
  return { ok: true, floor, perStudent: round2(price), seats: n, total, tier: { id: tier.id, gb: tier.gb, price: tier.price } };
}

/**
 * W-14 / SHR-29: أرضية الفرد لعرض الصحاب حسب شريحة سعة الكورس.
 * الاسم ده هو اللي ملف الأوامر بينص عليه، وassertFriendsFloor القديم بقى غلاف حواليه.
 */
async function friendsFloorForCourse(courseId) {
  const content = await computeCourseContent(courseId);
  const settings = await getSettings();
  const tier = capacityTier(content.bytes, settings);
  return { floor: Number(tier.friendsFloor || 0), tier, content };
}

/**
 * W-14 / SHR-29: سعر الفرد = إجمالي سعر العرض ÷ عدد الطلاب، ولازم يكون >= أرضية الشريحة.
 * الرسالة بالحرف كما في الملف: «إجمالي سعر العرض أقل من الحد الأدنى للشريحة».
 */
async function assertFriendsPriceAtLeastFloor({ courseId, totalPrice, memberCount } = {}) {
  const { floor, tier } = await friendsFloorForCourse(courseId);
  const n = Math.max(1, Number(memberCount) || 1);
  const perMember = round2((Number(totalPrice) || 0) / n);
  if (floor > 0 && perMember < floor) {
    throw new HttpsError('failed-precondition', 'إجمالي سعر العرض أقل من الحد الأدنى للشريحة', { perMember, floor, tier: tier.id, gb: tier.gb });
  }
  return { ok: true, perMember, floor, tier: { id: tier.id, gb: tier.gb } };
}

/** يزامن عدّادات الكورس على المستند (كاش للواجهة) — يتنادى عند المراجعة/النشر. */
async function syncCourseContentStats(courseId) {
  const content = await computeCourseContent(courseId);
  const settings = await getSettings();
  const tier = capacityTier(content.bytes, settings);
  await db.collection('courses').doc(String(courseId)).set({
    contentBytes: content.bytes, contentMinutes: content.minutes,
    contentVideoCount: content.videoCount, contentFileCount: content.fileCount, contentQuizCount: content.quizCount,
    capacityTier: tier.id, capacityGb: tier.gb, minPrice: Number(tier.price), statsUpdatedAtMs: Date.now(),
  }, { merge: true });
  return { ...content, capacityTier: tier.id, minPrice: Number(tier.price) };
}

/** تعديل شرائح السعة (أدمن). data: { tiers?, maxGb? } */
exports.adminSetCoursePricing = onCall(async (request) => {
  const uid = reqUid(request);
  if (!(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'للأدمن فقط');
  const d = request.data || {};
  const tiers = (Array.isArray(d.tiers) ? d.tiers : []).map((t) => ({ id: String(t.id || `c${t.gb}`).slice(0, 20), gb: Number(t.gb), price: Number(t.price), friendsFloor: Number(t.friendsFloor || 0) })).filter((t) => t.gb > 0 && t.price > 0);
  if (!tiers.length) throw new HttpsError('invalid-argument', 'شرائح السعة غير صحيحة');
  const maxGb = Number(d.maxGb || Math.max(...tiers.map((t) => t.gb)));
  await db.collection('settings').doc('coursePricing').set({ tiers, maxGb, updatedAtMs: Date.now(), updatedBy: uid }, { merge: true });
  _cache = { at: 0, v: null };
  return { ok: true, ...(await getSettings(true)) };
});

module.exports = Object.assign(exports, {
  _coursePricing: { computeCourseContent, capacityTier, getSettings, assertCoursePriceAtLeastFloor, assertFriendsFloor, friendsFloorForCourse, assertFriendsPriceAtLeastFloor, syncCourseContentStats, DEFAULT_COURSE_PRICING },
  friendsFloorForCourse,
  assertFriendsPriceAtLeastFloor,
});

/**
 * اسم بديل لبيانات محتوى الكورس (بعض العملاء بينادوها getCourseContentStats).
 * نفس الحارس: صاحب الكورس أو الأدمن.
 */
exports.getCourseContentStats = onCall(async (request) => {
  const uid = request?.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول');
  const courseId = optionalId(request.data?.courseId, 'courseId');
  const content = await computeCourseContent(courseId);
  const course = (await db.collection('courses').doc(courseId).get()).data() || {};
  const mine = [course.instructorId, course.ownerUid, course.instructorUid, course.createdBy].includes(uid);
  if (!mine && !(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'هذا الكورس ليس لك');
  return { ok: true, courseId, ...content };
});
