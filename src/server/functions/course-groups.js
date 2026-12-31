'use strict';
/**
 * W-14 / SHR-29 — عرض الصحاب (كود مجموعة لكورس).
 *
 * الدوال دي التطبيقات بتناديها فعليًا (أسماء مستخرجة من libapp.so في APK 1.1.145):
 *   previewCourseGroupCode · createCourseGroupCode · purchaseCourseGroup
 *   setCourseGroupCodeActive · listCourseGroupCodes · validateCourseGroupMembers · listMyCourseGroupOrders
 *
 * العقد (وصل من كود أندرويد، ٣١ ديسمبر ٢٠٢٦):
 *   previewCourseGroupCode {courseId, code}      → {ok, code, memberCount, totalPrice, unitPrice, individualTotal, savings}
 *   validateCourseGroupMembers {courseId, code, memberPublicIds[]}
 *                                               → {ok, buyerPublicId, slots:[{index, message}], members:[{publicId, name, isBuyer}]}
 *   purchaseCourseGroup {courseId, code, memberPublicIds[], paymentMethod, phone?, source}
 *                                               → {pending?, paymentId|id|orderId, needsReceipt?}
 *   listCourseGroupCodes {courseId}             → {ok, unitPrice, codes:[...]}
 *   createCourseGroupCode {courseId, memberCount, totalPrice, code?} → نفس شكل preview
 *   setCourseGroupCodeActive {code, active}     → {active}
 *   listMyCourseGroupOrders {}                  → {ok, orders:[...]}
 *
 * المال: المشتري بيدفع مرة واحدة عن المجموعة (totalPrice). التطبيق **مبيبعتش مبلغ** — السيرفر
 * بيحسبه من الكود (payments/amounts.js → resolveCharge بالكود). التفعيل للمجموعة كلها بعد تأكيد الدفع فقط
 * (payments/entitlements.js → activateCourseGroupPurchase). أرضية الفرد بتتحقق قبل أي كتابة.
 */
const { onCall, HttpsError } = require('./shim').https;
const { db, FV, isAdminUid } = require('./session-shared');
const { optionalId } = require('./validate-id');
const pricing = require('./course-pricing');

const DAY = 86400000;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

const reqUid = (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  return uid;
};

function pick(data, keys) {
  const d = data || {};
  for (const k of keys) if (d[k] !== undefined && d[k] !== null && d[k] !== '') return d[k];
  return undefined;
}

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

const courseOwnerUid = (c) => String(c.instructorId || c.ownerUid || c.instructorUid || c.createdBy || c.uid || '');
const courseTitle = (c) => String(c.title || c.name || '');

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
  const maxUses = Number(c.maxUses || 0);
  const usedCount = Number(c.usedCount || 0);
  const exhausted = maxUses > 0 && usedCount >= maxUses;
  return { expired, exhausted, active: c.active === true && !expired && !exhausted };
}

/** الشكل الموحّد اللي الشاشات بتقراه. */
function offerView(c, course) {
  const st = codeState(c);
  const memberCount = Math.max(1, Number(c.memberCount || 1));
  const totalPrice = round2(c.totalPrice);
  const unitPrice = round2(totalPrice / memberCount);
  const individualTotal = course ? round2(Number(course.price || 0) * memberCount) : 0;
  const savings = round2(individualTotal - totalPrice);
  return {
    ok: st.active, code: c.code, courseId: c.courseId,
    memberCount, totalPrice, unitPrice, individualTotal, savings,
    active: st.active, expired: st.expired, exhausted: st.exhausted,
    stillCheaper: savings > 0,
    usesCount: Number(c.usedCount || 0), maxUses: Number(c.maxUses || 0),
    createdAtMs: Number(c.createdAtMs || 0), expiresAtMs: Number(c.expiresAtMs || 0),
    note: String(c.note || ''),
  };
}

/** أرضية الفرد — نفس دالة الملف المرجعي، وبتترمي قبل أي كتابة. */
async function checkFloor(courseId, totalPrice, memberCount) {
  return pricing.assertFriendsPriceAtLeastFloor({ courseId, totalPrice, memberCount });
}

async function publicIdOf(uid) {
  const u = (await db.collection('users').doc(uid).get()).data() || {};
  return String(u.publicId || '').toLowerCase();
}

/**
 * يحل أعضاء المجموعة من معرّفاتهم العامة (بدون المشتري).
 * بيرجّع slot لكل خانة: message فاضي = مقبول.
 */
