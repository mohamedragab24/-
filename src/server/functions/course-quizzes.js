/**
 * كويزات الكورسات: اختيارية لكل كورس، بنفس صيغة كويزات المجموعات (mcq + مقالي).
 * - placement = 'mid'  : بين الفيديوهات. afterLessonId = الدرس اللي بعده يظهر الاختبار؛ النجاح فيه شرط لإكمال أي درس بعده.
 * - placement = 'final': الاختبار النهائي. النجاح فيه شرط لإصدار الشهادة.
 * - 3 محاولات (قابلة للتعديل لكل اختبار)، ولو فشل كلهم يقفل 7 أيام (قابلة للتعديل) وبعدها 3 محاولات جديدة.
 * - النسبة ورقم المحاولة بيتكتبوا على الشهادة.
 * المستندات: courses/{courseId}/quizzes/{quizId}، attempts/{uid}_{cycle}_{n}، state/{uid}
 */
const { onCall, HttpsError } = require('./shim').https;
const admin = require('firebase-admin');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;
const DAY = 24 * 3600 * 1000;
const TZ = 'Africa/Cairo';
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const reqUid = (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  return uid;
};
const isAdminUid = async (uid) => {
  const p = (await db.collection('users').doc(uid).get()).data() || {};
  return p.isAdmin === true || p.role === 'admin';
};
const dateStr = (ms) => new Date(ms).toLocaleDateString('ar-EG', { timeZone: TZ, day: 'numeric', month: 'long', year: 'numeric' });

async function loadCourse(courseId) {
  const id = String(courseId || '').trim();
  if (!id) throw new HttpsError('invalid-argument', 'الكورس غير محدد');
  const ref = db.collection('courses').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'الكورس غير موجود');
  return { ref, id, c: snap.data() || {} };
}
const isStaff = async (uid, c) => (String(c.instructorId || '') === uid) || (await isAdminUid(uid));
async function requireStaff(request, courseId) {
  const uid = reqUid(request);
  const course = await loadCourse(courseId);
  if (!(await isStaff(uid, course.c))) throw new HttpsError('permission-denied', 'للمفهم صاحب الكورس أو الأدمن فقط');
  return { uid, ...course };
}
async function hasAccess(uid, courseId) {
  const p = await db.collection('purchases').doc(`${uid}_${courseId}`).get();
  if (p.exists && p.data()?.status === 'completed') return true;
  const legacy = await db.collection('users').doc(uid).collection('purchases').doc(courseId).get();
  return legacy.exists && !['cancelled', 'refunded', 'refunding'].includes(String(legacy.data()?.status || ''));
}
async function lessonOrderMap(courseId) {
  const snap = await db.collection('courses').doc(courseId).collection('lessons').get();
  const map = {};
  snap.forEach((d) => { const l = d.data() || {}; map[d.id] = Number(l.order || l.lessonNumber || 0); });
  return map;
}

// ---------------------------------------------------------------- تنقية الأسئلة (نفس صيغة المجموعات)
function cleanQuestions(input) {
  const questions = Array.isArray(input) ? input : [];
  if (!questions.length || questions.length > 100) throw new HttpsError('invalid-argument', 'الاختبار يحتاج سؤالًا واحدًا على الأقل (بحد أقصى 100)');
  return questions.map((q, i) => {
    const type = q?.type === 'essay' ? 'essay' : 'mcq';
    const text = String(q?.text || '').trim().slice(0, 1000);
    if (!text) throw new HttpsError('invalid-argument', `السؤال ${i + 1} فارغ`);
    const points = Math.max(1, Math.min(100, Number(q?.points) || 1));
    if (type === 'essay') return { type, text, points };
    const options = (Array.isArray(q?.options) ? q.options : []).map((o) => String(o || '').trim().slice(0, 300)).filter(Boolean);
    const correct = Number(q?.correct);
    if (options.length < 2 || !Number.isInteger(correct) || correct < 0 || correct >= options.length) {
      throw new HttpsError('invalid-argument', `السؤال ${i + 1}: اختيارات أو إجابة صحيحة غير صحيحة`);
    }
    return { type, text, options, correct, points };
  });
}
const pctOf = (n, dflt, min, max) => {
  const v = Number(n);
  if (!Number.isFinite(v)) return dflt;
  return Math.max(min, Math.min(max, Math.round(v)));
};

