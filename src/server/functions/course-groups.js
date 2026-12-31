'use strict';
/**
 * W-14 / SHR-29 — عرض الصحاب (كود مجموعة لكورس).
 *
 * التطبيقات (أندرويد/ويندوز) بتنادي الدوال دي فعليًا، وكانت كلها 404 على السيرفر:
 *   previewCourseGroupCode · createCourseGroupCode · purchaseCourseGroup
 *   setCourseGroupCodeActive · listCourseGroupCodes · validateCourseGroupMembers · listMyCourseGroupOrders
 * (المصدر: أسماء الدوال المستخرجة من libapp.so في APK 1.1.145 + ملف الأوامر W-14.)
 *
 * القاعدة المالية (W-14): سعر الفرد = إجمالي العرض ÷ عدد الطلاب، ولازم يكون >= أرضية شريحة سعة الكورس.
 * الرفض برسالة «إجمالي سعر العرض أقل من الحد الأدنى للشريحة» من course-pricing.assertFriendsPriceAtLeastFloor.
 *
 * مجموعات جديدة: courseGroupCodes/{CODE} و courseGroupOrders/{id} — مفيش أي هجرة أو تعديل على داتا موجودة.
 */
const { onCall, HttpsError } = require('./shim').https;
const { db, FV, isAdminUid } = require('./session-shared');
const { optionalId } = require('./validate-id');
const pricing = require('./course-pricing');

const DAY = 86400000;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // بدون حروف/أرقام متلخبطة
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const reqUid = (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  return uid;
};

/** أول قيمة موجودة من عدة أسماء حقول — العملاء مختلفين في التسمية. */
function pick(data, keys) {
  const d = data || {};
  for (const k of keys) {
    if (d[k] !== undefined && d[k] !== null && d[k] !== '') return d[k];
  }
  return undefined;
}

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

function genCode(len = 8) {
  let out = '';
  for (let i = 0; i < len; i++) out += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  return out;
}

async function uniqueCode() {
  for (let i = 0; i < 6; i++) {
    const code = genCode();
    const snap = await db.collection('courseGroupCodes').doc(code).get();
    if (!snap.exists) return code;
  }
  throw new HttpsError('internal', 'تعذر توليد كود فريد، جرّب تاني');
}

async function getCourse(courseId) {
  const snap = await db.collection('courses').doc(courseId).get();
  if (!snap.exists) throw new HttpsError('not-found', 'الكورس غير موجود');
  return { id: snap.id, ...(snap.data() || {}) };
}

function courseOwnerUid(c) {
  return String(c.instructorId || c.ownerUid || c.instructorUid || c.createdBy || c.uid || '');
}

async function loadCode(raw) {
  const code = String(raw || '').trim().toUpperCase();
  if (!code) throw new HttpsError('invalid-argument', 'كود العرض مطلوب');
  const ref = db.collection('courseGroupCodes').doc(code);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'كود العرض غير موجود');
  return { code, ref, c: snap.data() || {} };
}

function codeState(c) {
  const now = Date.now();
  const expired = Number(c.expiresAtMs || 0) > 0 && now > Number(c.expiresAtMs);
  const active = c.active === true && !expired;
  const maxUses = Number(c.maxUses || 0);
  const usedCount = Number(c.usedCount || 0);
  const exhausted = maxUses > 0 && usedCount >= maxUses;
  return { expired, active: active && !exhausted, exhausted, seatsLeft: maxUses > 0 ? Math.max(0, maxUses - usedCount) : null };
}

function offerView(c) {
  const st = codeState(c);
  return {
    code: c.code, courseId: c.courseId, courseTitle: String(c.courseTitle || ''),
    memberCount: Number(c.memberCount || 0), totalPrice: round2(c.totalPrice),
    perMember: round2(c.perMember), floor: round2(c.floor), tier: c.tier || null,
    active: st.active, expired: st.expired, exhausted: st.exhausted, seatsLeft: st.seatsLeft,
    maxUses: Number(c.maxUses || 0), usedCount: Number(c.usedCount || 0),
    expiresAtMs: Number(c.expiresAtMs || 0), ownerUid: c.ownerUid, ownerName: String(c.ownerName || ''),
    note: String(c.note || ''),
  };
}

/** W-14: التحقق الموحّد — بيرمي failed-precondition لو السعر تحت الأرضية. */
async function checkFloor(courseId, totalPrice, memberCount) {
  return pricing.assertFriendsPriceAtLeastFloor({ courseId, totalPrice, memberCount });
}

