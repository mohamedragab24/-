'use strict';

/**
 * توثيق بيانات حساب الإدارة (إيميل + رقم) — ٣ دوال لتطبيق أندرويد.
 *
 *  - getAdminContactState   : حالة الربط + الخطوة الجاهزة (nextStep) + أي كود معلّق.
 *  - requestAdminContactOtp : يبعت كود على القناة المطلوبة (واتساب عبر whatsapp-otp، إيميل عبر مسار Infobip).
 *  - verifyAdminContactOtp  : يتحقق من الكود، ولو العملية تغيير بيمشي لخطوة القيمة الجديدة.
 *
 * قواعد: الكود يتخزن **هاش** بس، TTL ٥ دقايق، ٣ محاولات، ٣٠ ثانية بين الطلبات،
 * ومفيش رد بيرجّع القيمة الكاملة للإيميل/الرقم — مقنّعة بس.
 */

const crypto = require('crypto');
const admin = require('firebase-admin');
const { onCall, HttpsError } = require('./shim').https;
const { _maskEmail: maskEmail, _maskPhone: maskPhone, _sendViaInfobip: sendViaInfobip } = require('./security');
const { toWaNumber, _deliverOtp: deliverWhatsapp } = require('./whatsapp-otp');

const COL = 'adminContactOtps';
const TTL_MS = 5 * 60 * 1000;          // صلاحية الكود
const OLD_VERIFIED_TTL_MS = 10 * 60 * 1000; // مهلة إدخال القيمة الجديدة بعد تأكيد القديمة
const MAX_ATTEMPTS = 3;
const MIN_GAP_MS = 30 * 1000;
const CODE_LENGTH = 6;
const ACTIONS = ['bind_email', 'bind_phone', 'change_email', 'change_phone'];

const FV = admin.firestore.FieldValue;
const db = () => admin.firestore();
const str = (v) => String(v == null ? '' : v).trim();
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const normEmail = (v) => str(v).toLowerCase();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const now = () => Date.now();

const isEmailAction = (a) => a === 'bind_email' || a === 'change_email';
const channelOf = (a) => (isEmailAction(a) ? 'email' : 'whatsapp');
const newKindOf = (a) => (isEmailAction(a) ? 'new_email' : 'new_phone');
const regKindOf = (a) => (isEmailAction(a) ? 'registered_email' : 'registered_phone');

/** المالك/الأدمن على حسابه هو بس — مفيش uid في البارامترات */
async function requireAdminSelf(request) {
  const uid = request?.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول');
  const snap = await db().collection('users').doc(uid).get();
  const me = snap.exists ? snap.data() || {} : {};
  const token = request.auth?.token || {};
  const ok = me.isAdmin === true || me.isOwner === true
    || ['admin', 'owner'].includes(str(me.role))
    || token.admin === true || token.master === true || token.owner === true;
  if (!ok) throw new HttpsError('permission-denied', 'الدالة دي لحساب المالك أو الأدمن بس');
  return { uid, me };
}

function contactOf(me, authUser) {
  const email = normEmail(me.email || authUser?.email || '');
  const phoneRaw = str(me.phoneNumber || me.phone || authUser?.phoneNumber || '');
  const phone = phoneRaw ? (toWaNumber(phoneRaw) || phoneRaw.replace(/\D/g, '')) : '';
  return {
    email,
    phone,
    emailBound: !!email && me.emailVerified === true,
    phoneBound: !!phone && me.phoneVerified === true,
  };
}

function iso(msValue) {
  const n = Number(msValue || 0);
  return n > 0 ? new Date(n).toISOString() : null;
}

/** يقرأ مستند الكود المعلّق، ويمسحه لو انتهت صلاحيته */
async function readPending(uid) {
  const ref = db().collection(COL).doc(uid);
  const snap = await ref.get();
  let doc = snap.exists ? snap.data() || {} : null;
  if (doc && Number(doc.expiresAtMs || 0) <= now()) {
    await ref.delete().catch(() => {});
    doc = null;
  }
  return { ref, doc };
}