// ---------------------------------------------------------------- إنشاء/تعديل/حذف (للمفهم)
/** data: { courseId, title, placement:'mid'|'final', afterLessonId?, passPercent?, attemptsAllowed?, lockDays?, questions[] } */
exports.createCourseQuiz = onCall(async (request) => {
  const { uid, ref } = await requireStaff(request, request.data?.courseId);
  const d = request.data || {};
  const title = String(d.title || '').trim().slice(0, 120);
  if (!title) throw new HttpsError('invalid-argument', 'عنوان الاختبار مطلوب');
  const placement = d.placement === 'final' ? 'final' : 'mid';
  const questions = cleanQuestions(d.questions);
  let afterLessonId = null;
  if (placement === 'mid') {
    afterLessonId = String(d.afterLessonId || '').trim();
    const orders = await lessonOrderMap(ref.id);
    if (!afterLessonId || !(afterLessonId in orders)) throw new HttpsError('invalid-argument', 'اختار الدرس اللي يظهر بعده الاختبار');
  } else {
    const exists = await ref.collection('quizzes').where('placement', '==', 'final').limit(1).get();
    if (!exists.empty) throw new HttpsError('failed-precondition', 'الكورس فيه اختبار نهائي بالفعل. احذفه الأول لو عايز تغيّره.');
  }
  const doc = ref.collection('quizzes').doc();
  await doc.set({
    title, placement, afterLessonId, questions,
    questionCount: questions.length, hasEssay: questions.some((q) => q.type === 'essay'),
    passPercent: pctOf(d.passPercent, 60, 1, 100),
    attemptsAllowed: pctOf(d.attemptsAllowed, 3, 1, 10),
    lockDays: pctOf(d.lockDays, 7, 0, 60),
    order: Date.now(), createdAt: FV.serverTimestamp(), createdBy: uid,
  });
  return { ok: true, id: doc.id };
});

/** data: { courseId, quizId, title?, placement?, afterLessonId?, passPercent?, attemptsAllowed?, lockDays?, questions? } */
exports.updateCourseQuiz = onCall(async (request) => {
  const { ref } = await requireStaff(request, request.data?.courseId);
  const d = request.data || {};
  const quizRef = ref.collection('quizzes').doc(String(d.quizId || ''));
  const snap = await quizRef.get();
  if (!snap.exists) throw new HttpsError('not-found', 'الاختبار غير موجود');
  const upd = {};
  if (d.title !== undefined) {
    const title = String(d.title || '').trim().slice(0, 120);
    if (!title) throw new HttpsError('invalid-argument', 'عنوان الاختبار مطلوب');
    upd.title = title;
  }
  if (d.questions !== undefined) {
    const questions = cleanQuestions(d.questions);
    upd.questions = questions;
    upd.questionCount = questions.length;
    upd.hasEssay = questions.some((q) => q.type === 'essay');
  }
  if (d.afterLessonId !== undefined && snap.data().placement === 'mid') {
    const orders = await lessonOrderMap(ref.id);
    const id = String(d.afterLessonId || '').trim();
    if (!(id in orders)) throw new HttpsError('invalid-argument', 'الدرس غير موجود في الكورس');
    upd.afterLessonId = id;
  }
  if (d.passPercent !== undefined) upd.passPercent = pctOf(d.passPercent, 60, 1, 100);
  if (d.attemptsAllowed !== undefined) upd.attemptsAllowed = pctOf(d.attemptsAllowed, 3, 1, 10);
  if (d.lockDays !== undefined) upd.lockDays = pctOf(d.lockDays, 7, 0, 60);
  if (!Object.keys(upd).length) throw new HttpsError('invalid-argument', 'مفيش تعديلات');
  upd.updatedAt = FV.serverTimestamp();
  await quizRef.update(upd);
  return { ok: true };
});

/** data: { courseId, quizId } — بيحذف الاختبار ومحاولات الطلاب معاه. */
exports.deleteCourseQuiz = onCall(async (request) => {
  const { ref } = await requireStaff(request, request.data?.courseId);
  const quizRef = ref.collection('quizzes').doc(String(request.data?.quizId || ''));
  if (!(await quizRef.get()).exists) throw new HttpsError('not-found', 'الاختبار غير موجود');
  for (const sub of ['attempts', 'state']) {
    const snap = await quizRef.collection(sub).limit(500).get();
    const batch = db.batch();
    snap.forEach((x) => batch.delete(x.ref));
    if (!snap.empty) await batch.commit();
  }
  await quizRef.delete();
  return { ok: true };
});