// ---------------------------------------------------------------- إنشاء كود عرض
/** data: { courseId, memberCount|members|seats, totalPrice|price|amount | perMemberPrice, expiresInDays?, maxUses?, code?, note? } */
exports.createCourseGroupCode = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const courseId = optionalId(pick(d, ['courseId', 'course_id', 'course']), 'courseId');
  if (!courseId) throw new HttpsError('invalid-argument', 'معرّف الكورس مطلوب');
  const course = await getCourse(courseId);
  const adm = await isAdminUid(uid);
  if (!adm && courseOwnerUid(course) !== uid) throw new HttpsError('permission-denied', 'الكورس مش بتاعك');

  const memberCount = Math.max(1, Math.floor(num(pick(d, ['memberCount', 'members', 'seats', 'studentsCount', 'count'])) || 2));
  const perMemberRaw = num(pick(d, ['perMemberPrice', 'perMember', 'perStudentPrice', 'pricePerMember']));
  let totalPrice = num(pick(d, ['totalPrice', 'total', 'price', 'amount']));
  if (!(totalPrice > 0) && perMemberRaw > 0) totalPrice = round2(perMemberRaw * memberCount);
  if (!(totalPrice > 0)) throw new HttpsError('invalid-argument', 'إجمالي سعر العرض مطلوب');
  totalPrice = round2(totalPrice);

  // W-14: أرضية الفرد للشريحة — بيتم الرفض هنا قبل أي كتابة
  const floorCheck = await checkFloor(courseId, totalPrice, memberCount);

  const days = Math.max(1, Math.floor(num(pick(d, ['expiresInDays', 'days', 'validityDays'])) || 30));
  const expiresAtMs = num(pick(d, ['expiresAtMs', 'expiresAt'])) || Date.now() + days * DAY;
  const maxUses = Math.max(0, Math.floor(num(pick(d, ['maxUses', 'usageLimit', 'limit'])) || 0));
  const note = String(pick(d, ['note', 'description']) || '').slice(0, 300);
  const wanted = String(pick(d, ['code']) || '').trim().toUpperCase();
  const code = wanted && /^[A-Z0-9]{4,16}$/.test(wanted) ? wanted : await uniqueCode();
  if (wanted && code === wanted) {
    const exists = await db.collection('courseGroupCodes').doc(code).get();
    if (exists.exists) throw new HttpsError('already-exists', 'الكود مستخدم بالفعل');
  }

  const doc = {
    code, courseId, courseTitle: String(course.title || course.name || ''),
    ownerUid: uid, ownerName: String(request.auth?.token?.name || ''),
    memberCount, totalPrice, perMember: round2(totalPrice / memberCount),
    floor: round2(floorCheck.floor), tier: floorCheck.tier,
    active: true, maxUses, usedCount: 0, expiresAtMs, note,
    createdAtMs: Date.now(), createdAt: FV.serverTimestamp(), updatedAtMs: Date.now(),
  };
  await db.collection('courseGroupCodes').doc(code).set(doc, { merge: true });
  return { ok: true, ...offerView(doc) };
});

// ---------------------------------------------------------------- معاينة كود (المشتري)
/** data: { code } */
exports.previewCourseGroupCode = onCall(async (request) => {
  const d = request.data || {};
  const { c } = await loadCode(pick(d, ['code', 'groupCode', 'courseGroupCode']));
  const view = offerView(c);
  const course = await getCourse(String(c.courseId || '')).catch(() => null);
  return {
    ok: view.active,
    ...view,
    courseTitle: String(c.courseTitle || (course && (course.title || course.name)) || ''),
    coursePrice: course ? round2(course.price) : 0,
    courseCoverUrl: String((course && (course.coverUrl || course.imageUrl)) || ''),
    reason: view.active ? '' : (view.expired ? 'انتهت صلاحية العرض' : view.exhausted ? 'العرض استنفد عدد مراته' : 'العرض مش مفعّل'),
  };
});

// ---------------------------------------------------------------- التحقق من عدد الأفراد
/** data: { code, memberCount?, totalPrice? } — يرجّع سعر الفرد والأرضية للعدد المطلوب. */
exports.validateCourseGroupMembers = onCall(async (request) => {
  const d = request.data || {};
  const { c } = await loadCode(pick(d, ['code', 'groupCode', 'courseGroupCode']));
  const st = codeState(c);
  if (!st.active) throw new HttpsError('failed-precondition', st.expired ? 'انتهت صلاحية العرض' : 'العرض مش مفعّل');
  const memberCount = Math.max(1, Math.floor(num(pick(d, ['memberCount', 'members', 'seats', 'count'])) || Number(c.memberCount || 0) || 1));
  const totalPrice = num(pick(d, ['totalPrice', 'total', 'price', 'amount'])) || round2(Number(c.perMember || 0) * memberCount);
  const check = await checkFloor(String(c.courseId), totalPrice, memberCount);
  return { ok: true, ...check, memberCount, totalPrice: round2(totalPrice) };
});

