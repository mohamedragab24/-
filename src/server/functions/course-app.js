'use strict';
/**
 * دوال تطبيقات الكورسات (أندرويد/ويندوز) — العقود وصلت من كود التطبيق ٣١ ديسمبر ٢٠٢٦.
 *
 *   getLessonPlayback {courseId, lessonId, sessionId, deviceId, platform} → {url, expiresAtMs, …}
 *   listCourseQuizAttempts {courseId, quizId?} → {items[], attempts[]}
 *   getCourseAnnotations {courseId, fileId} → {strokes[], updatedAtMs}
 *   saveCourseAnnotations {courseId, fileId, strokes[]} → {updatedAtMs}
 *   lessonHeartbeat {courseId, lessonId, sessionId, positionSeconds, playbackRate} → {ok}
 *   getMyCourseAccess {courseId} → {owned, lifetime, expiresAt, purchasedAtMs}
 *   createCourseUploadUrl {kind, courseId?, contentType, size, fileName} → {url, key, headers?}
 *   createCourse {title, description, price, capacityTier?, coverKey?, lessons[]} → {courseId}
 *
 * كلها بتحترم نفس قواعد الكورسات القائمة: الشراء/الاستحقاق، مفتاح التشغيل (SHR-27)،
 * صلاحية الوصول (SHR-25)، قفل الجهاز، ومسار الاختبارات الموجود.
 */
const { onCall, HttpsError } = require('./shim').https;
const { db, FV, isAdminUid } = require('./session-shared');
const { optionalId } = require('./validate-id');
const { presignedUrl } = require('./r2');

const DAY = 86400000;
const SIGNED_URL_TTL_MS = 15 * 60 * 1000;
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024 * 1024;

const reqUid = (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  return uid;
};

const courseOwnerUid = (c) => String(c.instructorId || c.ownerUid || c.instructorUid || c.createdBy || c.uid || '');

async function loadCourse(courseId) {
  const id = optionalId(courseId, 'courseId');
  if (!id) throw new HttpsError('invalid-argument', 'معرّف الكورس مطلوب');
  const snap = await db.collection('courses').doc(id).get();
  if (!snap.exists) throw new HttpsError('not-found', 'الكورس غير موجود');
  return { id, c: snap.data() || {} };
}

/** شراء مكتمل (المسار الجديد) أو قديم تحت users/{uid}/purchases. */
async function hasAccess(uid, courseId) {
  const p = await db.collection('purchases').doc(`${uid}_${courseId}`).get();
  if (p.exists && String((p.data() || {}).status || '') === 'completed') return p.data() || {};
  const legacy = await db.collection('users').doc(uid).collection('purchases').doc(courseId).get();
  if (legacy.exists && !['cancelled', 'refunded', 'refunding'].includes(String((legacy.data() || {}).status || ''))) return legacy.data() || {};
  return null;
}

async function isStaffOf(uid, course) {
  if (await isAdminUid(uid)) return true;
  return courseOwnerUid(course) === uid;
}

const video = require('./video-access')._video;