async function resolveMembers(memberPublicIds, buyerUid, buyerPublicId, expected) {
  const raw = (Array.isArray(memberPublicIds) ? memberPublicIds : []).map((x) => String(x || '').trim().toLowerCase()).filter(Boolean);
  const seen = new Set();
  const slots = [];
  const members = [];
  for (let i = 0; i < expected; i++) {
    const pid = raw[i] || '';
    let message = '';
    let doc = null;
    if (!pid) message = 'معرّف العضو ناقص';
    else if (pid === String(buyerPublicId || '').toLowerCase()) message = 'ده معرّفك انت، مش بيتحسب ضمن الأعضاء';
    else if (seen.has(pid)) message = 'المعرّف مكرر';
    if (!message) {
      const q = await db.collection('users').where('publicId', '==', pid).limit(1).get();
      if (q.empty) message = 'مفيش حساب بالمعرّف ده';
      else {
        doc = q.docs[0];
        const u = doc.data() || {};
        if (doc.id === buyerUid) message = 'ده حسابك انت';
        else if (String(u.status || 'active') !== 'active') message = 'الحساب مش مفعّل';
      }
    }
    if (!message && doc) seen.add(pid);
    slots.push({ index: i, message });
    members.push({ publicId: pid, name: doc ? String((doc.data() || {}).name || (doc.data() || {}).fullName || '') : '', isBuyer: false, uid: doc ? doc.id : '' });
  }
  return { slots, members };
}

// ---------------------------------------------------------------- إنشاء كود
/** data: { courseId, memberCount, totalPrice, code? } */
exports.createCourseGroupCode = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const courseId = optionalId(pick(d, ['courseId', 'course_id']), 'courseId');
  if (!courseId) throw new HttpsError('invalid-argument', 'معرّف الكورس مطلوب');
  const course = await getCourse(courseId);
  const adm = await isAdminUid(uid);
  if (!adm && courseOwnerUid(course) !== uid) throw new HttpsError('permission-denied', 'الكورس مش بتاعك');

  const memberCount = Math.max(1, Math.floor(num(pick(d, ['memberCount', 'members', 'seats'])) || 2));
  let totalPrice = round2(num(pick(d, ['totalPrice', 'total', 'price', 'amount'])));
  const perMemberRaw = num(pick(d, ['perMemberPrice', 'perMember', 'perStudentPrice']));
  if (!(totalPrice > 0) && perMemberRaw > 0) totalPrice = round2(perMemberRaw * memberCount);
  if (!(totalPrice > 0)) throw new HttpsError('invalid-argument', 'إجمالي سعر العرض مطلوب');

  await checkFloor(courseId, totalPrice, memberCount);

  const wanted = String(pick(d, ['code']) || '').trim().toUpperCase();
  let code = '';
  if (wanted) {
    if (!/^[A-Z0-9]{4,16}$/.test(wanted)) throw new HttpsError('invalid-argument', 'الكود لازم 4-16 حرف/رقم إنجليزي');
    const exists = await db.collection('courseGroupCodes').doc(wanted).get();
    if (exists.exists) throw new HttpsError('already-exists', 'الكود مستخدم بالفعل');
    code = wanted;
  } else {
    code = await uniqueCode();
  }
  const days = Math.max(1, Math.floor(num(pick(d, ['expiresInDays', 'days', 'validityDays'])) || 30));
  const maxUses = Math.max(0, Math.floor(num(pick(d, ['maxUses', 'usageLimit', 'limit'])) || 0));
  const note = String(pick(d, ['note', 'description']) || '').slice(0, 300);
  const doc = {
    code, courseId, courseTitle: courseTitle(course),
    ownerUid: uid, ownerName: String(request.auth?.token?.name || ''),
    memberCount, totalPrice, perMember: round2(totalPrice / memberCount),
    active: true, maxUses, usedCount: 0, note,
    expiresAtMs: Date.now() + days * DAY, createdAtMs: Date.now(),
    createdAt: FV.serverTimestamp(), updatedAtMs: Date.now(),
  };
  await db.collection('courseGroupCodes').doc(code).set(doc, { merge: true });
  return offerView(doc, course);
});