async function buildState(uid, me, authUser) {
  const c = contactOf(me, authUser);
  const { doc } = await readPending(uid);

  let pending = null;
  let nextStep = null;

  if (doc && doc.step === 'old_verified') {
    // القديمة اتأكدت — الخطوة الجاية: القيمة الجديدة
    nextStep = { action: doc.action, step: 'new', channel: channelOf(doc.action), targetKind: newKindOf(doc.action), expiresAt: iso(doc.expiresAtMs) };
  } else if (doc) {
    pending = { action: doc.action, step: doc.step, channel: doc.channel, targetKind: doc.targetKind, expiresAt: iso(doc.expiresAtMs) };
    nextStep = pending;
  } else if (!c.emailBound) {
    nextStep = { action: 'bind_email', step: 'only', channel: 'email', targetKind: regKindOf('bind_email'), expiresAt: null };
  } else if (!c.phoneBound) {
    nextStep = { action: 'bind_phone', step: 'only', channel: 'whatsapp', targetKind: regKindOf('bind_phone'), expiresAt: null };
  }

  return {
    ok: true,
    emailBound: c.emailBound,
    emailBoundValue: c.email ? maskEmail(c.email) : '',
    phoneBound: c.phoneBound,
    phoneBoundValue: c.phone ? maskPhone(c.phone) : '',
    phoneOnFile: c.phone ? maskPhone(c.phone) : '',
    pending,
    nextStep,
  };
}

// ===== ١) الحالة =====
exports.getAdminContactState = onCall(async (request) => {
  const { uid, me } = await requireAdminSelf(request);
  const authUser = await admin.auth().getUser(uid).catch(() => null);
  return buildState(uid, me, authUser);
});

