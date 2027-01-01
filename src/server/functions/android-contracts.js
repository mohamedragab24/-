/**
 * عقود دوال تطبيق أندرويد (والديسكتوب) — الدفعة الثانية.
 * المصدر: api-contract-32 (عقد مكتوب بالحرف من كود التطبيق).
 *
 * قواعد: الرد plain object، التوثيق من request.auth.uid، أخطاء HttpsError برسالة عربية،
 * وقبول التكرار بهدوء في مسارات التليمتري.
 * مفيش أي منطق مالي جديد هنا: أي مسار دفع بيمر على الدوال الموجودة.
 */
const { onCall, HttpsError } = require('./shim').https;
const admin = require('firebase-admin');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;
const nowMs = () => Date.now();

const reqUid = (request) => {
  const uid = request?.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  return uid;
};
const pick = (d, keys) => {
  for (const k of keys) { if (d && d[k] !== undefined && d[k] !== null && d[k] !== '') return d[k]; }
  return undefined;
};
const str = (v) => String(v === undefined || v === null ? '' : v);
const num = (v) => Number(v) || 0;
const stars = (v) => { const n = Math.round(Number(v) || 0); return n >= 1 && n <= 5 ? n : 0; };
const iso = (v) => {
  if (!v) return '';
  if (typeof v === 'number') return new Date(v).toISOString();
  if (typeof v === 'string') return v;
  if (typeof v.toMillis === 'function') return new Date(v.toMillis()).toISOString();
  if (typeof v.toDate === 'function') return v.toDate().toISOString();
  return '';
};
const callExisting = async (name, request, extraData) => {
  const fns = require('./index');
  const entry = fns[name];
  if (!entry || !entry.__callable) throw new HttpsError('not-found', `الدالة ${name} غير متاحة`);
  const req = extraData ? { ...request, data: { ...(request?.data || {}), ...extraData } } : request;
  return entry.handler(req);
};
async function meOf(uid) { return (await db.collection('users').doc(String(uid)).get()).data() || {}; }
async function isAdminUid(uid) { const me = await meOf(uid); return me.isAdmin === true || me.role === 'admin'; }

/* ======================= أ) التقييمات ======================= */

const courseRatingId = (courseId, uid) => `c_${courseId}_${uid}`;
const sessionRatingKey = (targetId, uid) => `r_${targetId}_${uid}`;

/** تقييمات كورس أو مفهم: المتوسط + العدد + أول الكومنتات. */
exports.getRatings = onCall(async (request) => {
  const d = request.data || {};
  const courseId = str(pick(d, ['courseId', 'course_id'])).trim();
  const mufhemId = str(pick(d, ['mufhemId', 'mufhem_id'])).trim();
  if (!courseId && !mufhemId) throw new HttpsError('invalid-argument', 'حدد الكورس أو المفهم');
  let docs = [];
  if (courseId) {
    const snap = await db.collection('courseRatings').where('courseId', '==', courseId).limit(300).get();
    docs = snap.docs.map((x) => x.data() || {});
  } else {
    const a = await db.collection('courseRatings').where('mufhemId', '==', mufhemId).limit(200).get();
    const b = await db.collection('sessionRatings').where('mufhemId', '==', mufhemId).limit(200).get();
    docs = [...a.docs, ...b.docs].map((x) => x.data() || {});
  }
  const list = docs
    .map((r) => ({
      comment: str(r.comment || r.courseComment || r.mufhemComment),
      stars: stars(r.stars || r.courseStars || r.mufhemStars || r.quality),
      authorName: r.hideName === true ? '' : str(r.authorName || r.name),
      authorAvatar: str(r.authorAvatar || ''),
      createdAt: iso(r.createdAt || r.createdAtMs),
    }))
    .filter((r) => r.stars > 0);
  const count = list.length;
  const average = count ? Math.round((list.reduce((s, r) => s + r.stars, 0) / count) * 100) / 100 : 0;
  const comments = list.filter((r) => r.comment).slice(0, 20);
  return { average, count, commentsTotal: list.filter((r) => r.comment).length, comments, ratings: comments };
});

