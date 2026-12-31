/**
 * المسودات وإرسالها للمراجعة — SHR-38 (الاستفهام) و SHR-37 (الكورس).
 *
 * القاعدة: المسودة حالة حقيقية في الكود، مش نص.
 *   الاستفهام: draft → (submitIstifhamDraft) → pending_approval → (withdrawIstifhamDraft) → draft
 *              وبعد الإرسال ممنوع أي تعديل نهائيًا (أي تعديل = عرض جديد).
 *   الكورس:    draft → (submitCourseForReview) → pending → (withdrawCourseForReview) → draft
 *              والمقبول/المرفوض/المنشور ممنوع يتعدّل نهائيًا.
 * كل الكتابة هنا على السيرفر (Admin SDK)؛ القواعد بتمنع العميل من الكتابة المباشرة.
 */
const { onCall, HttpsError } = require('./shim').https;
const { optionalId } = require('./validate-id');
const categories = require('./categories');
const admin = require('firebase-admin');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;
const MIN_PRICE = 50;

const reqUid = (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  return uid;
};
async function meOf(uid) {
  return (await db.collection('users').doc(uid).get()).data() || {};
}
async function isAdminUid(uid) {
  const p = await meOf(uid);
  return p.isAdmin === true || p.role === 'admin';
}
const cleanFields = (fields) => {
  const out = {};
  const src = fields && typeof fields === 'object' ? fields : {};
  for (const [k, v] of Object.entries(src)) {
    if (k === 'status' || k === 'mustafhemId' || k === 'ownerUid' || k === 'createdAt' || k === 'submittedAtMs') continue; // لا يغيّرها العميل
    if (v === undefined) continue;
    out[k] = typeof v === 'string' ? v.slice(0, 2000) : v;
  }
  return out;
};

// ---------------------------------------------------------------- SHR-38: الاستفهام
async function loadOwnIstifham(uid, requestId) {
  const id = String(requestId || '').trim();
  if (!id) throw new HttpsError('invalid-argument', 'معرّف الاستفهام غير صحيح');
  const ref = db.collection('istifhams').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'الاستفهام غير موجود');
  const r = snap.data() || {};
  if (r.mustafhemId !== uid && !(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'هذا الاستفهام ليس لك');
  return { ref, r, id };
}

/** حفظ/تعديل مسودة استفهام. data: { requestId?, fields: {...} } */
exports.saveIstifhamDraft = onCall(async (request) => {
  const uid = reqUid(request);
  const fields = cleanFields(request.data?.fields ?? request.data);
  // التصنيف الموحّد: بنتحقق منه قبل أي كتابة (قيمة مش من الجدول ⇒ invalid-argument)
  const cat = categories.categoryFields({ ...(request.data || {}), ...(fields || {}) }, { label: 'تصنيف الاستفهام' });
  if (cat) Object.assign(fields, cat);
  const price = Number(fields.amount);
  if (!Number.isFinite(price) || price < MIN_PRICE) throw new HttpsError('invalid-argument', `السعر لا يقل عن ${MIN_PRICE} جنيه`);
  if (!String(fields.title || '').trim()) throw new HttpsError('invalid-argument', 'اكتب عنوان الاستفهام');
  const requestId = optionalId(request.data?.requestId, 'requestId');
  const now = Date.now();
  if (!requestId) {
    const me = await meOf(uid);
    const ref = db.collection('istifhams').doc();
    await ref.set({
      ...fields, amount: price, originalAmount: price, status: 'draft', mustafhemId: uid,
      mustafhemName: String(me.name || me.fullName || 'مستخدم'),
      createdAt: FV.serverTimestamp(), createdAtMs: now, updatedAtMs: now, updatedAt: FV.serverTimestamp(),
    });
    return { ok: true, requestId: ref.id, status: 'draft' };
  }
  const { ref, r } = await loadOwnIstifham(uid, requestId);
  if (r.status !== 'draft') throw new HttpsError('failed-precondition', 'الاستفهام اتقدّم للمراجعة ومينفعش يتعدّل. اعمله عرض جديد أو اسحبه للمسودة الأول.');
  await ref.update({ ...fields, amount: price, updatedAtMs: now, updatedAt: FV.serverTimestamp() });
  return { ok: true, requestId, status: 'draft' };
});