// ---------------------------------------------------------------- تفعيل/إيقاف
/** data: { code, active } */
exports.setCourseGroupCodeActive = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const { code, ref, c } = await loadCode(pick(d, ['code', 'groupCode', 'courseGroupCode']));
  const adm = await isAdminUid(uid);
  if (!adm && String(c.ownerUid || '') !== uid) throw new HttpsError('permission-denied', 'الكود مش بتاعك');
  const active = d.active === undefined ? !(c.active === true) : d.active === true;
  await ref.set({ active, updatedAtMs: Date.now(), updatedBy: uid }, { merge: true });
  return { ok: true, code, active };
});

// ---------------------------------------------------------------- قوائم
/** data: { courseId? , includeInactive? } */
exports.listCourseGroupCodes = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const courseId = optionalId(pick(d, ['courseId', 'course_id']), 'courseId');
  const adm = await isAdminUid(uid);
  let q = db.collection('courseGroupCodes');
  if (!adm) q = q.where('ownerUid', '==', uid);
  if (courseId) q = q.where('courseId', '==', courseId);
  const snap = await q.limit(200).get();
  const rows = snap.docs.map((x) => offerView({ ...(x.data() || {}), code: x.id }))
    .filter((r) => d.includeInactive === true || r.active || r.expired === false)
    .sort((a, b) => Number(b.expiresAtMs || 0) - Number(a.expiresAtMs || 0));
  return { ok: true, rows, count: rows.length };
});

/** طلبات/عروض الصحاب اللي المستخدم طرف فيها (مشتري أو صاحب الكود). */
exports.listMyCourseGroupOrders = onCall(async (request) => {
  const uid = reqUid(request);
  const [asBuyer, asOwner] = await Promise.all([
    db.collection('courseGroupOrders').where('buyerUid', '==', uid).limit(100).get(),
    db.collection('courseGroupOrders').where('ownerUid', '==', uid).limit(100).get(),
  ]);
  const map = new Map();
  [...asBuyer.docs, ...asOwner.docs].forEach((x) => {
    const v = x.data() || {};
    map.set(x.id, {
      id: x.id, code: v.code, courseId: v.courseId, courseTitle: String(v.courseTitle || ''),
      memberCount: Number(v.memberCount || 0), totalPrice: round2(v.totalPrice), perMember: round2(v.perMember),
      status: String(v.status || ''), buyerUid: v.buyerUid, ownerUid: v.ownerUid,
      paymentId: String(v.paymentId || ''), orderNumber: String(v.orderNumber || ''),
      createdAtMs: Number(v.createdAtMs || 0),
    });
  });
  const rows = [...map.values()].sort((a, b) => b.createdAtMs - a.createdAtMs);
  return { ok: true, rows, count: rows.length };
});

// ---------------------------------------------------------------- الشراء
/**
 * data: { code, memberCount?, method?, source? }
 * الملاحظة المهمة: مسار الدفع الجماعي لسه مش مفعّل على السيرفر (مفيش service باسم group_course
 * في payments/amounts.js، وتفعيل N طالب بعد الدفع محتاج منطق entitlement جديد).
 * الدالة بتتحقق من الكود والأرضية وترجّع سبب واضح بدل 404، ومش بتنشئ أي عملية دفع ولا نيّة دفع.
 */
exports.purchaseCourseGroup = onCall(async (request) => {
  reqUid(request);
  const d = request.data || {};
  const { c } = await loadCode(pick(d, ['code', 'groupCode', 'courseGroupCode']));
  const st = codeState(c);
  if (!st.active) throw new HttpsError('failed-precondition', st.expired ? 'انتهت صلاحية العرض' : 'العرض مش مفعّل');
  const memberCount = Math.max(1, Math.floor(num(pick(d, ['memberCount', 'members', 'seats', 'count'])) || Number(c.memberCount || 0) || 1));
  const totalPrice = num(pick(d, ['totalPrice', 'total', 'price', 'amount'])) || round2(Number(c.perMember || 0) * memberCount);
  const check = await checkFloor(String(c.courseId), totalPrice, memberCount);
  throw new HttpsError('failed-precondition', 'الشراء الجماعي مش مفعّل على السيرفر لحد ما بوابة الدفع للعرض تتفتح', {
    code: 'group_purchase_not_enabled', perMember: check.perMember, floor: check.floor, memberCount, totalPrice: round2(totalPrice),
  });
});
