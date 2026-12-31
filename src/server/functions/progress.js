/**
 * تتبع تقدم الطالب في الكورسات (المصدر الوحيد للحقيقة: الخادم).
 * المستند: courseProgress/{uid}_{courseId} — الكتابة من الخادم فقط (لا قواعد عميل = مرفوض للعميل).
 * التطبيق والويب بيبلّغوا عن إتمام كل درس عبر reportLessonProgress، والنسبة بتتحسب هنا:
 *   percent = (الدروس المكتملة الموجودة فعلاً في الكورس / إجمالي دروس الكورس) × 100
 * بنفس النسبة بتتعمل قاعدة الاسترداد (requestCourseRefund) والشهادة.
 */
const { onCall, HttpsError } = require('./shim').https;
const { optionalId } = require('./validate-id');
const admin = require('firebase-admin');
const crypto = require('crypto');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;

const reqUid = (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  return uid;
};
const isAdminUid = async (uid) => {
  const p = (await db.collection('users').doc(uid).get()).data() || {};
  return p.isAdmin === true || p.role === 'admin';
};

async function lessonIds(courseId) {
  const snap = await db.collection('courses').doc(courseId).collection('lessons').get();
  if (!snap.empty) return snap.docs.map((d) => d.id);
  const c = (await db.collection('courses').doc(courseId).get()).data() || {};
  return (Array.isArray(c.lessons) ? c.lessons : []).map((l) => String(l?.id || '')).filter(Boolean);
}

async function hasAccess(uid, courseId) {
  const p = await db.collection('purchases').doc(`${uid}_${courseId}`).get();
  if (p.exists && p.data()?.status === 'completed') return true;
  const legacy = await db.collection('users').doc(uid).collection('purchases').doc(courseId).get();
  return legacy.exists && !['cancelled', 'refunded', 'refunding'].includes(String(legacy.data()?.status || ''));
}

const view = (d) => ({
  courseId: d.courseId, percent: Number(d.percent || 0), completedLessons: (d.completedLessonIds || []).length,
  totalLessons: Number(d.totalLessons || 0), startedAtMs: d.startedAtMs || null, lastActivityMs: d.lastActivityMs || null,
  completedAtMs: d.completedAtMs || null,
});

/** المستفهم المشترك يبلّغ إن درس اتم أو اتلغى. data: { courseId, lessonId, completed? (الافتراضي true) } */
exports.reportLessonProgress = onCall(async (request) => {
  const uid = reqUid(request);
  const courseId = optionalId(request.data?.courseId, 'courseId');
  const lessonId = optionalId(request.data?.lessonId, 'lessonId');
  const completed = request.data?.completed !== false;
  if (!courseId || !lessonId) throw new HttpsError('invalid-argument', 'الكورس أو الدرس غير محدد');
  if (!(await hasAccess(uid, courseId))) throw new HttpsError('permission-denied', 'لازم تكون مشترك في الكورس');
  const ids = await lessonIds(courseId);
  if (!ids.length) throw new HttpsError('failed-precondition', 'الكورس مفيهوش دروس');
  if (!ids.includes(lessonId)) throw new HttpsError('invalid-argument', 'الدرس مش تابع للكورس ده');
  // اختبار نصفي قبله؟ لازم يكون اتحل بنجاح قبل إكمال الدرس
  if (completed) await require('./course-quizzes')._quizzes.assertCanCompleteLesson(courseId, uid, lessonId);

  const ref = db.collection('courseProgress').doc(`${uid}_${courseId}`);
  const out = await db.runTransaction(async (tx) => {
    const cur = (await tx.get(ref)).data() || {};
    const now = Date.now();
    const set = new Set((cur.completedLessonIds || []).filter((x) => ids.includes(x)));
    if (completed) set.add(lessonId); else set.delete(lessonId);
    const done = Array.from(set);
    const percent = Math.min(100, Math.round((done.length / ids.length) * 100));
    const next = {
      uid, courseId, completedLessonIds: done, totalLessons: ids.length, percent,
      startedAtMs: cur.startedAtMs || now, lastActivityMs: now, updatedAt: FV.serverTimestamp(),
    };
    // لحظة الإتمام بتتسجل أول مرة تبقى 100% وما بتتشالش (حق الاسترداد والشهادة بيعتمدوا عليها)
    next.completedAtMs = cur.completedAtMs || (percent >= 100 ? now : null);
    tx.set(ref, next, { merge: true });
    return next;
  });
  let certNo = null;
  let finalExam = null;
  if (out.percent >= 100) {
    try { finalExam = await require('./course-quizzes')._quizzes.finalExamStatus(courseId, uid); } catch (e) { console.warn('finalExamStatus failed', e?.message); }
    const examBlocked = !!(finalExam && finalExam.required && !finalExam.passed);
    if (!examBlocked) {
      try { certNo = (await issueCertificate(uid, courseId, out)).certNo; } catch (e) { console.warn('issueCertificate failed', e?.message); }
    }
  }
  return {
    ok: true, ...view(out), certificateId: certNo,
    finalExamRequired: !!(finalExam && finalExam.required && !finalExam.passed),
    finalQuizId: (finalExam && finalExam.quizId) || null,
    finalExamPassPercent: (finalExam && finalExam.passPercent) || null,
  };
});

