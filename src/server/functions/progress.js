/**
 * تتبع تقدم الطالب في الكورسات (المصدر الوحيد للحقيقة: الخادم).
 * المستند: courseProgress/{uid}_{courseId} — الكتابة من الخادم فقط (لا قواعد عميل = مرفوض للعميل).
 * التطبيق والويب بيبلّغوا عن إتمام كل درس عبر reportLessonProgress، والنسبة بتتحسب هنا:
 *   percent = (الدروس المكتملة الموجودة فعلاً في الكورس / إجمالي دروس الكورس) × 100
 * بنفس النسبة بتتعمل قاعدة الاسترداد (requestCourseRefund) والشهادة.
 */
const { onCall, HttpsError } = require('./shim').https;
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
  const courseId = String(request.data?.courseId || '').trim();
  const lessonId = String(request.data?.lessonId || '').trim();
  const completed = request.data?.completed !== false;
  if (!courseId || !lessonId) throw new HttpsError('invalid-argument', 'الكورس أو الدرس غير محدد');
  if (!(await hasAccess(uid, courseId))) throw new HttpsError('permission-denied', 'لازم تكون مشترك في الكورس');
  const ids = await lessonIds(courseId);
  if (!ids.length) throw new HttpsError('failed-precondition', 'الكورس مفيهوش دروس');
  if (!ids.includes(lessonId)) throw new HttpsError('invalid-argument', 'الدرس مش تابع للكورس ده');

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
  if (out.percent >= 100) { try { certNo = (await issueCertificate(uid, courseId, out)).certNo; } catch (e) { console.warn('issueCertificate failed', e?.message); } }
  return { ok: true, ...view(out), certificateId: certNo };
});

/** تقدمي: كورس واحد (courseId) أو كل كورساتي. */
exports.getMyCourseProgress = onCall(async (request) => {
  const uid = reqUid(request);
  const courseId = String(request.data?.courseId || '').trim();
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
  const courseId = String(request.data?.courseId || '').trim();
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
const certView = (c) => ({
  certNo: c.certNo, courseId: c.courseId, learnerName: c.learnerName, learnerId: c.learnerId || '', courseTitle: c.courseTitle,
  instructorName: c.instructorName || '', description: c.description || '', days: c.days, hours: c.hours,
  issuedAtMs: c.issuedAtMs, startedAtMs: c.startedAtMs || null, completedAtMs: c.completedAtMs || null, signatureUrl: c.signatureUrl || '',
});

/** تصدر الشهادة مرة واحدة فقط لو الطالب أتم 100% فعلاً (من courseProgress)، وتفضل ثابتة. */
async function issueCertificate(uid, courseId, prog) {
  const ref = db.collection('certificates').doc(`${uid}_${courseId}`);
  const ex = await ref.get();
  if (ex.exists) return ex.data();
  const pg = prog || (await db.collection('courseProgress').doc(`${uid}_${courseId}`).get()).data() || {};
  if (Number(pg.percent || 0) < 100 || !pg.completedAtMs) throw new HttpsError('failed-precondition', 'الشهادة بتصدر بعد إتمام الكورس 100%');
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
    uid, courseId, certNo: '', learnerName: String(u.fullName || u.name || '').trim() || 'طالب فهمت', learnerId: String(u.publicId || ''),
    courseTitle: String(c.title || ''), instructorName: String(c.instructorName || ''),
    description: String(c.description || '').replace(/\s+/g, ' ').slice(0, 220), signatureUrl: String(c.certSignatureUrl || ''),
    days, hours, startedAtMs, completedAtMs: Number(pg.completedAtMs), issuedAtMs: Date.now(), createdAt: FV.serverTimestamp(),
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
  const courseId = String(request.data?.courseId || '').trim();
  if (!courseId) throw new HttpsError('invalid-argument', 'الكورس غير محدد');
  if (!(await hasAccess(uid, courseId)) && !(await db.collection('certificates').doc(`${uid}_${courseId}`).get()).exists) {
    throw new HttpsError('permission-denied', 'لازم تكون مشترك في الكورس');
  }
  const c = await issueCertificate(uid, courseId);
  return { ok: true, certificate: certView(c) };
});

/** كل شهاداتي. */
exports.getMyCertificates = onCall(async (request) => {
  const uid = reqUid(request);
  const snap = await db.collection('certificates').where('uid', '==', uid).limit(100).get();
  const items = snap.docs.map((d) => certView(d.data())).sort((a, b) => Number(b.issuedAtMs) - Number(a.issuedAtMs));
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
  return { ok: true, found: true, status: revoked ? 'revoked' : 'valid', learnerName: c.learnerName, courseTitle: c.courseTitle, issuedAtMs: c.issuedAtMs };
});

exports._lessonIds = lessonIds;