// ---------------------------------------------------------------- ١) التشغيل
/** data: { courseId, lessonId, sessionId, deviceId, platform } */
exports.getLessonPlayback = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const { id: courseId, c: course } = await loadCourse(d.courseId);
  const lessonId = optionalId(d.lessonId, 'lessonId');
  if (!lessonId) throw new HttpsError('invalid-argument', 'معرّف الدرس مطلوب');
  const sessionId = optionalId(d.sessionId, 'sessionId');
  const deviceId = String(d.deviceId || '').trim().slice(0, 80);
  const platform = String(d.platform || '').trim().toLowerCase().slice(0, 20);

  const lessonSnap = await db.collection('courses').doc(courseId).collection('lessons').doc(lessonId).get();
  if (!lessonSnap.exists) throw new HttpsError('not-found', 'الدرس غير موجود');
  const lesson = lessonSnap.data() || {};
  const isPreview = lesson.isPreview === true || lesson.isFreePreview === true;

  // ١) الاستحقاق
  const staff = await isStaffOf(uid, course);
  const purchase = staff || isPreview ? null : await hasAccess(uid, courseId);
  if (!staff && !isPreview && !purchase) throw new HttpsError('permission-denied', 'لازم تشتري الكورس الأول');

  // ٢) مفتاح التشغيل (SHR-27)
  video.assertPlaybackAllowed(video.policyOf(course), video.deviceClassFrom(request));

  // ٣) صلاحية الوصول (SHR-25)
  const expiresAtMs = staff || isPreview ? null : Number((purchase || {}).expiresAt || 0) || null;
  video.assertNotExpired(expiresAtMs);
  const ttlMs = video.clampTtl(SIGNED_URL_TTL_MS, expiresAtMs);
  if (ttlMs <= 0) throw new HttpsError('permission-denied', 'انتهت صلاحية الوصول لهذا المحتوى');

  // ٤) قفل الجهاز — نفس مستند deviceLocks اللي بيستخدمه تسجيل الدخول
  if (deviceId) {
    const lock = (await db.collection('deviceLocks').doc(uid).get()).data();
    if (lock && String(lock.deviceId || '') && String(lock.deviceId) !== deviceId) {
      throw new HttpsError('device-mismatch', `هذا الحساب مربوط بجهاز تاني (${String(lock.deviceName || 'جهاز آخر')}). قدّم طلب تغيير الجهاز من صفحة الأمان.`);
    }
  }

  // ٥) الجلسة: جلسة واحدة نشِطة لكل مستخدم/درس، ولو جهاز تاني بيستخدمها ⇒ session-conflict
  if (sessionId) {
    const ref = db.collection('coursePlaybackSessions').doc(sessionId);
    const cur = (await ref.get()).data();
    if (cur && String(cur.uid || '') !== uid) throw new HttpsError('permission-denied', 'الجلسة دي لمستخدم آخر');
    if (cur && deviceId && String(cur.deviceId || '') && String(cur.deviceId) !== deviceId && Date.now() - Number(cur.lastSeenAtMs || 0) < 2 * 60 * 1000) {
      throw new HttpsError('session-conflict', 'الجلسة شغالة على جهاز تاني. اقفل التشغيل هناك الأول.');
    }
    await ref.set({ uid, courseId, lessonId, deviceId, platform, lastSeenAtMs: Date.now(), startedAtMs: Number(cur?.startedAtMs || Date.now()) }, { merge: true });
  }

  // ٦) بوابة الاختبار: بتتفعّل بس لو الكورس معلّم quizGate = true
  if (!staff && course.quizGate === true) {
    const quizzes = await db.collection('courses').doc(courseId).collection('quizzes').get();
    for (const q of quizzes.docs) {
      const qd = q.data() || {};
      if (qd.gateBeforePlayback !== true) continue;
      const state = (await q.ref.collection('state').doc(uid).get()).data() || {};
      if (state.passed !== true) {
        throw new HttpsError('failed-precondition', `لازم تنجح في اختبار «${String(qd.title || 'الكورس')}» الأول قبل ما تشغّل الفيديوهات.`);
      }
    }
  }

  // ٧) التوقيع
  const r2Key = String(lesson.r2Key || '');
  const storagePath = String(lesson.storagePath || '');
  if (!r2Key && !storagePath) throw new HttpsError('failed-precondition', 'ملف الفيديو غير متاح حاليًا');
  let url = '';
  let exp = Date.now() + ttlMs;
  if (r2Key) {
    const signed = presignedUrl({ method: 'GET', key: r2Key, expiresSeconds: Math.floor(ttlMs / 1000) });
    url = signed.url; exp = signed.expiresAtMs;
  } else {
    const admin = require('firebase-admin');
    const bucketName = process.env.R2_BUCKET || undefined;
    const [signed] = await admin.storage().bucket(bucketName).file(storagePath).getSignedUrl({ version: 'v4', action: 'read', expires: Date.now() + ttlMs });
    url = signed;
  }
  const expiresInSeconds = Math.max(0, Math.floor((exp - Date.now()) / 1000));
  // الشكل اللي التطبيق بيقبله: url + بدائل
  return { url, videoUrl: url, signedUrl: url, playbackUrl: url, expiresAtMs: exp, expiresAt: exp, expiresInSeconds };
});

// ---------------------------------------------------------------- ٢) محاولات الاختبارات
/** data: { courseId, quizId? } */
exports.listCourseQuizAttempts = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const { id: courseId, c: course } = await loadCourse(d.courseId);
  const staff = await isStaffOf(uid, course);
  const quizId = optionalId(d.quizId, 'quizId');
  const quizzes = quizId
    ? [db.collection('courses').doc(courseId).collection('quizzes').doc(quizId)]
    : (await db.collection('courses').doc(courseId).collection('quizzes').get()).docs.map((x) => x.ref);
  const items = [];
  for (const qRef of quizzes) {
    const snap = await qRef.collection('attempts').limit(200).get();
    for (const a of snap.docs) {
      const v = a.data() || {};
      if (!staff && String(v.uid || '') !== uid) continue;
      items.push({
        id: a.id, uid: String(v.uid || ''), name: String(v.name || ''), quizId: String(v.quizId || qRef.id),
        attemptNumber: Number(v.attemptNumber || 0), cycle: Number(v.cycle || 1),
        answers: Array.isArray(v.answers) ? v.answers : [], essayAnswers: Array.isArray(v.answers) ? v.answers : [],
        score: Number(v.percent || 0), percent: Number(v.percent || 0),
        autoScore: Number(v.autoScore || 0), essayScore: v.essayScore ?? null,
        passed: v.passed === true, status: String(v.status || ''),
        submittedAtMs: v.submittedAt?.toMillis?.() || 0,
      });
    }
  }
  items.sort((a, b) => b.submittedAtMs - a.submittedAtMs);
  return { ok: true, items, attempts: items };
});