/** إرسال/تحديث تقييم — مستخدم واحد = تقييم واحد لكل هدف. */
exports.submitRating = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const istifhamId = str(pick(d, ['istifhamId', 'requestId'])).trim();
  const courseId = str(pick(d, ['courseId', 'course_id'])).trim();
  if (!istifhamId && !courseId) throw new HttpsError('invalid-argument', 'حدد الجلسة أو الكورس');
  const courseStars = stars(pick(d, ['courseStars', 'stars', 'quality']));
  const mufhemStars = stars(pick(d, ['mufhemStars', 'mufhemRating']));
  const hideName = d.hideName === true;
  const me = await meOf(uid);
  const authorName = str(me.name || me.fullName || request.auth?.token?.name || '');
  let ratingId = '';
  if (istifhamId) {
    const r = (await db.collection('istifhams').doc(istifhamId).get()).data();
    if (!r) throw new HttpsError('not-found', 'الاستفهام غير موجود');
    if (str(r.mustafhemId) !== uid) throw new HttpsError('permission-denied', 'التقييم لصاحب الجلسة فقط');
    ratingId = sessionRatingKey(istifhamId, uid);
    await db.collection('sessionRatings').doc(ratingId).set({
      requestId: istifhamId, uid, mustafhemId: uid, mufhemId: str(r.mufhemId),
      quality: courseStars || mufhemStars, mufhemRating: mufhemStars || courseStars,
      stars: courseStars || mufhemStars, comment: str(pick(d, ['courseComment', 'comment', 'details'])).slice(0, 800),
      mufhemComment: str(pick(d, ['mufhemComment'])).slice(0, 800),
      hideName, authorName, authorAvatar: str(me.avatarUrl || ''), updatedAtMs: nowMs(), updatedAt: FV.serverTimestamp(),
    }, { merge: true });
    return { ok: true, ratingId };
  }
  const c = (await db.collection('courses').doc(courseId).get()).data();
  if (!c) throw new HttpsError('not-found', 'الكورس غير موجود');
  const bought = await db.collection('purchases').doc(`${uid}_${courseId}`).get();
  if (!(bought.exists && str(bought.data()?.status) === 'completed')) throw new HttpsError('failed-precondition', 'التقييم بعد شراء الكورس فقط');
  ratingId = courseRatingId(courseId, uid);
  await db.collection('courseRatings').doc(ratingId).set({
    courseId, uid, mufhemId: str(c.instructorId || c.ownerUid || ''),
    stars: courseStars || mufhemStars, courseStars: courseStars || mufhemStars, mufhemStars,
    comment: str(pick(d, ['courseComment', 'comment'])).slice(0, 800),
    mufhemComment: str(pick(d, ['mufhemComment'])).slice(0, 800),
    hideName, authorName, authorAvatar: str(me.avatarUrl || ''), updatedAtMs: nowMs(), updatedAt: FV.serverTimestamp(),
  }, { merge: true });
  return { ok: true, ratingId };
});

/** هل الحساب مسموح له يقيّم، وهل قيّم بالفعل. */
exports.getMyRatingStatus = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const kind = str(pick(d, ['kind', 'type']) || 'session').toLowerCase();
  const requestId = str(pick(d, ['requestId', 'istifhamId'])).trim();
  const courseId = str(pick(d, ['courseId', 'course_id'])).trim();
  if (kind === 'course' || courseId) {
    if (!courseId) throw new HttpsError('invalid-argument', 'معرّف الكورس مطلوب');
    const rated = (await db.collection('courseRatings').doc(courseRatingId(courseId, uid)).get()).exists;
    const bought = (await db.collection('purchases').doc(`${uid}_${courseId}`).get());
    return { rated, eligible: bought.exists && str(bought.data()?.status) === 'completed' };
  }
  if (!requestId) throw new HttpsError('invalid-argument', 'معرّف الجلسة مطلوب');
  const rated = (await db.collection('sessionRatings').doc(sessionRatingKey(requestId, uid)).get()).exists;
  const r = (await db.collection('istifhams').doc(requestId).get()).data() || {};
  const ended = ['completed', 'done', 'closed', 'paid'].includes(str(r.status)) || Number(r.endedAtMs || 0) > 0;
  return { rated, eligible: str(r.mustafhemId) === uid && ended };
});

/* ======================= ب) عروض المفهم ======================= */