/** تقدمي: كورس واحد (courseId) أو كل كورساتي. */
exports.getMyCourseProgress = onCall(async (request) => {
  const uid = reqUid(request);
  const courseId = optionalId(request.data?.courseId, 'courseId');
  if (courseId) {
    const d = (await db.collection('courseProgress').doc(`${uid}_${courseId}`).get()).data();
    return { ok: true, progress: d ? view(d) : { courseId, percent: 0, completedLessons: 0, totalLessons: 0, startedAtMs: null, lastActivityMs: null, completedAtMs: null } };
  }
  const snap = await db.collection('courseProgress').where('uid', '==', uid).limit(200).get();
  return { ok: true, items: snap.docs.map((x) => view(x.data())) };
});

/** تقدم الطلاب: للمفهم صاحب الكورس أو الأدمن. data: { courseId } وللأدمن بدون courseId = آخر 200 نشاط. */
exports.listCourseProgress = onCall(async (request) => {
  const uid = reqUid(request);
  const courseId = optionalId(request.data?.courseId, 'courseId');
  const admin_ = await isAdminUid(uid);
  let q = db.collection('courseProgress');
  if (courseId) {
    const c = (await db.collection('courses').doc(courseId).get()).data();
    if (!c) throw new HttpsError('not-found', 'الكورس غير موجود');
    if (!admin_ && String(c.instructorId || '') !== uid) throw new HttpsError('permission-denied', 'للمفهم صاحب الكورس أو الأدمن فقط');
    q = q.where('courseId', '==', courseId);
  } else if (!admin_) {
    throw new HttpsError('permission-denied', 'للأدمن فقط');
  }
  const snap = await q.limit(courseId ? 500 : 200).get();
  const rows = snap.docs.map((x) => x.data()).sort((a, b) => Number(b.lastActivityMs || 0) - Number(a.lastActivityMs || 0));
  const userCache = {};
  const items = [];
  for (const d of rows) {
    if (!userCache[d.uid]) {
      const u = (await db.collection('users').doc(d.uid).get()).data() || {};
      userCache[d.uid] = String(u.fullName || u.name || '').slice(0, 80);
    }
    items.push({ uid: d.uid, name: userCache[d.uid], ...view(d) });
  }
  return { ok: true, items };
});