/** قائمة اختبارات الكورس للمفهم (بالإجابات الصحيحة وإحصائيات المحاولات). data: { courseId } */
exports.listCourseQuizzes = onCall(async (request) => {
  const { ref } = await requireStaff(request, request.data?.courseId);
  const snap = await ref.collection('quizzes').orderBy('order').get();
  const orders = await lessonOrderMap(ref.id);
  const items = [];
  for (const doc of snap.docs) {
    const q = doc.data() || {};
    const states = await doc.ref.collection('state').get();
    let passed = 0, attempts = 0;
    states.forEach((s) => { const d = s.data() || {}; attempts += Number(d.attemptsTotal || 0); if (d.passed === true) passed += 1; });
    items.push({
      id: doc.id, title: q.title, placement: q.placement, afterLessonId: q.afterLessonId || null,
      afterLessonOrder: q.afterLessonId ? (orders[q.afterLessonId] || null) : null,
      passPercent: Number(q.passPercent || 60), attemptsAllowed: Number(q.attemptsAllowed || 3), lockDays: Number(q.lockDays || 7),
      questions: q.questions || [], questionCount: Number(q.questionCount || 0), hasEssay: !!q.hasEssay,
      learners: states.size, passed, attempts,
    });
  }
  return { ok: true, items };
});

// ---------------------------------------------------------------- للطالب
const sanitize = (q) => ({
  id: q.id, title: q.title, placement: q.placement, afterLessonId: q.afterLessonId || null,
  passPercent: Number(q.passPercent || 60), attemptsAllowed: Number(q.attemptsAllowed || 3), lockDays: Number(q.lockDays || 7),
  hasEssay: !!q.hasEssay, questionCount: Number(q.questionCount || 0),
  questions: (q.questions || []).map((x) => ({ type: x.type, text: x.text, points: x.points, options: x.type === 'mcq' ? x.options : undefined })),
});

function stateView(state, quiz, now = Date.now()) {
  const s = state || {};
  const locked = Number(s.lockedUntilMs || 0) > now;
  const used = Number(s.attemptsUsed || 0);
  const allowed = Number(quiz.attemptsAllowed || 3);
  return {
    attemptsUsed: used, attemptsAllowed: allowed,
    remainingAttempts: Math.max(0, allowed - used),
    bestPercent: s.bestPercent === undefined ? null : Number(s.bestPercent),
    passed: s.passed === true, passedAttempt: s.passedAttempt || null, passedAtMs: s.passedAtMs || null,
    lockedUntilMs: locked ? Number(s.lockedUntilMs) : null,
    canAttempt: s.passed !== true && !locked && used < allowed,
  };
}

/** اختبارات الكورس للطالب (بدون الإجابات الصحيحة) + حالتي في كل اختبار. data: { courseId } */
exports.getCourseQuizzes = onCall(async (request) => {
  const uid = reqUid(request);
  const { ref, id, c } = await loadCourse(request.data?.courseId);
  const staff = await isStaff(uid, c);
  const access = staff || (await hasAccess(uid, id));
  const snap = await ref.collection('quizzes').orderBy('order').get();
  const items = [];
  for (const doc of snap.docs) {
    const q = doc.data() || {};
    const view = sanitize({ id: doc.id, ...q });
    const st = (await doc.ref.collection('state').doc(uid).get()).data();
    view.state = stateView(st, q);
    if (!access) view.questions = [];
    items.push(view);
  }
  const finalQuiz = items.find((x) => x.placement === 'final') || null;
  return { ok: true, access, items, finalExam: finalQuiz ? { quizId: finalQuiz.id, passed: finalQuiz.state.passed, passPercent: finalQuiz.passPercent } : null };
});