/** يقدّم/يحدّث عرض المفهم على استفهام. */
exports.submitOffer = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const requestId = str(pick(d, ['requestId', 'istifhamId', 'id'])).trim();
  const amount = num(pick(d, ['amount', 'price', 'offerAmount']));
  if (!requestId) throw new HttpsError('invalid-argument', 'معرّف الاستفهام مطلوب');
  if (!(amount > 0)) throw new HttpsError('invalid-argument', 'اكتب سعر العرض');
  const me = await meOf(uid);
  if (!(me.role === 'mufhem' || me.mode === 'mofahhem' || me.isAdmin === true)) throw new HttpsError('permission-denied', 'تقديم العروض للمُفهمين فقط');
  const rRef = db.collection('istifhams').doc(requestId);
  const r = (await rRef.get()).data();
  if (!r) throw new HttpsError('not-found', 'الاستفهام غير موجود');
  if (str(r.mustafhemId) === uid) throw new HttpsError('failed-precondition', 'مينفعش تقدّم عرض على استفهامك');
  if (str(r.mufhemId) && str(r.mufhemId) !== uid) throw new HttpsError('failed-precondition', 'الاستفهام مسند لمفهم تاني');
  const floor = num(r.minPrice || r.friendsFloor || 0);
  if (floor > 0 && amount < floor) throw new HttpsError('failed-precondition', `سعر العرض أقل من الحد الأدنى (${floor} جنيه)`);
  const oRef = rRef.collection('offers').doc(uid);
  const existed = (await oRef.get()).exists;
  const data = {
    offerId: uid, requestId, mufhemId: uid, mufhemName: str(me.name || me.fullName || ''),
    amount, sessionType: str(pick(d, ['sessionType']) || 'single'), sessionDuration: num(pick(d, ['sessionDuration'])) || 0,
    readyAt: str(pick(d, ['readyAt'])), details: str(pick(d, ['details', 'note'])).slice(0, 800),
    source: str(pick(d, ['source']) || 'app'), status: 'pending',
    // A-07: اختيار المفهم لسطح التشغيل
    desktop_playback: str(pick(d, ['desktop_playback', 'desktopPlayback'])) || 'mobile_tablet',
    updatedAtMs: nowMs(), updatedAt: FV.serverTimestamp(),
    createdAt: existed ? undefined : FV.serverTimestamp(), createdAtMs: existed ? undefined : nowMs(),
  };
  Object.keys(data).forEach((k) => data[k] === undefined && delete data[k]);
  await oRef.set(data, { merge: true });
  // فهرس مساعد لـ«عروضي» (قراءة مباشرة بدون collectionGroup)
  await db.collection('myOffers').doc(`${uid}_${requestId}`).set({
    uid, offerId: uid, requestId, amount, status: 'pending',
    requestTitle: str(r.title || r.subject || 'استفهام'),
    requestStatus: str(r.status || ''), readyAt: str(pick(d, ['readyAt'])),
    details: str(pick(d, ['details', 'note'])).slice(0, 800),
    desktop_playback: str(pick(d, ['desktop_playback', 'desktopPlayback'])) || 'mobile_tablet',
    createdAtMs: nowMs(), updatedAtMs: nowMs(),
  }, { merge: true });
  const countSnap = await rRef.collection('offers').limit(200).get();
  await rRef.set({ offersCount: countSnap.size, lastOfferAtMs: nowMs() }, { merge: true }).catch(() => {});
  return { offerId: uid, updated: existed, offersCount: countSnap.size };
});

/** عروضي — مرتّبة تنازليًا. */
exports.listMyOffers = onCall(async (request) => {
  const uid = reqUid(request);
  const snap = await db.collection('myOffers').where('uid', '==', uid).limit(300).get();
  const offers = snap.docs.map((x) => {
    const v = x.data() || {};
    return {
      offerId: str(v.offerId || ''), requestId: str(v.requestId || ''), requestTitle: str(v.requestTitle || ''),
      amount: num(v.amount), status: str(v.status || 'pending'), readyAt: str(v.readyAt || ''),
      createdAt: iso(v.createdAtMs), details: str(v.details || ''), requestStatus: str(v.requestStatus || ''),
      createdAtMs: num(v.createdAtMs),
    };
  }).sort((a, b) => b.createdAtMs - a.createdAtMs).map(({ createdAtMs, ...rest }) => rest);
  return { offers, items: offers, count: offers.length };
});

/* ======================= ج) أعمالي والملفات ======================= */

/** رابط رفع صورة سؤال اختبار — نفس عقد رفع ملفات الكورس. */
exports.createQuizImageUploadUrl = onCall(async (request) => {
  reqUid(request);
  const d = request.data || {};
  const courseId = str(pick(d, ['courseId', 'course_id'])).trim();
  if (!courseId) throw new HttpsError('invalid-argument', 'معرّف الكورس مطلوب');
  // createCourseUploadUrl بيقبل kind من ['cover','lesson','file'] — صور أسئلة الاختبار بتمشي كـfile
  const out = await callExisting('createCourseUploadUrl', { ...request, data: { ...d, courseId, kind: 'file', fileName: pick(d, ['fileName', 'name']), contentType: pick(d, ['contentType']), size: pick(d, ['size']) } });
  return { ...out, ok: true, url: str(out?.url || out?.uploadUrl || ''), key: str(out?.key || out?.objectKey || '') };
});

/** تفريغ تعليقات ملف في كورس (المالك أو من يملك صلاحية التعديل). */
exports.clearCourseAnnotations = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const courseId = str(pick(d, ['courseId', 'course_id'])).trim();
  const fileId = str(pick(d, ['fileId', 'file_id'])).trim();
  if (!courseId || !fileId) throw new HttpsError('invalid-argument', 'معرّف الكورس والملف مطلوبين');
  const c = (await db.collection('courses').doc(courseId).get()).data() || {};
  const owner = [c.instructorId, c.ownerUid, c.instructorUid, c.createdBy].map(str).includes(uid);
  if (!owner && !(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'تفريغ التعليقات لصاحب الكورس فقط');
  const ref = db.collection('courses').doc(courseId).collection('files').doc(fileId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'الملف غير موجود');
  const before = Array.isArray(snap.data()?.annotations) ? snap.data().annotations.length : 0;
  await ref.set({ annotations: [], annotationsClearedAtMs: nowMs(), annotationsClearedBy: uid }, { merge: true });
  return { ok: true, cleared: before };
});

/* ======================= د) الإشعارات ======================= */