// ---------------------------------------------------------------- معاينة (المشتري)
/** data: { courseId, code } */
exports.previewCourseGroupCode = onCall(async (request) => {
  const d = request.data || {};
  const { c } = await loadCode(pick(d, ['code', 'groupCode', 'courseGroupCode']));
  const courseId = optionalId(pick(d, ['courseId', 'course_id']), 'courseId');
  if (courseId && String(c.courseId || '') !== courseId) throw new HttpsError('failed-precondition', 'الكود مش للكورس ده');
  const course = await getCourse(String(c.courseId || '')).catch(() => null);
  const view = offerView({ ...c, code: c.code }, course);
  return { ...view, reason: view.ok ? '' : (view.expired ? 'انتهت صلاحية العرض' : view.exhausted ? 'العرض استنفد عدد مراته' : 'العرض مش مفعّل') };
});

// ---------------------------------------------------------------- التحقق من الأعضاء
/** data: { courseId, code, memberPublicIds[] } */
exports.validateCourseGroupMembers = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const { c } = await loadCode(pick(d, ['code', 'groupCode', 'courseGroupCode']));
  const st = codeState(c);
  if (!st.active) throw new HttpsError('failed-precondition', st.expired ? 'انتهت صلاحية العرض' : 'العرض مش مفعّل');
  const courseId = optionalId(pick(d, ['courseId', 'course_id']), 'courseId');
  if (courseId && String(c.courseId || '') !== courseId) throw new HttpsError('failed-precondition', 'الكود مش للكورس ده');
  const buyerPublicId = await publicIdOf(uid);
  const expected = Math.max(0, Number(c.memberCount || 1) - 1);
  const { slots, members } = await resolveMembers(pick(d, ['memberPublicIds', 'members', 'publicIds']), uid, buyerPublicId, expected);
  return { ok: true, buyerPublicId, slots, members: [{ publicId: buyerPublicId, name: String(request.auth?.token?.name || ''), isBuyer: true }, ...members] };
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
  return { active };
});

// ---------------------------------------------------------------- قوائم
/** data: { courseId } */
exports.listCourseGroupCodes = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const courseId = optionalId(pick(d, ['courseId', 'course_id']), 'courseId');
  if (!courseId) throw new HttpsError('invalid-argument', 'معرّف الكورس مطلوب');
  const course = await getCourse(courseId);
  const adm = await isAdminUid(uid);
  if (!adm && courseOwnerUid(course) !== uid) throw new HttpsError('permission-denied', 'الكورس مش بتاعك');
  const snap = await db.collection('courseGroupCodes').where('courseId', '==', courseId).limit(200).get();
  const codes = snap.docs.map((x) => offerView({ ...(x.data() || {}), code: x.id }, course))
    .sort((a, b) => b.createdAtMs - a.createdAtMs);
  const anyCode = codes.find((x) => x.active) || codes[0] || null;
  return { ok: true, unitPrice: anyCode ? anyCode.unitPrice : 0, codes };
});

/** كل طلبات المجموعات اللي المستخدم طرف فيها. */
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
      orderId: x.id, orderNumber: String(v.orderNumber || ''), code: String(v.code || ''),
      courseId: String(v.courseId || ''), courseTitle: String(v.courseTitle || ''),
      buyerUid: String(v.buyerUid || ''), memberCount: Number(v.memberCount || 0),
      unitPrice: round2(v.unitPrice), individualTotal: round2(v.individualTotal), totalPrice: round2(v.totalPrice),
      savings: round2(v.savings), status: String(v.status || ''), activationStatus: String(v.activationStatus || ''),
      activationError: String(v.activationError || ''), createdMs: Number(v.createdMs || 0),
      members: Array.isArray(v.members) ? v.members : [],
    });
  });
  const orders = [...map.values()].sort((a, b) => b.createdMs - a.createdMs);
  return { ok: true, orders };
});

// ---------------------------------------------------------------- الشراء
/**
 * data: { courseId, code, memberPublicIds[], paymentMethod, phone?, source }
 * المشتري بيدفع totalPrice مرة واحدة، والمبلغ بيتحدد من الكود على السيرفر (resolveCharge).
 */