/** إرسال إجابات. data: { courseId, quizId, answers: [] } — الاختياري بيتصحح فورًا، المقالي يبقى بانتظار مراجعة المفهم. */
exports.submitCourseQuiz = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const { ref, id: courseId, c } = await loadCourse(d.courseId);
  const staff = await isStaff(uid, c);
  if (!staff && !(await hasAccess(uid, courseId))) throw new HttpsError('permission-denied', 'لازم تكون مشترك في الكورس');
  const quizRef = ref.collection('quizzes').doc(String(d.quizId || ''));
  const quizSnap = await quizRef.get();
  if (!quizSnap.exists) throw new HttpsError('not-found', 'الاختبار غير موجود');
  const quiz = quizSnap.data() || {};
  const answers = Array.isArray(d.answers) ? d.answers : [];
  const stateRef = quizRef.collection('state').doc(uid);
  const me = (await db.collection('users').doc(uid).get()).data() || {};

  const out = await db.runTransaction(async (t) => {
    const state = (await t.get(stateRef)).data() || {};
    const now = Date.now();
    const allowed = Number(quiz.attemptsAllowed || 3);
    const lockDays = Number(quiz.lockDays || 7);
    if (state.passed === true) throw new HttpsError('failed-precondition', 'أنت نجحت في الاختبار بالفعل');
    if (Number(state.lockedUntilMs || 0) > now) {
      throw new HttpsError('failed-precondition', `الاختبار مقفول لحد ${dateStr(Number(state.lockedUntilMs))}. استخدمت كل محاولاتك.`);
    }
    const used = Number(state.attemptsUsed || 0);
    if (used >= allowed) throw new HttpsError('failed-precondition', 'استخدمت كل محاولاتك في هذا الاختبار');
    const cycle = Number(state.cycle || 1);
    const attemptNumber = used + 1;

    let autoScore = 0, autoMax = 0, essayMax = 0;
    (quiz.questions || []).forEach((q, i) => {
      if (q.type === 'mcq') { autoMax += Number(q.points || 0); if (Number(answers[i]) === Number(q.correct)) autoScore += Number(q.points || 0); }
      else essayMax += Number(q.points || 0);
    });
    const total = autoMax + essayMax || 1;
    const pending = !!quiz.hasEssay;
    const percent = Math.round((autoScore / total) * 100);
    const passed = !pending && percent >= Number(quiz.passPercent || 60);
    const exhausted = !pending && !passed && attemptNumber >= allowed;
    const lockedUntilMs = exhausted && lockDays > 0 ? now + lockDays * DAY : 0;

    const attemptRef = quizRef.collection('attempts').doc(`${uid}_${cycle}_${attemptNumber}`);
    t.create(attemptRef, {
      uid, name: String(me.fullName || me.name || ''), courseId, quizId: quizRef.id,
      attemptNumber, cycle, answers: answers.map((a) => (typeof a === 'string' ? a.slice(0, 5000) : Number(a))),
      autoScore, autoMax, essayMax, essayScore: null, percent,
      passPercent: Number(quiz.passPercent || 60),
      passed: pending ? null : passed, status: pending ? 'pending_review' : 'graded',
      submittedAt: FV.serverTimestamp(),
    });
    const best = Math.max(Number(state.bestPercent || 0), pending ? 0 : percent);
    t.set(stateRef, {
      uid, courseId, quizId: quizRef.id,
      attemptsUsed: exhausted ? 0 : attemptNumber,
      attemptsTotal: Number(state.attemptsTotal || 0) + 1,
      cycle: exhausted ? cycle + 1 : cycle,
      bestPercent: best,
      passed: state.passed === true ? true : passed,
      passedAttempt: passed ? attemptNumber : (state.passedAttempt || null),
      passedAtMs: passed ? now : (state.passedAtMs || null),
      lastAttemptAtMs: now,
      lockedUntilMs,
      pendingReview: pending ? true : false,
      updatedAt: FV.serverTimestamp(),
    }, { merge: true });
    return { percent, passed, pending, attemptNumber, exhausted, lockedUntilMs, autoScore, autoMax, essayMax, best, allowed };
  });

  const fresh = (await stateRef.get()).data() || {};
  return {
    ok: true, percent: out.percent, passed: out.passed, pendingReview: out.pending,
    attemptNumber: out.attemptNumber, attemptsUsed: Number(fresh.attemptsUsed || 0),
    attemptsAllowed: out.allowed, remainingAttempts: Math.max(0, out.allowed - Number(fresh.attemptsUsed || 0)),
    bestPercent: Number(fresh.bestPercent || 0), passPercent: Number(quiz.passPercent || 60),
    lockedUntilMs: out.lockedUntilMs || null, exhausted: out.exhausted,
    correctScore: out.autoScore, totalAuto: out.autoMax, essayTotal: out.essayMax,
  };
});