// ------------------------------------------------------------------ الشهادات (للكورسات المسجلة فقط)
const CERT_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
const newCertNo = () => 'FHM-' + Array.from(crypto.randomBytes(10)).map((b) => CERT_ALPHABET[b % CERT_ALPHABET.length]).join('');
const CERT_SETTINGS_DOC = ['settings', 'certificate'];
let _certSettings = { at: 0, v: {} };
const getCertSettings = async () => {
  if (Date.now() - _certSettings.at < 60000) return _certSettings.v;
  const v = (await db.collection(CERT_SETTINGS_DOC[0]).doc(CERT_SETTINGS_DOC[1]).get()).data() || {};
  _certSettings = { at: Date.now(), v };
  return v;
};
const certView = (c, st = {}) => ({
  certNo: c.certNo, courseId: c.courseId, learnerName: c.learnerName, learnerId: c.learnerId || '', courseTitle: c.courseTitle,
  instructorName: c.instructorName || '', description: c.description || '', days: c.days, hours: c.hours,
  issuedAtMs: c.issuedAtMs, startedAtMs: c.startedAtMs || null, completedAtMs: c.completedAtMs || null,
  signatureUrl: c.signatureUrl || st.signatureUrl || '', sealUrl: c.sealUrl || st.sealUrl || '',
  examPercent: c.examPercent === undefined ? null : c.examPercent,
  examAttempt: c.examAttempt === undefined ? null : c.examAttempt,
  examPassPercent: c.examPassPercent === undefined ? null : c.examPassPercent,
});

/** تصدر الشهادة مرة واحدة فقط لو الطالب أتم 100% فعلاً (من courseProgress)، وتفضل ثابتة. */
async function issueCertificate(uid, courseId, prog) {
  const ref = db.collection('certificates').doc(`${uid}_${courseId}`);
  const ex = await ref.get();
  if (ex.exists) return ex.data();
  const pg = prog || (await db.collection('courseProgress').doc(`${uid}_${courseId}`).get()).data() || {};
  if (Number(pg.percent || 0) < 100 || !pg.completedAtMs) throw new HttpsError('failed-precondition', 'الشهادة بتصدر بعد إتمام الكورس 100%');
  // لو الكورس فيه اختبار نهائي: لازم النجاح فيه الأول
  const fx = await require('./course-quizzes')._quizzes.finalExamStatus(courseId, uid);
  if (fx.required && !fx.passed) {
    throw new HttpsError('failed-precondition', `الشهادة بتصدر بعد النجاح في الاختبار النهائي (نسبة النجاح ${fx.passPercent || 60}%).`);
  }
  const [courseSnap, userSnap, lessonsSnap] = await Promise.all([
    db.collection('courses').doc(courseId).get(), db.collection('users').doc(uid).get(),
    db.collection('courses').doc(courseId).collection('lessons').get(),
  ]);
  const c = courseSnap.data() || {};
  const u = userSnap.data() || {};
  let minutes = 0;
  lessonsSnap.forEach((d) => { const l = d.data() || {}; minutes += Number(l.durationMinutes || 0) + Number(l.durationSeconds || 0) / 60; });
  const hours = Math.round((minutes / 60) * 10) / 10;
  const startedAtMs = Number(pg.startedAtMs || pg.completedAtMs);
  const days = Math.max(1, Math.floor((Number(pg.completedAtMs) - startedAtMs) / 86400000) + 1);
  const data = {
    uid, courseId, certNo: '', learnerName: String(u.fullName || u.name || '').trim() || 'طالب فهمت', learnerId: String(u.publicId || u.public_id || ''),
    courseTitle: String(c.title || ''), instructorName: String(c.instructorName || ''),
    description: String(c.description || '').replace(/\s+/g, ' ').slice(0, 220), signatureUrl: String(c.certSignatureUrl || ''),
    days, hours, startedAtMs, completedAtMs: Number(pg.completedAtMs), issuedAtMs: Date.now(), createdAt: FV.serverTimestamp(),
    examPercent: fx.required ? (fx.percent === null ? null : Number(fx.percent)) : null,
    examAttempt: fx.required ? (fx.attempt === null ? null : Number(fx.attempt)) : null,
    examPassPercent: fx.required ? Number(fx.passPercent || 60) : null,
  };
  return db.runTransaction(async (tx) => {
    const again = await tx.get(ref);
    if (again.exists) return again.data();
    let no = newCertNo();
    for (let i = 0; i < 5; i++) {
      const idx = await tx.get(db.collection('certificateIndex').doc(no));
      if (!idx.exists) break;
      no = newCertNo();
    }
    data.certNo = no;
    tx.set(ref, data);
    tx.set(db.collection('certificateIndex').doc(no), { uid, courseId, createdAt: FV.serverTimestamp() });
    return data;
  });
}