// ---------------------------------------------------------------- ٣+٤) التعليقات على الملفات
function cleanStrokes(raw) {
  const list = Array.isArray(raw) ? raw.slice(0, 2000) : [];
  return list.map((s) => ({
    page: Math.max(0, Math.floor(Number(s?.page || 0))),
    tool: String(s?.tool || 'pen').slice(0, 20),
    color: /^#[0-9a-fA-F]{6}$/.test(String(s?.color || '')) ? String(s.color) : '#000000',
    width: Math.min(64, Math.max(1, Number(s?.width || 2))),
    points: (Array.isArray(s?.points) ? s.points.slice(0, 5000) : []).map((p) => {
      const x = Array.isArray(p) ? Number(p[0]) : Number(p?.x);
      const y = Array.isArray(p) ? Number(p[1]) : Number(p?.y);
      return [Math.min(1, Math.max(0, Number.isFinite(x) ? x : 0)), Math.min(1, Math.max(0, Number.isFinite(y) ? y : 0))];
    }),
  }));
}

async function annotationRef(uid, d) {
  const { id: courseId, c: course } = await loadCourse(d.courseId);
  const fileId = optionalId(d.fileId, 'fileId');
  if (!fileId) throw new HttpsError('invalid-argument', 'معرّف الملف مطلوب');
  const staff = await isStaffOf(uid, course);
  if (!staff && !(await hasAccess(uid, courseId))) throw new HttpsError('permission-denied', 'لازم تكون مشترك في الكورس');
  return db.collection('courses').doc(courseId).collection('annotations').doc(fileId);
}

/** data: { courseId, fileId } */
exports.getCourseAnnotations = onCall(async (request) => {
  const uid = reqUid(request);
  const ref = await annotationRef(uid, request.data || {});
  const snap = await ref.get();
  const v = snap.exists ? (snap.data() || {}) : {};
  const mine = v.byUid && v.byUid[uid] ? v.byUid[uid] : null;
  const data = mine || v;
  return { strokes: Array.isArray(data.strokes) ? data.strokes : [], updatedAtMs: Number(data.updatedAtMs || 0) };
});

/** data: { courseId, fileId, strokes } */
exports.saveCourseAnnotations = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const ref = await annotationRef(uid, d);
  const strokes = cleanStrokes(d.strokes ?? d.annotations);
  const at = Date.now();
  await ref.set({ byUid: { [uid]: { strokes, updatedAtMs: at } }, updatedAtMs: at, updatedBy: uid, updatedAt: FV.serverTimestamp() }, { merge: true });
  return { updatedAtMs: at };
});

// ---------------------------------------------------------------- ٥) نبضة التشغيل
/** data: { courseId, lessonId, sessionId, positionSeconds, playbackRate } */
exports.lessonHeartbeat = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const courseId = optionalId(d.courseId, 'courseId');
  const lessonId = optionalId(d.lessonId, 'lessonId');
  const sessionId = optionalId(d.sessionId, 'sessionId');
  if (!courseId || !lessonId) throw new HttpsError('invalid-argument', 'بيانات الدرس ناقصة');
  const position = Math.max(0, Math.floor(Number(d.positionSeconds || 0)));
  const rate = Math.min(4, Math.max(0.25, Number(d.playbackRate || 1)));
  if (sessionId) {
    await db.collection('coursePlaybackSessions').doc(sessionId).set({
      uid, courseId, lessonId, positionSeconds: position, playbackRate: rate,
      lastSeenAtMs: Date.now(), lastHeartbeatAt: FV.serverTimestamp(),
    }, { merge: true });
  }
  // سطر تقدّم مختصر لكل درس (آخر موضع) — مفيد للاستكمال
  await db.collection('users').doc(uid).collection('courseProgress').doc(`${courseId}_${lessonId}`).set({
    courseId, lessonId, positionSeconds: position, updatedAtMs: Date.now(),
  }, { merge: true }).catch(() => {});
  return { ok: true, positionSeconds: position };
});