/** إرسال المسودة للمراجعة (نهائي: ممنوع أي تعديل بعدها). data: { requestId } */
exports.submitIstifhamDraft = onCall(async (request) => {
  const uid = reqUid(request);
  const { ref, r, id } = await loadOwnIstifham(uid, request.data?.requestId);
  if (r.status !== 'draft') throw new HttpsError('failed-precondition', 'الاستفهام مش مسودة، مينفعش يتبعت تاني');
  const price = Number(r.amount);
  if (!Number.isFinite(price) || price < MIN_PRICE) throw new HttpsError('failed-precondition', `السعر لا يقل عن ${MIN_PRICE} جنيه`);
  if (!String(r.title || '').trim()) throw new HttpsError('failed-precondition', 'اكتب عنوان الاستفهام');
  const now = Date.now();
  await ref.update({ status: 'pending_approval', submittedAtMs: now, submittedAt: FV.serverTimestamp(), updatedAtMs: now });
  return { ok: true, requestId: id, status: 'pending_approval', submittedAtMs: now };
});

/** سحب المسودة من المراجعة (بترجع قابلة للتعديل). data: { requestId } */
exports.withdrawIstifhamDraft = onCall(async (request) => {
  const uid = reqUid(request);
  const { ref, r, id } = await loadOwnIstifham(uid, request.data?.requestId);
  if (r.status !== 'pending_approval') throw new HttpsError('failed-precondition', 'السحب متاح للاستفهام اللي لسه في المراجعة بس');
  const offers = await ref.collection('offers').limit(1).get();
  if (!offers.empty) throw new HttpsError('failed-precondition', 'وصل عروض على الاستفهام، مينفعش يتسحب. تواصل مع الدعم.');
  const now = Date.now();
  await ref.update({ status: 'draft', withdrawnAtMs: now, submittedAtMs: FV.delete(), updatedAtMs: now, updatedAt: FV.serverTimestamp() });
  return { ok: true, requestId: id, status: 'draft' };
});

// ---------------------------------------------------------------- SHR-37: مسودة الكورس
async function loadOwnCourse(uid, courseId) {
  const id = String(courseId || '').trim();
  if (!id) throw new HttpsError('invalid-argument', 'معرّف الكورس غير صحيح');
  const ref = db.collection('courses').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'الكورس غير موجود');
  const c = snap.data() || {};
  const mine = [c.instructorId, c.ownerUid, c.instructorUid, c.createdBy].includes(uid);
  if (!mine && !(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'هذا الكورس ليس لك');
  return { ref, c, id };
}

/** حفظ مسودة كورس (إنشاء أو تعديل). data: { courseId?, fields: {...} } */
exports.saveCourseDraft = onCall(async (request) => {
  const uid = reqUid(request);
  const me = await meOf(uid);
  if (!(me.role === 'mufhem' || me.mode === 'mofahhem' || me.isAdmin === true || me.role === 'admin')) throw new HttpsError('permission-denied', 'إنشاء الكورسات للمُفهمين فقط');
  const fields = cleanFields(request.data?.fields ?? request.data);
  const catCourse = categories.categoryFields({ ...(request.data || {}), ...(fields || {}) }, { label: 'تصنيف الكورس' });
  if (catCourse) Object.assign(fields, catCourse);
  const courseId = optionalId(request.data?.courseId, 'courseId');
  const now = Date.now();
  if (!courseId) {
    const title = String(fields.title || '').trim();
    if (title.length < 3) throw new HttpsError('invalid-argument', 'عنوان الكورس قصير جدًا');
    const ref = db.collection('courses').doc();
    await ref.set({
      ...fields, title, instructorId: uid, ownerUid: uid, instructorName: String(me.name || me.fullName || ''),
      status: 'draft', isPublished: false, createdAt: FV.serverTimestamp(), createdAtMs: now, updatedAtMs: now, updatedAt: FV.serverTimestamp(),
    });
    return { ok: true, courseId: ref.id, status: 'draft', isPublished: false };
  }
  const { ref, c } = await loadOwnCourse(uid, courseId);
  if (c.status !== 'draft' || c.isPublished === true) throw new HttpsError('failed-precondition', 'الكورس اتقدّم للمراجعة أو اتنشر، مينفعش يتعدّل كمسودة. اعمل نسخة جديدة.');
  await ref.update({ ...fields, updatedAtMs: now, updatedAt: FV.serverTimestamp() });
  return { ok: true, courseId, status: 'draft', isPublished: false };
});