exports.getUnreadNotificationCount = onCall(async (request) => {
  const uid = reqUid(request);
  const snap = await db.collection('users').doc(uid).collection('notifications').where('read', '==', false).limit(500).get();
  const count = snap.docs.filter((x) => {
    const v = x.data() || {};
    return v.archived !== true && v.deleted !== true;
  }).length;
  return { count };
});

/* ======================= هـ) الهوية والحساب ======================= */

exports.getMyAdminRole = onCall(async (request) => {
  const uid = reqUid(request);
  const me = await meOf(uid);
  // بند أمان: مفيش إيميل ثابت في الكود — الصلاحية من claims أو من مستند users
  const claims = request.auth?.token || {};
  const isOwner = me.isOwner === true || str(me.role) === 'owner' || claims.master === true || claims.owner === true || claims.admin === true;
  const isAdmin = me.isAdmin === true || str(me.role) === 'admin' || isOwner;
  const isStaff = isAdmin || me.isStaff === true || str(me.role) === 'staff';
  return { isOwner, isAdmin, isStaff, fullName: str(me.name || me.fullName || '') };
});

exports.updateOwnerName = onCall(async (request) => {
  const uid = reqUid(request);
  const me = await meOf(uid);
  const isOwner = me.isOwner === true || str(me.role) === 'owner' || str(me.role) === 'admin' || me.isAdmin === true;
  if (!isOwner) throw new HttpsError('permission-denied', 'تعديل الاسم للمالك أو الأدمن فقط');
  const fullName = str(pick(request.data || {}, ['fullName', 'name'])).trim();
  if (fullName.length < 3 || fullName.length > 80) throw new HttpsError('invalid-argument', 'الاسم من 3 إلى 80 حرفًا');
  await db.collection('users').doc(uid).set({ name: fullName, fullName, updatedAtMs: nowMs() }, { merge: true });
  return { fullName };
});

exports.revokeOtherSessions = onCall(async (request) => {
  const uid = reqUid(request);
  await admin.auth().revokeRefreshTokens(uid);
  return { revoked: true };
});

/* ======================= و) الأدمن ======================= */

exports.adminOverviewStats = onCall(async (request) => {
  const uid = reqUid(request);
  const me = await meOf(uid);
  const isOwner = me.isOwner === true || str(me.role) === 'owner';
  if (!(await isAdminUid(uid)) && !isOwner) throw new HttpsError('permission-denied', 'الأدمن فقط');
  const count = async (name, fn) => { try { const s = await db.collection(name).limit(1000).get(); return fn ? s.docs.filter((d) => fn(d.data() || {})).length : s.size; } catch (_) { return 0; } };
  const [users, mufhems, courses, works, groups, requests, paidRequests, pendingPayments, identityPending] = await Promise.all([
    count('users'), count('users', (u) => u.role === 'mufhem' || u.mode === 'mofahhem'), count('courses'),
    count('portfolio'), count('groups'), count('istifhams'), count('istifhams', (r) => str(r.status) === 'paid'),
    count('payments', (p) => str(p.status) === 'pending_verification'), count('users', (u) => str(u.verificationStatus) === 'pending'),
  ]);
  const students = Math.max(0, users - mufhems);
  return {
    users, usersCount: users, totalUsers: users, students, mustafhems: students, mufhems, lecturers: mufhems,
    courses, works, groups, requests, istifhams: requests, sessions: paidRequests, paidSessions: paidRequests,
    revenue: 0, walletTopUps: pendingPayments, pendingTopUps: pendingPayments,
    complaints: await count('sessionComplaints'), pendingContent: await count('courses', (c) => str(c.status) === 'pending'),
    identityPending, recordings: await count('sessionRecordings'),
  };
});

/* ======================= ز) تحليلات الجلسات ======================= */

const logRef = (id) => db.collection('sessionLogs').doc(String(id));

exports.sessionLogStart = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const ref = db.collection('sessionLogs').doc();
  await ref.set({
    uid, groupId: str(pick(d, ['groupId'])), requestId: str(pick(d, ['requestId'])),
    role: str(pick(d, ['role']) || 'student'), mediaMode: str(pick(d, ['mediaMode'])),
    startedAt: str(pick(d, ['startedAt'])) || new Date().toISOString(),
    startedAtMs: nowMs(), status: 'open', createdAt: FV.serverTimestamp(),
  }, { merge: true });
  return { sessionLogId: ref.id };
});

exports.sessionHeartbeat = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const id = str(pick(d, ['sessionLogId', 'id'])).trim();
  if (!id) throw new HttpsError('invalid-argument', 'معرّف سجل الجلسة مطلوب');
  const ref = logRef(id);
  const snap = await ref.get();
  if (!snap.exists) return { ok: true, skipped: 'unknown_log' };
  if (str(snap.data()?.uid) !== uid) throw new HttpsError('permission-denied', 'السجل مش بتاعك');
  const beats = Array.isArray(snap.data()?.heartbeats) ? snap.data().heartbeats.slice(-20) : [];
  beats.push({ at: pick(d, ['at']), rttMs: num(pick(d, ['rttMs'])), packetLossPct: num(pick(d, ['packetLossPct'])), networkQuality: str(pick(d, ['networkQuality'])), networkType: str(pick(d, ['networkType'])), mediaMode: str(pick(d, ['mediaMode'])), audioOnly: d.audioOnly === true, cameraOn: d.cameraOn === true, screenSharing: d.screenSharing === true, batteryPct: num(pick(d, ['batteryPct'])), atMs: nowMs() });
  await ref.set({ heartbeats: beats, lastBeatMs: nowMs(), appVersion: str(pick(d, ['appVersion'])), platform: str(pick(d, ['platform'])), deviceModel: str(pick(d, ['deviceModel'])), osVersion: str(pick(d, ['osVersion'])) }, { merge: true });
  return { ok: true };
});