/** تصحيح المقالي (للمفهم). data: { courseId, quizId, uid, attemptNumber, essayScores: { [index]: score } } */
exports.gradeCourseQuizAttempt = onCall(async (request) => {
  const { ref } = await requireStaff(request, request.data?.courseId);
  const d = request.data || {};
  const quizRef = ref.collection('quizzes').doc(String(d.quizId || ''));
  const quizSnap = await quizRef.get();
  if (!quizSnap.exists) throw new HttpsError('not-found', 'الاختبار غير موجود');
  const quiz = quizSnap.data() || {};
  const learnerUid = String(d.uid || '').trim();
  if (!learnerUid) throw new HttpsError('invalid-argument', 'الطالب غير محدد');
  const attemptNumber = Number(d.attemptNumber || 0);
  const stateRef = quizRef.collection('state').doc(learnerUid);
  const state = (await stateRef.get()).data() || {};
  const cycle = Number(state.cycle || 1);
  const cands = [quizRef.collection('attempts').doc(`${learnerUid}_${cycle}_${attemptNumber}`), quizRef.collection('attempts').doc(`${learnerUid}_${Math.max(1, cycle - 1)}_${attemptNumber}`)];
  let attemptRef = null, attempt = null;
  for (const r of cands) { const s = await r.get(); if (s.exists) { attemptRef = r; attempt = s.data(); break; } }
  if (!attempt) throw new HttpsError('not-found', 'المحاولة غير موجودة');
  const scores = d.essayScores || {};
  let essayScore = 0;
  (quiz.questions || []).forEach((q, i) => {
    if (q.type !== 'essay') return;
    const v = Math.max(0, Math.min(Number(q.points || 0), Number(scores[i] ?? scores[String(i)] ?? 0)));
    essayScore += v;
  });
  const total = Number(attempt.autoMax || 0) + Number(attempt.essayMax || 0) || 1;
  const percent = Math.round(((Number(attempt.autoScore || 0) + essayScore) / total) * 100);
  const passed = percent >= Number(quiz.passPercent || 60);
  const now = Date.now();
  const allowed = Number(quiz.attemptsAllowed || 3);
  const lockDays = Number(quiz.lockDays || 7);
  const used = Number(state.attemptsUsed || 0);
  const exhausted = !passed && used >= allowed;
  await attemptRef.update({ essayScore, percent, passed, status: 'graded', gradedAt: FV.serverTimestamp(), gradedBy: request.auth.uid });
  await stateRef.set({
    pendingReview: false,
    passed: state.passed === true ? true : passed,
    passedAttempt: passed ? Number(attempt.attemptNumber) : (state.passedAttempt || null),
    passedAtMs: passed ? now : (state.passedAtMs || null),
    bestPercent: Math.max(Number(state.bestPercent || 0), percent),
    attemptsUsed: exhausted ? 0 : used,
    cycle: exhausted ? Number(state.cycle || 1) + 1 : Number(state.cycle || 1),
    lockedUntilMs: exhausted && lockDays > 0 ? now + lockDays * DAY : 0,
    updatedAt: FV.serverTimestamp(),
  }, { merge: true });
  return { ok: true, percent, passed, essayScore, lockedUntilMs: exhausted && lockDays > 0 ? now + lockDays * DAY : null };
});

// ---------------------------------------------------------------- بوابة التقدم والشهادة
async function quizStates(courseId, uid) {
  const ref = db.collection('courses').doc(courseId);
  const snap = await ref.collection('quizzes').get();
  const out = [];
  for (const doc of snap.docs) {
    const q = doc.data() || {};
    const st = (await doc.ref.collection('state').doc(uid).get()).data() || {};
    out.push({ id: doc.id, ...q, state: st });
  }
  return out;
}

/** شرط إكمال درس: لازم النجاح في أي اختبار نصفي موضوع قبله. */
async function assertCanCompleteLesson(courseId, uid, lessonId) {
  const quizzes = (await quizStates(courseId, uid)).filter((q) => q.placement !== 'final');
  if (!quizzes.length) return;
  const orders = await lessonOrderMap(courseId);
  const lessonOrder = Number(orders[lessonId] || 0);
  if (!lessonOrder) return;
  const blockers = quizzes
    .filter((q) => q.state.passed !== true)
    .filter((q) => Number(orders[q.afterLessonId] || 0) < lessonOrder)
    .sort((a, b) => Number(orders[a.afterLessonId] || 0) - Number(orders[b.afterLessonId] || 0));
  if (!blockers.length) return;
  const q = blockers[0];
  throw new HttpsError('failed-precondition', `لازم تنجح في اختبار «${q.title}» الأول (نسبة النجاح ${Number(q.passPercent || 60)}%). الاختبار موجود في التطبيق.`);
}

/** حالة الاختبار النهائي: هل الكورس فيه اختبار نهائي، وهل الطالب نجح، وبأي نسبة/محاولة. */
async function finalExamStatus(courseId, uid) {
  const quizzes = (await quizStates(courseId, uid)).filter((q) => q.placement === 'final');
  if (!quizzes.length) return { required: false, passed: true, quizId: null, percent: null, attempt: null, passPercent: null };
  const q = quizzes[0];
  const st = q.state || {};
  return {
    required: true, passed: st.passed === true, quizId: q.id,
    percent: st.bestPercent === undefined ? null : Number(st.bestPercent),
    attempt: st.passedAttempt || null,
    passPercent: Number(q.passPercent || 60),
  };
}

module.exports._quizzes = { assertCanCompleteLesson, finalExamStatus, quizStates, stateView };