/** إرسال الكورس للمراجعة. data: { courseId } */
exports.submitCourseForReview = onCall(async (request) => {
  const uid = reqUid(request);
  const { ref, c, id } = await loadOwnCourse(uid, request.data?.courseId);
  if (c.status !== 'draft' || c.isPublished === true) throw new HttpsError('failed-precondition', 'الكورس مش مسودة، مينفعش يتبعت للمراجعة');
  if (!String(c.title || '').trim()) throw new HttpsError('failed-precondition', 'الكورس بدون عنوان');
  const now = Date.now();
  await ref.update({ status: 'pending', isPublished: false, submittedAtMs: now, submittedAt: FV.serverTimestamp(), updatedAtMs: now });
  return { ok: true, courseId: id, status: 'pending', isPublished: false, submittedAtMs: now };
});

/** سحب الكورس من المراجعة قبل القرار (يرجع مسودة قابلة للتعديل). data: { courseId } */
exports.withdrawCourseForReview = onCall(async (request) => {
  const uid = reqUid(request);
  const { ref, c, id } = await loadOwnCourse(uid, request.data?.courseId);
  if (c.status !== 'pending' || c.isPublished === true) throw new HttpsError('failed-precondition', 'السحب متاح للكورس اللي لسه في المراجعة بس');
  const now = Date.now();
  await ref.update({ status: 'draft', withdrawnAtMs: now, submittedAtMs: FV.delete(), updatedAtMs: now, updatedAt: FV.serverTimestamp() });
  return { ok: true, courseId: id, status: 'draft', isPublished: false };
});

/** SHR-38 (W-15): سحب العرض بعد الإرسال وقبل القبول — من السيرفر. */
exports.withdrawOffer = onCall(async (request) => {
  const uid = reqUid(request);
  const requestId = optionalId(request.data?.requestId, 'requestId');
  const offerId = optionalId(request.data?.offerId, 'offerId');
  if (!requestId || !offerId) throw new HttpsError('invalid-argument', 'الاستفهام والعرض مطلوبين');
  const iRef = db.collection('istifhams').doc(requestId);
  const oRef = iRef.collection('offers').doc(offerId);
  const oSnap = await oRef.get();
  if (!oSnap.exists) throw new HttpsError('not-found', 'العرض غير موجود');
  const o = oSnap.data() || {};
  if (String(o.mufhemId || '') !== uid) throw new HttpsError('permission-denied', 'العرض مش بتاعك');
  const st = String(o.status || 'pending');
  if (['accepted', 'paid', 'completed'].includes(st)) throw new HttpsError('failed-precondition', 'مينفعش تسحب عرض مقبول أو مدفوع');
  const now = Date.now();
  await oRef.update({ status: 'withdrawn', withdrawnAtMs: now, withdrawnAt: FV.serverTimestamp() });
  const i = (await iRef.get()).data() || {};
  if (String(i.acceptedOfferId || '') === offerId) {
    await iRef.set({ acceptedOfferId: FV.delete(), acceptedAt: FV.delete(), acceptedAtMs: FV.delete() }, { merge: true });
  }
  return { ok: true, offerId, status: 'withdrawn' };
});

module.exports = Object.assign(exports, { _drafts: { MIN_PRICE } });

/**
 * إنشاء استفهام في خطوة واحدة (التطبيقات بتنادي الاسم ده — كان 404).
 * data: { ...حقول الاستفهام، categoryGroupId?, categoryOptionId?, categoryOtherText?, draft? }
 * التصنيف بيتحقق منه قبل أي كتابة. draft=true ⇒ مسودة، وإلا ⇒ pending_approval للمراجعة.
 */
exports.createIstifhamRequest = onCall(async (request) => {
  const uid = reqUid(request);
  const fields = cleanFields(request.data?.fields ?? request.data);
  const cat = categories.categoryFields({ ...(request.data || {}), ...(fields || {}) }, { label: 'تصنيف الاستفهام' });
  if (cat) Object.assign(fields, cat);
  const price = Number(fields.amount);
  if (!Number.isFinite(price) || price < MIN_PRICE) throw new HttpsError('invalid-argument', `السعر لا يقل عن ${MIN_PRICE} جنيه`);
  const title = String(fields.title || '').trim();
  if (title.length < 3) throw new HttpsError('invalid-argument', 'اكتب عنوان الاستفهام');
  const me = await meOf(uid);
  const status = request.data?.draft === true ? 'draft' : 'pending_approval';
  const now = Date.now();
  const ref = db.collection('istifhams').doc();
  await ref.set({
    ...fields, title, amount: price, originalAmount: price, status,
    mustafhemId: uid, mustafhemName: String(me.name || me.fullName || 'مستخدم'),
    createdAt: FV.serverTimestamp(), createdAtMs: now, updatedAtMs: now, updatedAt: FV.serverTimestamp(),
  });
  return { ok: true, requestId: ref.id, id: ref.id, status };
});