exports.purchaseCourseGroup = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const { c } = await loadCode(pick(d, ['code', 'groupCode', 'courseGroupCode']));
  const st = codeState(c);
  if (!st.active) throw new HttpsError('failed-precondition', st.expired ? 'انتهت صلاحية العرض' : st.exhausted ? 'العرض استنفد عدد مراته' : 'العرض مش مفعّل');

  const courseId = optionalId(pick(d, ['courseId', 'course_id']), 'courseId') || String(c.courseId || '');
  if (String(c.courseId || '') !== courseId) throw new HttpsError('failed-precondition', 'الكود مش للكورس ده');
  const course = await getCourse(courseId);

  const memberCount = Math.max(1, Number(c.memberCount || 1));
  const totalPrice = round2(c.totalPrice);
  // W-14: الأرضية قبل أي كتابة أو نيّة دفع
  const floor = await checkFloor(courseId, totalPrice, memberCount);

  const buyerPublicId = await publicIdOf(uid);
  const expected = Math.max(0, memberCount - 1);
  const { slots, members } = await resolveMembers(pick(d, ['memberPublicIds', 'members', 'publicIds']), uid, buyerPublicId, expected);
  const bad = slots.filter((s) => s.message);
  if (bad.length) throw new HttpsError('invalid-argument', bad[0].message, { slots });
  if (expected > 0 && members.filter((m) => m.uid).length !== expected) throw new HttpsError('invalid-argument', 'عدد الأعضاء مش مطابق للعرض');

  const unitPrice = round2(totalPrice / memberCount);
  const individualTotal = round2(Number(course.price || 0) * memberCount);
  const orderRef = db.collection('courseGroupOrders').doc();
  const baseOrder = {
    orderId: orderRef.id, code: c.code, courseId, courseTitle: courseTitle(course),
    buyerUid: uid, buyerPublicId, ownerUid: String(c.ownerUid || ''),
    memberCount, unitPrice, individualTotal, totalPrice, savings: round2(individualTotal - totalPrice),
    members: [{ publicId: buyerPublicId, name: String(request.auth?.token?.name || ''), isBuyer: true, uid }, ...members.map((m) => ({ publicId: m.publicId, name: m.name, isBuyer: false, uid: m.uid }))],
    status: 'pending_payment', activationStatus: 'pending', activationError: '',
    createdMs: Date.now(), createdAt: FV.serverTimestamp(),
  };

  // نفس مسار دفع الكورس: adapter.createIntent + resolveCharge (المبلغ من الكود، مش من العميل)
  let intent = null;
  let providerError = '';
  try {
    const adapter = require('../payments/adapter');
    const rawMethod = String(pick(d, ['paymentMethod', 'method']) || 'balance').trim();
    const method = await resolveGatewayMethod(rawMethod);
    intent = await adapter.createIntent({
      uid, service: 'course', refId: courseId,
      meta: { groupCode: c.code, memberCount, memberPublicIds: members.map((m) => m.publicId) },
      method, source: String(d.source || 'app'),
      customer: { name: request.auth?.token?.name || '', email: request.auth?.token?.email || '', phone: String(d.phone || '') },
      idempotencyKey: `gc_${uid}_${c.code}_${Date.now()}`,
    });
  } catch (e) {
    providerError = String(e?.message || e || 'تعذر بدء عملية الدفع');
    const code = String(e?.code || '');
    if (!code.startsWith('config/provider-not-ready') && !code.startsWith('invalid/method')) {
      throw new HttpsError('failed-precondition', providerError);
    }
  }

  if (!intent) {
    // قرار محمد ٣١ ديسمبر: مفيش مسار إيصال دلوقتي — رسالة واضحة للمستخدم، ومفيش أي كتابة ولا استحقاق.
    const msg = require('../payments/settings').PAYMENT_UNAVAILABLE_MESSAGE;
    await orderRef.set({ ...baseOrder, status: 'payment_unavailable', needsReceipt: false, activationError: providerError }, { merge: true });
    throw new HttpsError('failed-precondition', msg, { cause: providerError, fix: 'ضبط إعدادات Paymob من لوحة التحكم ← إعدادات الدفع.', perMember: floor.perMember, memberCount, totalPrice });
  }

  await orderRef.set({ ...baseOrder, paymentId: intent.paymentId, orderNumber: intent.orderNumber, checkoutUrl: intent.checkoutUrl || '', status: 'pending_verification', amount: intent.amount, currency: intent.currency }, { merge: true });
  return { pending: true, paymentId: intent.paymentId, id: intent.paymentId, orderId: orderRef.id, orderNumber: intent.orderNumber, checkoutUrl: intent.checkoutUrl || '', amount: intent.amount, currency: intent.currency, needsReceipt: false };
});

/**
 * paymentMethod من التطبيق: 'balance' (الاسم القديم = بوابة الدفع أونلاين، مش المحفظة)
 * أو معرّف مستند من paymentMethods فعّال. بنحوّله لمفتاح وسيلة معروف للبوابة.
 */