exports.sessionEvent = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const id = str(pick(d, ['sessionLogId', 'id'])).trim();
  const events = Array.isArray(d.events) ? d.events.slice(0, 50) : [];
  if (!id) throw new HttpsError('invalid-argument', 'معرّف سجل الجلسة مطلوب');
  const ref = logRef(id);
  const snap = await ref.get();
  if (!snap.exists) return { ok: true, skipped: 'unknown_log' };
  if (str(snap.data()?.uid) !== uid) throw new HttpsError('permission-denied', 'السجل مش بتاعك');
  const prev = Array.isArray(snap.data()?.events) ? snap.data().events.slice(-200) : [];
  await ref.set({ events: [...prev, ...events.map((e) => ({ ...(e || {}), receivedAtMs: nowMs() }))].slice(-300) }, { merge: true });
  return { ok: true };
});

exports.sessionLogEnd = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const id = str(pick(d, ['sessionLogId', 'id'])).trim();
  if (!id) throw new HttpsError('invalid-argument', 'معرّف سجل الجلسة مطلوب');
  const ref = logRef(id);
  const snap = await ref.get();
  if (!snap.exists) return { ok: true, already_closed: true };
  if (str(snap.data()?.uid) !== uid) throw new HttpsError('permission-denied', 'السجل مش بتاعك');
  if (str(snap.data()?.status) === 'closed') return { ok: true, already_closed: true };
  await ref.set({ status: 'closed', endReason: str(pick(d, ['endReason'])), endedBy: str(pick(d, ['endedBy'])), summary: d.summary || null, endedAtMs: nowMs(), endedAt: FV.serverTimestamp() }, { merge: true });
  return { ok: true };
});

exports.sessionLogBatch = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const sessions = Array.isArray(d.sessions) ? d.sessions.slice(0, 40) : [];
  let written = 0; const skipped = [];
  for (const s of sessions) {
    const id = str(pick(s || {}, ['sessionLogId', 'id'])).trim();
    if (!id) { skipped.push('no_id'); continue; }
    const ref = logRef(id);
    const snap = await ref.get();
    if (snap.exists) { skipped.push(id); continue; }
    await ref.set({ ...(s || {}), uid, status: 'closed', receivedAtMs: nowMs(), source: 'batch' }, { merge: true });
    written++;
  }
  return { ok: true, written, skipped };
});

/* ======================= ح) المجموعات ======================= */

/** استخدام خطة المجموعة بالشكل اللي التطبيق بيرسمه (storage/students). */
exports.getGroupPlanUsage = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const groupId = str(pick(d, ['groupId', 'group_id', 'id'])).trim();
  if (!groupId) throw new HttpsError('invalid-argument', 'معرّف المجموعة مطلوب');
  const ref = db.collection('groups').doc(groupId);
  const g = (await ref.get()).data();
  if (!g) throw new HttpsError('not-found', 'المجموعة غير موجودة');
  const allowed = str(g.ownerUid) === uid || (await isAdminUid(uid)) || (await ref.collection('members').doc(uid).get()).exists;
  if (!allowed) throw new HttpsError('permission-denied', 'لست عضوًا في هذه المجموعة');
  const base = await callExisting('getGroupUsage', { ...request, data: { ...d, groupId } }).catch(() => ({}));
  const GB = 1024 ** 3;
  const usedBytes = num(base?.usedBytes ?? base?.bytes ?? g.storageBytes ?? 0);
  const limitBytes = num(base?.limitBytes ?? base?.quotaBytes ?? (num(g.storageGb) || 25) * GB);
  const studentsUsed = num(base?.students ?? g.memberCount ?? 0);
  const studentsLimit = num(base?.studentsLimit ?? base?.planStudents ?? g.studentLimit ?? 50);
  const pct = (a, b) => (b > 0 ? Math.min(100, Math.round((a / b) * 1000) / 10) : 0);
  return {
    ok: true, state: str(g.status || 'active'), planId: str(g.planId || ''), trial: g.trial === true || str(g.planId) === 'trial', legacy: false,
    storage: { used: usedBytes, limit: limitBytes, remaining: Math.max(0, limitBytes - usedBytes), full: usedBytes >= limitBytes, percent: pct(usedBytes, limitBytes), usedGb: Math.round((usedBytes / GB) * 100) / 100, limitGb: Math.round((limitBytes / GB) * 100) / 100, remainingGb: Math.round((Math.max(0, limitBytes - usedBytes) / GB) * 100) / 100 },
    students: { used: studentsUsed, limit: studentsLimit, remaining: Math.max(0, studentsLimit - studentsUsed), full: studentsUsed >= studentsLimit, percent: pct(studentsUsed, studentsLimit) },
  };
});