/** الطالب يطلب شهادته (لو وصل 100% ولسه ما اتصدرتش). data: { courseId } */
exports.claimCertificate = onCall(async (request) => {
  const uid = reqUid(request);
  const courseId = optionalId(request.data?.courseId, 'courseId');
  if (!courseId) throw new HttpsError('invalid-argument', 'الكورس غير محدد');
  if (!(await hasAccess(uid, courseId)) && !(await db.collection('certificates').doc(`${uid}_${courseId}`).get()).exists) {
    throw new HttpsError('permission-denied', 'لازم تكون مشترك في الكورس');
  }
  const c = await issueCertificate(uid, courseId);
  const cv = { ...certView(c, await getCertSettings()), uid };
  await withLearnerId([cv]);
  delete cv.uid; cv.certificationId = cv.certNo;
  return { ok: true, certificate: cv };
});

/** لو الشهادة اتصدرت وقتها بدون publicId، نكمله من حساب الطالب (من غير ما نغيّر أي حاجة تانية). */
const withLearnerId = async (items) => {
  const cache = {};
  for (const it of items) {
    if (it.learnerId || !it.uid) continue;
    if (!(it.uid in cache)) cache[it.uid] = String(((await db.collection('users').doc(it.uid).get()).data() || {}).publicId || '');
    it.learnerId = cache[it.uid];
  }
  return items;
};

/** كل شهاداتي. */
exports.getMyCertificates = onCall(async (request) => {
  const uid = reqUid(request);
  const snap = await db.collection('certificates').where('uid', '==', uid).limit(100).get();
  const st = await getCertSettings();
  const items = snap.docs.map((d) => ({ ...certView(d.data(), st), uid: d.data().uid })).sort((a, b) => Number(b.issuedAtMs) - Number(a.issuedAtMs));
  await withLearnerId(items);
  items.forEach((i) => { delete i.uid; i.certificationId = i.certNo; });
  return { ok: true, items };
});

/** تحقق عام (بدون تسجيل دخول): بيرجّع الاسم والكورس وتاريخ الإصدار والحالة فقط. data: { certNo } */
exports.verifyCertificate = onCall(async (request) => {
  const certNo = String(request.data?.certNo || '').trim().toUpperCase();
  if (!/^FHM-[A-Z0-9]{10}$/.test(certNo)) throw new HttpsError('invalid-argument', 'رقم الشهادة غير صحيح');
  const idx = (await db.collection('certificateIndex').doc(certNo).get()).data();
  if (!idx) return { ok: true, found: false };
  const c = (await db.collection('certificates').doc(`${idx.uid}_${idx.courseId}`).get()).data();
  if (!c) return { ok: true, found: false };
  const p = (await db.collection('purchases').doc(`${idx.uid}_${idx.courseId}`).get()).data() || {};
  const revoked = c.revoked === true || ['refunded', 'refunding'].includes(String(p.status || ''));
  return {
    ok: true, found: true, status: revoked ? 'revoked' : 'valid', learnerName: c.learnerName, courseTitle: c.courseTitle, issuedAtMs: c.issuedAtMs,
    examPercent: c.examPercent === undefined ? null : c.examPercent,
    examAttempt: c.examAttempt === undefined ? null : c.examAttempt,
  };
});