// ===== ٢) طلب كود =====
exports.requestAdminContactOtp = onCall(async (request) => {
  const { uid, me } = await requireAdminSelf(request);
  const d = request.data || {};
  const action = str(d.action);
  if (!ACTIONS.includes(action)) throw new HttpsError('invalid-argument', 'نوع العملية غير معروف');

  const authUser = await admin.auth().getUser(uid).catch(() => null);
  const c = contactOf(me, authUser);
  const channel = channelOf(action);

  if (action === 'change_email' && !c.emailBound) throw new HttpsError('failed-precondition', 'مفيش بريد موثّق على حسابك — اربطه الأول');
  if (action === 'change_phone' && !c.phoneBound) throw new HttpsError('failed-precondition', 'مفيش رقم موثّق على حسابك — اربطه الأول');
  if (action === 'bind_email' && c.emailBound) throw new HttpsError('failed-precondition', 'بريدك موثّق بالفعل — استخدم تغيير البريد');
  if (action === 'bind_phone' && c.phoneBound) throw new HttpsError('failed-precondition', 'رقمك موثّق بالفعل — استخدم تغيير الرقم');

  const { ref, doc: prev } = await readPending(uid);

  // إعادة إرسال قبل ٣٠ ثانية
  if (prev && prev.sentAtMs && now() - Number(prev.sentAtMs) < MIN_GAP_MS) {
    const retryAfterSeconds = Math.ceil((MIN_GAP_MS - (now() - Number(prev.sentAtMs))) / 1000);
    throw new HttpsError('resource-exhausted', `استنى ${retryAfterSeconds} ثانية قبل ما تطلب كود جديد`, { retryAfterSeconds });
  }

  // تحديد الخطوة والقيمة اللي هيتبعت عليها
  let step;
  let target;      // القيمة الكاملة (سيرفر فقط)
  let targetKind;
  let display;     // المقنّعة اللي بترجع للشاشة

  const continuingNew = !!prev && prev.action === action && prev.step === 'old_verified';

  if (continuingNew) {
    const typed = isEmailAction(action) ? normEmail(d.target) : toWaNumber(d.target);
    if (!typed) throw new HttpsError('invalid-argument', isEmailAction(action) ? 'اكتب البريد الجديد' : 'اكتب رقم الموبايل الجديد');
    if (isEmailAction(action) && !EMAIL_RE.test(typed)) throw new HttpsError('invalid-argument', 'البريد الجديد غير صحيح');
    if (!isEmailAction(action) && typed.length < 11) throw new HttpsError('invalid-argument', 'رقم الموبايل الجديد غير صحيح');
    step = 'new';
    target = typed;
    targetKind = newKindOf(action);
    display = isEmailAction(action) ? maskEmail(typed) : maskPhone(typed);
  } else if (action === 'change_email' || action === 'change_phone') {
    step = 'old';
    target = isEmailAction(action) ? c.email : c.phone;
    targetKind = regKindOf(action);
    display = isEmailAction(action) ? maskEmail(target) : maskPhone(target);
  } else {
    step = 'only';
    target = isEmailAction(action) ? c.email : c.phone;
    if (!target) throw new HttpsError('failed-precondition', isEmailAction(action) ? 'مفيش بريد على حسابك' : 'مفيش رقم على حسابك');
    targetKind = regKindOf(action);
    display = isEmailAction(action) ? maskEmail(target) : maskPhone(target);
  }

  const code = String(crypto.randomInt(100000, 1000000));
  const salt = crypto.randomBytes(16).toString('hex');

  // الإرسال قبل التخزين — لو فشل الإرسال مفيش كود معلّق بيتكتب
  try {
    if (channel === 'email') {
      await sendViaInfobip({
        channel: 'email',
        to: target,
        subject: 'فهمت - كود توثيق بيانات الحساب',
        text: `كود توثيق بيانات حسابك في منصة فهمت: ${code}\nصالح لمدة ${Math.round(TTL_MS / 60000)} دقائق، ولا تشاركه مع أي شخص.`,
      });
    } else {
      await deliverWhatsapp(target, code);
    }
  } catch (e) {
    throw e instanceof HttpsError ? e : new HttpsError('unavailable', 'مقدرناش نبعت الكود دلوقتي، جرّب بعد شوية');
  }

  await ref.set({
    uid,
    action,
    step,
    channel,
    targetKind,
    target,
    salt,
    codeHash: sha(`${salt}:${target}:${code}`),
    expiresAtMs: now() + TTL_MS,
    attempts: 0,
    sentAtMs: now(),
    createdAtMs: now(),
  });

  return {
    ok: true,
    channel,
    step,
    target: display,
    nextTargetKind: step === 'old' ? newKindOf(action) : regKindOf(action),
    codeLength: CODE_LENGTH,
    expiresInSeconds: Math.round(TTL_MS / 1000),
    nextSendAllowedInSeconds: Math.round(MIN_GAP_MS / 1000),
  };
});