/* ======================= ل) عروض الاستفهام (قراءة محمية) ======================= */

/**
 * عروض استفهام واحد — لصاحب الاستفهام أو المفهم صاحب العرض أو الأدمن فقط.
 * بديل القراءة المباشرة من القواعد (SHR-40): القواعد بقت تسمح لصاحب العرض بس.
 */
exports.listRequestOffers = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const requestId = str(pick(d, ['requestId', 'istifhamId', 'id'])).trim();
  if (!requestId) throw new HttpsError('invalid-argument', 'معرّف الاستفهام مطلوب');
  const rRef = db.collection('istifhams').doc(requestId);
  const r = (await rRef.get()).data();
  if (!r) throw new HttpsError('not-found', 'الاستفهام غير موجود');
  const isOwner = str(r.mustafhemId) === uid;
  const admin = await isAdminUid(uid);
  const snap = await rRef.collection('offers').limit(200).get();
  const all = snap.docs.map((x) => ({ id: x.id, ...(x.data() || {}) }));
  const mine = all.filter((o) => str(o.mufhemId) === uid);
  if (!isOwner && !admin && !mine.length) throw new HttpsError('permission-denied', 'العروض دي مش متاحة لك');
  const visible = isOwner || admin ? all : mine;
  const offers = visible.map((o) => ({
    id: o.id, offerId: o.id, mufhemId: str(o.mufhemId), mufhemName: str(o.mufhemName || ''),
    amount: num(o.amount), status: str(o.status || 'pending'), readyAt: str(o.readyAt || ''),
    details: str(o.details || ''), sessionType: str(o.sessionType || ''), sessionDuration: num(o.sessionDuration),
    createdAt: iso(o.createdAt || o.createdAtMs), createdAtMs: num(o.createdAtMs),
  })).sort((a, b) => b.createdAtMs - a.createdAtMs);
  return { ok: true, requestId, offers, items: offers, count: offers.length, isOwner, canSeeAll: isOwner || admin };
});

/* ======================= م) اشتراك المجموعة بإيصال يدوي ======================= */

/**
 * طلب اشتراك/تجديد مجموعة بمسار الإيصال اليدوي (من غير أي بوابة دفع).
 * بيسجّل طلب معلّق + بيرجّع حسابات التحويل، والتفعيل بيحصل بعد مراجعة الإيصال.
 * data: { groupId, planId, paymentMethod?, phone?, source? }
 */