async function resolveGatewayMethod(raw) {
  const key = String(raw || '').trim();
  const cfg = await require('../payments/settings').loadPaymentSettings();
  const active = (cfg.methods || []).filter((m) => m && m.active !== false);
  const fallbackKey = (active[0] && active[0].key) || 'card';
  if (!key || key.toLowerCase() === 'balance' || key.toLowerCase() === 'wallet') return fallbackKey;
  if (active.some((m) => m.key === key)) return key;
  // معرّف من كollektion paymentMethods
  const snap = await db.collection('paymentMethods').doc(key).get().catch(() => null);
  if (snap && snap.exists) {
    const m = snap.data() || {};
    if (m.active === true) {
      const wanted = String(m.key || m.method || m.provider || '').trim();
      if (wanted && active.some((x) => x.key === wanted)) return wanted;
      return fallbackKey;
    }
  }
  return fallbackKey;
}

// ---------------------------------------------------------------- التفعيل بعد تأكيد الدفع
/**
 * بيناديها payments/entitlements.js بعد تأكيد الدفع فقط.
 * بتفعّل الكورس للمشتري وكل الأعضاء، وبتحدّث الطلب والكود. idempotent على paymentId.
 */
async function activateCourseGroupPurchase({ paymentId, buyerUid, courseId, groupCode, memberPublicIds = [], memberCount = 1, amount = 0, orderNumber = '', paymentMethod = '' }) {
  const code = String(groupCode || '').trim().toUpperCase();
  if (!buyerUid || !courseId) return { ok: false, details: 'بيانات الشراء ناقصة' };
  const total = round2(amount);
  const count = Math.max(1, Number(memberCount) || 1);
  const unit = round2(total / count);

  const orderQ = await db.collection('courseGroupOrders').where('paymentId', '==', String(paymentId || '')).limit(1).get();
  const orderDoc = orderQ.empty ? null : orderQ.docs[0];
  const order = orderDoc ? (orderDoc.data() || {}) : {};
  const members = Array.isArray(order.members) && order.members.length
    ? order.members
    : [{ publicId: '', name: '', isBuyer: true, uid: buyerUid }, ...(memberPublicIds || []).map((p) => ({ publicId: String(p || ''), name: '', isBuyer: false, uid: '' }))];

  const uids = new Set([buyerUid, ...members.map((m) => m.uid).filter(Boolean)]);
  // لو الأعضاء اتحلّوا وقت الشراء مش موجودين، بنحلهم من المعرّف العام
  if (uids.size < members.length) {
    for (const m of members) {
      if (m.uid) continue;
      const pid = String(m.publicId || '').toLowerCase();
      if (!pid) continue;
      const q = await db.collection('users').where('publicId', '==', pid).limit(1).get();
      if (!q.empty) uids.add(q.docs[0].id);
    }
  }

  let cv = null;
  try { cv = require('./course-validity'); } catch (_) { cv = null; }
  const batch = db.batch();
  for (const memberUid of uids) {
    const isBuyer = memberUid === buyerUid;
    batch.set(db.collection('purchases').doc(`${memberUid}_${courseId}`), {
      uid: memberUid, courseId, status: 'completed', amountPaid: unit,
      paymentId: String(paymentId || ''), orderNumber: String(orderNumber || ''),
      paymentMethod: String(paymentMethod || ''), source: 'group_code',
      groupCode: code, groupMemberCount: count, groupTotalPaid: total,
      groupPaidBy: isBuyer ? buyerUid : '', groupBuyerUid: buyerUid,
      purchasedAt: FV.serverTimestamp(), updatedAt: FV.serverTimestamp(),
    }, { merge: true });
  }
  if (orderDoc) {
    batch.set(orderDoc.ref, {
      status: 'completed', activationStatus: 'applied', activationError: '',
      members: members.map((m) => ({ ...m })), updatedAt: FV.serverTimestamp(), completedAtMs: Date.now(),
    }, { merge: true });
  }
  if (code) {
    batch.set(db.collection('courseGroupCodes').doc(code), { usedCount: FV.increment(1), lastUsedAtMs: Date.now() }, { merge: true });
  }
  await batch.commit();

  if (cv && typeof cv.stampPurchaseExpiry === 'function') {
    for (const memberUid of uids) {
      try { await cv.stampPurchaseExpiry(db(), memberUid, courseId); } catch (e) { /* best effort */ }
    }
  }
  return { ok: true, activated: uids.size, code };
}
exports.activateCourseGroupPurchase = activateCourseGroupPurchase;