// ===== ٣) التحقق =====
exports.verifyAdminContactOtp = onCall(async (request) => {
  const { uid, me } = await requireAdminSelf(request);
  const d = request.data || {};
  const action = str(d.action);
  const code = str(d.code).replace(/\D/g, '');
  if (!ACTIONS.includes(action)) throw new HttpsError('invalid-argument', 'نوع العملية غير معروف');
  if (!code) throw new HttpsError('invalid-argument', 'اكتب الكود اللي وصلك');

  const { ref, doc } = await readPending(uid);
  if (!doc) throw new HttpsError('failed-precondition', 'مفيش كود معلّق — اطلب كود جديد');
  if (doc.action !== action) throw new HttpsError('failed-precondition', 'مفيش كود معلّق للعملية دي — اطلب كود جديد');

  if (doc.step === 'old_verified') throw new HttpsError('failed-precondition', 'ابعت كود على القيمة الجديدة الأول');

  if (Number(doc.attempts || 0) >= MAX_ATTEMPTS) {
    await ref.delete().catch(() => {});
    throw new HttpsError('resource-exhausted', 'محاولات كتير خاطئة — اطلب كود جديد', { retryAfterSeconds: Math.round(MIN_GAP_MS / 1000) });
  }

  const expected = sha(`${doc.salt}:${doc.target}:${code}`);
  const same = typeof doc.codeHash === 'string'
    && doc.codeHash.length === expected.length
    && crypto.timingSafeEqual(Buffer.from(doc.codeHash), Buffer.from(expected));

  if (!same) {
    const attempts = Number(doc.attempts || 0) + 1;
    const left = Math.max(0, MAX_ATTEMPTS - attempts);
    if (left === 0) {
      await ref.delete().catch(() => {});
      throw new HttpsError('resource-exhausted', 'محاولات كتير خاطئة — اطلب كود جديد', { retryAfterSeconds: Math.round(MIN_GAP_MS / 1000) });
    }
    await ref.set({ attempts, lastAttemptAtMs: now() }, { merge: true });
    throw new HttpsError('invalid-argument', `الكود مش صحيح — فاضل ${left} محاولة`);
  }

  const authUser = await admin.auth().getUser(uid).catch(() => null);
  const c = contactOf(me, authUser);

  // خطوة القيمة القديمة تمام → نطلب القيمة الجديدة
  if (doc.step === 'old') {
    await ref.set({
      step: 'old_verified',
      salt: FV.delete(),
      codeHash: FV.delete(),
      attempts: 0,
      sentAtMs: FV.delete(),
      oldVerifiedAtMs: now(),
      expiresAtMs: now() + OLD_VERIFIED_TTL_MS,
    }, { merge: true });
    return {
      ok: true,
      done: false,
      message: isEmailAction(action) ? 'تمام. اكتب البريد الجديد وهنبعتلك كود عليه.' : 'تمام. اكتب الرقم الجديد وهنبعتلك كود عليه.',
      nextStep: { action, step: 'new', channel: channelOf(action), targetKind: newKindOf(action), expiresAt: iso(now() + OLD_VERIFIED_TTL_MS) },
      state: await buildState(uid, me, authUser),
    };
  }

  // خطوة القيمة الجديدة أو الربط الأول
  const typed = isEmailAction(action) ? normEmail(d.target) : toWaNumber(d.target);
  if (typed && typed !== doc.target) {
    throw new HttpsError('invalid-argument', isEmailAction(action) ? 'البريد مختلف عن اللي اتبعتله الكود' : 'الرقم مختلف عن اللي اتبعتله الكود');
  }
  if (isEmailAction(action) && EMAIL_RE.test(doc.target) === false) throw new HttpsError('invalid-argument', 'البريد غير صحيح');

  const patch = isEmailAction(action)
    ? { email: doc.target, emailVerified: true, contactBoundAtMs: now(), updatedAt: FV.serverTimestamp() }
    : {
        phoneNumber: doc.target,
        phone: doc.target,
        phoneVerified: true,
        phoneVerifiedAt: FV.serverTimestamp(),
        phoneVerifiedChannel: 'whatsapp',
        contactBoundAtMs: now(),
        updatedAt: FV.serverTimestamp(),
      };

  await db().collection('users').doc(uid).set(patch, { merge: true });
  await ref.delete().catch(() => {});
  await db().collection('adminLogs').add({
    action: isEmailAction(action) ? 'admin_contact_email_verified' : 'admin_contact_phone_verified',
    targetUid: uid,
    byUid: uid,
    kind: isEmailAction(action) ? 'email' : 'phone',
    mode: action,
    timestamp: FV.serverTimestamp(),
  }).catch(() => {});

  const fresh = (await db().collection('users').doc(uid).get()).data() || me;
  return {
    ok: true,
    done: true,
    message: isEmailAction(action) ? 'تم توثيق البريد' : 'تم توثيق الرقم',
    nextStep: null,
    state: await buildState(uid, fresh, authUser),
  };
});