exports.createGroupSubscriptionOrder = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const groupId = str(pick(d, ['groupId', 'group_id', 'id'])).trim();
  let planId = str(pick(d, ['planId', 'plan_id', 'tier']) || '').trim();
  if (!groupId) throw new HttpsError('invalid-argument', 'معرّف المجموعة مطلوب');
  const gRef = db.collection('groups').doc(groupId);
  const g = (await gRef.get()).data();
  if (!g) throw new HttpsError('not-found', 'المجموعة غير موجودة');
  if (str(g.ownerUid) !== uid && !(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'اشتراك المجموعة لصاحبها فقط');

  // لو مفيش شريحة محددة: شريحة الاشتراك الحالية للمجموعة، وإلا أول شريحة في التسعير
  if (!planId) {
    planId = str(g?.subscription?.planId || '');
    if (!planId || planId === 'trial') {
      try {
        const pricing = await require('./group-plans')._plans.getPricing();
        const tiers = Array.isArray(pricing?.tiers) ? pricing.tiers : [];
        planId = str((tiers.find((t) => str(t.id) !== 'trial') || tiers[0] || {}).id || '');
      } catch (e) { console.error('group pricing read failed', e?.message || e); }
    }
  }
  // السعر من نفس دالة العرض المعتمدة (مفيش أي حساب جديد هنا)
  const quote = await callExisting('quoteGroupSubscription', { ...request, data: { ...d, groupId, planId } });
  const amount = num(quote?.price);
  if (!(amount > 0)) throw new HttpsError('failed-precondition', 'تعذر حساب سعر الاشتراك');

  // حسابات التحويل من إعدادات الدفع (قراءة فقط)
  let accounts = [];
  let paymentMethodName = '';
  try {
    const cfg = await require('../payments/settings').loadPaymentSettings();
    const methods = (cfg.methods || []).filter((m) => m && m.active !== false);
    const wanted = str(pick(d, ['paymentMethod', 'method']));
    const m = methods.find((x) => str(x.key) === wanted) || methods[0] || null;
    if (m) {
      paymentMethodName = str(m.name || m.label || m.key || '');
      accounts = (Array.isArray(m.accounts) ? m.accounts : []).map((a) => ({ label: str(a?.label || ''), number: str(a?.number || '') })).filter((a) => a.number);
      if (!accounts.length && m.accountNumber) accounts = [{ label: str(m.name || ''), number: str(m.accountNumber) }];
    }
  } catch (e) { console.error('payment settings read failed', e?.message || e); }
  // لو إعدادات الدفع فاضية، نقرا الحسابات من كوليكشن paymentMethods (مصدر اللوحة)
  if (!accounts.length) {
    try {
      const snap = await db.collection('paymentMethods').limit(20).get();
      const rows = snap.docs.map((x) => x.data() || {}).filter((m) => m.active !== false);
      const wanted = str(pick(d, ['paymentMethod', 'method']));
      const chosen = rows.find((m) => str(m.key) === wanted) || rows[0] || null;
      if (chosen) {
        paymentMethodName = paymentMethodName || str(chosen.name || chosen.label || chosen.key || '');
        accounts = (Array.isArray(chosen.accounts) ? chosen.accounts : []).map((a) => ({ label: str(a?.label || ''), number: str(a?.number || '') })).filter((a) => a.number);
        if (!accounts.length && chosen.accountNumber) accounts = [{ label: str(chosen.name || ''), number: str(chosen.accountNumber) }];
      }
    } catch (e) { console.error('paymentMethods read failed', e?.message || e); }
  }

  const orderRef = db.collection('groupSubscriptionOrders').doc();
  const orderNumber = `GS-${Date.now().toString(36).toUpperCase()}`;
  await orderRef.set({
    orderId: orderRef.id, orderNumber, uid, groupId, groupName: str(g.name || ''),
    planId: str(quote?.planId || planId), basePrice: num(quote?.basePrice), discountPct: num(quote?.discountPct),
    amount, currency: 'EGP', students: num(quote?.students), gb: num(quote?.gb),
    paymentMethod: str(pick(d, ['paymentMethod', 'method'])), paymentMethodName,
    phone: str(pick(d, ['phone'])), source: str(pick(d, ['source']) || 'app'),
    status: 'pending_receipt', needsReceipt: true, receiptUrl: '', receiptNote: '',
    createdAtMs: nowMs(), createdAt: FV.serverTimestamp(),
  }, { merge: true });
  await gRef.set({ pendingSubscriptionOrderId: orderRef.id, pendingSubscriptionAtMs: nowMs() }, { merge: true }).catch(() => {});

  return {
    ok: true, orderId: orderRef.id, orderNumber, paymentId: '', amount,
    pending: true, status: 'pending_receipt', needsReceipt: true,
    paymentMethodName, accounts, planId: str(quote?.planId || planId),
  };
});

/* ======================= ن) شاشات الأدمن ======================= */

async function requireAdmin(request) {
  const uid = reqUid(request);
  const me = await meOf(uid);
  const isOwner = me.isOwner === true || str(me.role) === 'owner';
  if (!(await isAdminUid(uid)) && !isOwner) throw new HttpsError('permission-denied', 'للأدمن فقط');
  return { uid, me };
}

/** قرار مراجعة موحّد: بيوجّه للدالة المعتمدة حسب النوع. data: { type, id, decision, reason? } */
exports.reviewDecision = onCall(async (request) => {
  const { uid, me } = await requireAdmin(request);
  const d = request.data || {};
  const type = str(pick(d, ['type', 'kind', 'target']) || 'course').toLowerCase();
  const id = str(pick(d, ['id', 'courseId', 'workId', 'requestId', 'portfolioId']) || '').trim();
  const decision = str(pick(d, ['decision', 'action']) || '').toLowerCase();
  if (!id) throw new HttpsError('invalid-argument', 'معرّف العنصر مطلوب');
  if (!['approve', 'approved', 'reject', 'rejected'].includes(decision)) throw new HttpsError('invalid-argument', 'القرار لازم يكون approve أو reject');
  const approve = decision.startsWith('approve');
  const reason = str(pick(d, ['reason', 'note'])).slice(0, 500);
  const log = async (action, extra = {}) => db.collection('adminLogs').add({
    action, adminId: uid, adminName: str(me.name || me.fullName || ''), adminEmail: str(me.email || ''),
    targetId: id, decision: approve ? 'approve' : 'reject', reason, atMs: nowMs(), createdAt: FV.serverTimestamp(), ...extra,
  }).catch(() => {});
  if (type.startsWith('course')) {
    const out = await callExisting('reviewCourse', { ...request, data: { ...d, courseId: id, decision: approve ? 'approve' : 'reject', reason } });
    await log('review_course');
    return { ok: true, type: 'course', id, decision: approve ? 'approve' : 'reject', result: out };
  }
  if (type.startsWith('portfolio') || type.startsWith('work')) {
    const out = await callExisting('adminReviewPortfolio', { ...request, data: { ...d, workId: id, portfolioId: id, decision: approve ? 'approve' : 'reject', reason } });
    await log('review_portfolio');
    return { ok: true, type: 'portfolio', id, decision: approve ? 'approve' : 'reject', result: out };
  }
  if (type.startsWith('identity')) {
    const out = await callExisting('adminDecideIdentity', { ...request, data: { ...d, uid: id, decision: approve ? 'approve' : 'reject', reason } });
    await log('identity_decide');
    return { ok: true, type: 'identity', id, decision: approve ? 'approve' : 'reject', result: out };
  }
  throw new HttpsError('invalid-argument', 'نوع غير مدعوم للمراجعة');
});