// ---------------------------------------------------------------- ٦) استحقاق المستخدم
/** data: { courseId } */
exports.getMyCourseAccess = onCall(async (request) => {
  const uid = reqUid(request);
  const { id: courseId, c: course } = await loadCourse(request.data?.courseId);
  const staff = await isStaffOf(uid, course);
  if (staff) return { ok: true, owned: true, lifetime: true, expiresAt: null, purchasedAtMs: 0, staff: true };
  const p = await hasAccess(uid, courseId);
  if (!p) return { ok: true, owned: false, lifetime: false, expiresAt: null, purchasedAtMs: 0 };
  const expiresAt = Number(p.expiresAt || 0) || null;
  const expired = expiresAt != null && expiresAt <= Date.now();
  return {
    ok: true, owned: !expired, lifetime: expiresAt == null, expiresAt,
    purchasedAtMs: p.purchasedAt?.toMillis?.() || Number(p.purchasedAtMs || 0) || 0,
    expired,
  };
});

// ---------------------------------------------------------------- ٧) رابط رفع
/** data: { kind:'cover'|'lesson'|'file', courseId?, contentType, size, fileName } */
exports.createCourseUploadUrl = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const kind = String(d.kind || '').trim();
  if (!['cover', 'lesson', 'file'].includes(kind)) throw new HttpsError('invalid-argument', 'نوع الرفع غير صحيح');
  const size = Math.max(0, Math.floor(Number(d.size || 0)));
  if (size > MAX_UPLOAD_BYTES) throw new HttpsError('invalid-argument', 'حجم الملف أكبر من المسموح');
  const contentType = String(d.contentType || 'application/octet-stream').slice(0, 100);
  const fileName = String(d.fileName || 'file').replace(/[^\w.\-]+/g, '_').slice(0, 120);
  const courseId = optionalId(d.courseId, 'courseId');
  if (courseId) {
    const { c } = await loadCourse(courseId);
    if (!(await isStaffOf(uid, c))) throw new HttpsError('permission-denied', 'الكورس مش بتاعك');
  }
  const key = `courses/${courseId || `u_${uid}`}/${kind}/${Date.now()}_${fileName}`;
  const signed = presignedUrl({ method: 'PUT', key, expiresSeconds: 900, contentType });
  return { url: signed.url, key, headers: { 'Content-Type': contentType }, expiresAtMs: signed.expiresAtMs };
});

// ---------------------------------------------------------------- ٨) إنشاء كورس
/** data: { title, description, price, capacityTier?, coverKey?, lessons:[{title, description?, videoKey?, durationMinutes?}] } */
exports.createCourse = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const me = (await db.collection('users').doc(uid).get()).data() || {};
  const canTeach = me.isAdmin === true || me.role === 'admin' || me.role === 'mufhem' || me.mode === 'mofahhem' || me.role === 'teacher';
  if (!canTeach) throw new HttpsError('permission-denied', 'إنشاء الكورسات للمفهمين بس');
  const title = String(d.title || '').trim().slice(0, 200);
  if (title.length < 3) throw new HttpsError('invalid-argument', 'عنوان الكورس مطلوب');
  const price = Math.max(0, Math.round(Number(d.price || 0) * 100) / 100);
  const description = String(d.description || '').slice(0, 5000);
  const capacityTier = String(d.capacityTier || '').slice(0, 20);
  const coverKey = String(d.coverKey || '').slice(0, 400);
  const lessons = Array.isArray(d.lessons) ? d.lessons.slice(0, 300) : [];
  const catFields = require('./categories').categoryFields(d, { label: 'تصنيف الكورس' }) || {};
  const courseRef = db.collection('courses').doc();
  const nowMs = Date.now();
  await courseRef.set({
    id: courseRef.id, title, description, price, currency: 'EGP',
    instructorId: uid, instructorName: String(me.name || me.fullName || ''),
    ...(capacityTier ? { capacityTier } : {}),
    ...(coverKey ? { coverKey, coverUrl: `r2cover:${courseRef.id}:${coverKey}` } : {}),
    ...catFields,
    status: 'pending', isPublished: false, purchaseEnabled: true,
    lessonCount: lessons.length, totalEnrollments: 0, rating: 0, ratingCount: 0,
    createdAtMs: nowMs, createdAt: FV.serverTimestamp(), updatedAtMs: nowMs, updatedAt: FV.serverTimestamp(),
  });
  if (lessons.length) {
    const batch = db.batch();
    lessons.forEach((l, i) => {
      const ref = courseRef.collection('lessons').doc();
      batch.set(ref, {
        title: String(l.title || `درس ${i + 1}`).slice(0, 200),
        description: String(l.description || '').slice(0, 2000),
        order: i + 1, lessonNumber: i + 1,
        durationMinutes: Math.max(0, Number(l.durationMinutes || 0)),
        videoKey: String(l.videoKey || '').slice(0, 400),
        ...(l.videoKey ? { r2Key: String(l.videoKey).slice(0, 400) } : {}),
        isPreview: i === 0, isFreePreview: i === 0,
        createdAt: FV.serverTimestamp(),
      });
    });
    await batch.commit();
  }
  return { courseId: courseRef.id, ok: true };
});