// ------------------------------------------------------------------ إدارة الشهادات (للأدمن)
const requireAdminUid = async (request) => {
  const uid = reqUid(request);
  if (!(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'للأدمن فقط');
  return uid;
};
const strip0 = (d) => d.replace(/^0+/, '');
const phoneVariants = (raw) => {
  const d = String(raw || '').replace(/\D/g, '');
  if (d.length < 6) return [];
  const t = strip0(d.startsWith('00') ? d.slice(2) : d);
  return [...new Set([d, t, '0' + t, '20' + t, '+' + t])].slice(0, 10);
};

/** قائمة كل الشهادات + بحث. data: { q?: إيميل | رقم الحساب | هاتف | رقم الشهادة | اسم } */
exports.adminListCertificates = onCall(async (request) => {
  await requireAdminUid(request);
  const q = String(request.data?.q || '').trim().slice(0, 100);
  let docs = [];
  const seen = new Set();
  const add = (d) => { if (d && d.exists && !seen.has(d.id)) { seen.add(d.id); docs.push(d); } };
  if (!q) {
    const snap = await db.collection('certificates').orderBy('issuedAtMs', 'desc').limit(100).get();
    snap.docs.forEach(add);
  } else {
    const upper = q.toUpperCase();
    if (/^FHM-[A-Z0-9]{4,10}$/.test(upper)) {
      const idx = (await db.collection('certificateIndex').doc(upper).get()).data();
      if (idx) add(await db.collection('certificates').doc(`${idx.uid}_${idx.courseId}`).get());
    }
    const uids = new Set();
    if (q.includes('@')) {
      for (const e of [q, q.toLowerCase()]) {
        (await db.collection('users').where('email', '==', e).limit(5).get()).docs.forEach((u) => uids.add(u.id));
      }
    }
    const digits = q.replace(/\D/g, '');
    if (digits.length >= 3 && !q.includes('@') && !/^FHM-/i.test(q)) {
      const pubVals = [digits, Number(digits)].filter((v) => v !== '' && !(typeof v === 'number' && !Number.isFinite(v)));
      for (const v of pubVals) {
        (await db.collection('users').where('publicId', '==', v).limit(5).get()).docs.forEach((u) => uids.add(u.id));
      }
      const pv = phoneVariants(q);
      if (pv.length) (await db.collection('users').where('phoneNumber', 'in', pv).limit(10).get()).docs.forEach((u) => uids.add(u.id));
    }
    if (uids.size === 0 && /^[a-zA-Z0-9_-]{20,40}$/.test(q)) uids.add(q);
    for (const uid of [...uids].slice(0, 10)) {
      (await db.collection('certificates').where('uid', '==', uid).limit(50).get()).docs.forEach(add);
    }
    if (!docs.length) {
      // بحث بالاسم داخل آخر 300 شهادة
      const ql = q.toLowerCase();
      const snap = await db.collection('certificates').orderBy('issuedAtMs', 'desc').limit(300).get();
      snap.docs.forEach((d) => { const c = d.data(); if (String(c.learnerName || '').toLowerCase().includes(ql) || String(c.courseTitle || '').toLowerCase().includes(ql)) add(d); });
      docs = docs.slice(0, 100);
    }
  }
  const st = await getCertSettings();
  const cache = {};
  const items = [];
  for (const d of docs.slice(0, 100)) {
    const c = d.data();
    if (!(c.uid in cache)) {
      const u = (await db.collection('users').doc(c.uid).get()).data() || {};
      cache[c.uid] = { email: String(u.email || ''), phone: String(u.phoneNumber || ''), publicId: String(u.publicId || '') };
    }
    items.push({ ...certView(c, st), uid: c.uid, revoked: c.revoked === true, rawSignatureUrl: c.signatureUrl || '', rawSealUrl: c.sealUrl || '', ...cache[c.uid] });
  }
  items.sort((a, b) => Number(b.issuedAtMs) - Number(a.issuedAtMs));
  return { ok: true, items, settings: { sealUrl: st.sealUrl || '', signatureUrl: st.signatureUrl || '' } };
});

const clampStr = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const okUrl = (v) => {
  const u = String(v || '').trim();
  if (!u) return '';
  if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(u) && u.length <= 350000) return u;
  if (/^https:\/\//.test(u) && u.length <= 1000) return u;
  throw new HttpsError('invalid-argument', 'صورة غير صالحة (PNG/JPG/WebP وحجمها صغير)');
};

/** تعديل بيانات شهادة. data: { certNo, fields: {...} } */
exports.adminUpdateCertificate = onCall(async (request) => {
  const adminUid = await requireAdminUid(request);
  const certNo = String(request.data?.certNo || '').trim().toUpperCase();
  const f = request.data?.fields || {};
  const idx = (await db.collection('certificateIndex').doc(certNo).get()).data();
  if (!idx) throw new HttpsError('not-found', 'الشهادة غير موجودة');
  const ref = db.collection('certificates').doc(`${idx.uid}_${idx.courseId}`);
  if (!(await ref.get()).exists) throw new HttpsError('not-found', 'الشهادة غير موجودة');
  const patch = {};
  if ('learnerName' in f) { patch.learnerName = clampStr(f.learnerName, 80); if (!patch.learnerName) throw new HttpsError('invalid-argument', 'الاسم مطلوب'); }
  if ('learnerId' in f) patch.learnerId = clampStr(f.learnerId, 30);
  if ('courseTitle' in f) { patch.courseTitle = clampStr(f.courseTitle, 120); if (!patch.courseTitle) throw new HttpsError('invalid-argument', 'اسم الكورس مطلوب'); }
  if ('instructorName' in f) patch.instructorName = clampStr(f.instructorName, 80);
  if ('description' in f) patch.description = clampStr(f.description, 220);
  for (const k of ['days', 'hours']) if (k in f) { const n = Number(f[k]); if (!Number.isFinite(n) || n < 0 || n > 100000) throw new HttpsError('invalid-argument', 'رقم غير صحيح'); patch[k] = Math.round(n * 10) / 10; }
  for (const k of ['issuedAtMs', 'startedAtMs', 'completedAtMs']) if (k in f && f[k] !== null && f[k] !== '') { const n = Number(f[k]); if (!Number.isFinite(n) || n < 1e12 || n > 4e12) throw new HttpsError('invalid-argument', 'تاريخ غير صحيح'); patch[k] = Math.floor(n); }
  if ('signatureUrl' in f) patch.signatureUrl = okUrl(f.signatureUrl);
  if ('sealUrl' in f) patch.sealUrl = okUrl(f.sealUrl);
  if ('revoked' in f) patch.revoked = f.revoked === true;
  if (!Object.keys(patch).length) throw new HttpsError('invalid-argument', 'مفيش تعديلات');
  patch.updatedAt = FV.serverTimestamp(); patch.updatedBy = adminUid;
  await ref.set(patch, { merge: true });
  await db.collection('adminLogs').add({ action: 'certificate_edited', details: `تعديل الشهادة ${certNo}: ${Object.keys(patch).filter((k) => !['updatedAt', 'updatedBy'].includes(k)).join(', ')}`, adminId: adminUid, timestamp: FV.serverTimestamp() }).catch(() => {});
  return { ok: true, certificate: certView((await ref.get()).data(), await getCertSettings()) };
});

/** إعدادات عامة للشهادات: ختم المنصة وإمضاء افتراضي. data: { sealUrl?, signatureUrl? } (نص فاضي = حذف) */
exports.adminSetCertificateSettings = onCall(async (request) => {
  const adminUid = await requireAdminUid(request);
  const patch = {};
  if ('sealUrl' in (request.data || {})) patch.sealUrl = okUrl(request.data.sealUrl);
  if ('signatureUrl' in (request.data || {})) patch.signatureUrl = okUrl(request.data.signatureUrl);
  if (!Object.keys(patch).length) throw new HttpsError('invalid-argument', 'مفيش تعديلات');
  patch.updatedAt = FV.serverTimestamp(); patch.updatedBy = adminUid;
  await db.collection(CERT_SETTINGS_DOC[0]).doc(CERT_SETTINGS_DOC[1]).set(patch, { merge: true });
  _certSettings = { at: 0, v: {} };
  await db.collection('adminLogs').add({ action: 'certificate_settings', details: 'تعديل ختم/إمضاء الشهادات', adminId: adminUid, timestamp: FV.serverTimestamp() }).catch(() => {});
  return { ok: true };
});

exports._lessonIds = lessonIds;