/** محتوى مستني المراجعة: كورسات + أعمال + هويات + مدفوعات. */
exports.adminPendingContent = onCall(async (request) => {
  await requireAdmin(request);
  const limit = Math.min(Math.max(Number(request.data?.limit) || 50, 1), 200);
  const grab = async (col, fn) => { try { const s = await db.collection(col).limit(300).get(); return s.docs.filter((x) => fn(x.data() || {})).slice(0, limit).map((x) => ({ id: x.id, ...(x.data() || {}) })); } catch (_) { return []; } };
  const [courses, works, identities, payments] = await Promise.all([
    grab('courses', (c) => str(c.status) === 'pending'),
    grab('portfolio', (w) => ['pending', 'pending_approval'].includes(str(w.status))),
    grab('users', (u) => str(u.verificationStatus) === 'pending'),
    grab('payments', (p) => str(p.status) === 'pending_verification'),
  ]);
  return { ok: true, courses, works, identities, payments, counts: { courses: courses.length, works: works.length, identities: identities.length, payments: payments.length, total: courses.length + works.length + identities.length + payments.length } };
});

/** إشعار جماعي — نفس دالة الحملات المعتمدة. */
exports.adminBroadcastNotification = onCall(async (request) => {
  await requireAdmin(request);
  return callExisting('sendNotificationCampaign', request);
});

/** سجل قرارات/إجراءات الأدمن. */
exports.adminApprovalLog = onCall(async (request) => {
  await requireAdmin(request);
  const limit = Math.min(Math.max(Number(request.data?.limit) || 100, 1), 300);
  // مفيش orderBy على atMs: مستندات كتير مش فيها الحقل، وorderBy بيستبعدها كلها
  const snap = await db.collection('adminLogs').limit(500).get();
  const logs = snap.docs.map((x) => ({ id: x.id, ...(x.data() || {}) }))
    .sort((a, b) => num(b.atMs || b.tsMs || b.createdAtMs) - num(a.atMs || a.tsMs || a.createdAtMs))
    .slice(0, limit);
  return { ok: true, logs, items: logs, count: logs.length };
});

/** سجل الاشتباه/المخالفات — من adminLogs بأنواع الحظر والأمان (مفيش كوليكشن منفصل). */
exports.adminListFraudLog = onCall(async (request) => {
  await requireAdmin(request);
  const limit = Math.min(Math.max(Number(request.data?.limit) || 100, 1), 300);
  const snap = await db.collection('adminLogs').limit(500).get().catch(() => null);
  const keys = ['fraud', 'ban', 'block', 'device', 'abuse', 'suspicious', 'restrict'];
  const rows = (snap ? snap.docs.map((x) => ({ id: x.id, ...(x.data() || {}) })) : [])
    .filter((l) => keys.some((k) => str(l.action).toLowerCase().includes(k)))
    .sort((a, b) => num(b.atMs) - num(a.atMs)).slice(0, limit);
  return { ok: true, logs: rows, items: rows, count: rows.length };
});

/** سجلات الجلسات (تليمتري). */
exports.adminSessionLogs = onCall(async (request) => {
  await requireAdmin(request);
  const d = request.data || {};
  const limit = Math.min(Math.max(Number(d.limit) || 100, 1), 300);
  const uidFilter = str(pick(d, ['uid', 'userId'])).trim();
  let q = db.collection('sessionLogs');
  if (uidFilter) q = q.where('uid', '==', uidFilter);
  const snap = await q.limit(limit).get();
  const logs = snap.docs.map((x) => ({ id: x.id, ...(x.data() || {}) })).sort((a, b) => num(b.startedAtMs) - num(a.startedAtMs));
  return { ok: true, logs, items: logs, count: logs.length };
});

exports.desktopAdminComplaints = onCall(async (request) => {
  await requireAdmin(request);
  return callExisting('adminListComplaints', request);
});

/** تسجيلات الجلسات للأدمن. */
exports.desktopAdminRecordings = onCall(async (request) => {
  await requireAdmin(request);
  const limit = Math.min(Math.max(Number(request.data?.limit) || 100, 1), 300);
  const out = [];
  for (const col of ['sessionRecordings', 'lectureRecordings']) {
    try {
      const s = await db.collection(col).limit(limit).get();
      s.docs.forEach((x) => out.push({ id: x.id, collection: col, ...(x.data() || {}) }));
    } catch (e) { console.error('recordings read failed', col, e?.message || e); }
  }
  out.sort((a, b) => num(b.createdAtMs || b.startedAtMs) - num(a.createdAtMs || a.startedAtMs));
  const items = out.slice(0, limit);
  return { ok: true, recordings: items, items, count: items.length };
});
