/**
 * عقود دوال تطبيق ويندوز/سطح المكتب — الأسماء اللي التطبيق بيناديها واللي مش موجودة على الجسر.
 *
 * القاعدة: كل دالة هنا alias/تجميع لدالة موجودة بالفعل بنفس المنطق والصلاحيات،
 * أو قراءة/كتابة بسيطة على نفس المستندات بنفس شروط الوصول.
 * مفيش أي عقد قديم اتغيّر ومفيش منطق مالي جديد.
 */
const { onCall, HttpsError } = require('./shim').https;
const admin = require('firebase-admin');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;

const reqUid = (request) => {
  const uid = request?.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  return uid;
};
const pick = (d, keys) => {
  for (const k of keys) { if (d && d[k] !== undefined && d[k] !== null && d[k] !== '') return d[k]; }
  return undefined;
};

/** ينادي دالة موجودة بنفس الطلب (نفس المصادقة والأخطاء) — require متأخر لمنع الدوران. */
const callExisting = async (name, request, extraData) => {
  const fns = require('./index');
  const entry = fns[name];
  if (!entry || !entry.__callable) throw new HttpsError('not-found', `الدالة ${name} غير متاحة`);
  const req = extraData ? { ...request, data: { ...(request?.data || {}), ...extraData } } : request;
  return entry.handler(req);
};

async function meOf(uid) {
  return (await db.collection('users').doc(String(uid)).get()).data() || {};
}
async function isAdminUid(uid) {
  const me = await meOf(uid);
  return me.isAdmin === true || me.role === 'admin';
}

/* ============================ ١) الـfeed / الأقسام ============================ */

/**
 * desktopCourse/Group/Istifham/Mufhem/Work/Works — كلهم بيقروا من desktopFeed.
 * data: { id?, courseId?, groupId?, requestId?, workId?, categoryGroupId?, categoryOptionId?, limit? }
 */
const feedAlias = (section, extraKeys = []) => onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const out = await callExisting('desktopFeed', { ...request, data: { ...d, section } });
  const id = String(pick(d, ['id', 'docId', ...extraKeys]) || '');
  const items = Array.isArray(out?.items) ? out.items : [];
  if (!id) return { ...out, ok: true, uid, section };
  const item = items.find((x) => String(x?.id || x?.courseId || x?.groupId || x?.requestId || '') === id);
  if (!item) throw new HttpsError('not-found', 'العنصر غير موجود أو مش متاح لك');
  return { ...out, ok: true, uid, section, item };
});

exports.desktopCourse = feedAlias('courses', ['courseId']);
exports.desktopGroup = feedAlias('groups', ['groupId']);
exports.desktopIstifham = feedAlias('openRequests', ['requestId', 'istifhamId']);
exports.desktopMufhem = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const id = String(pick(d, ['id', 'uid', 'mufhemId', 'publicId']) || '');
  if (!id) throw new HttpsError('invalid-argument', 'معرّف المفهم مطلوب');
  const out = await callExisting('getPublicProfiles', { ...request, data: { ids: [id] } });
  const items = Array.isArray(out?.profiles) ? out.profiles : (Array.isArray(out) ? out : (Array.isArray(out?.items) ? out.items : []));
  const item = items.find((x) => String(x?.id || x?.uid || '') === id) || items[0] || null;
  if (!item) throw new HttpsError('not-found', 'المفهم غير موجود');
  return { ...out, ok: true, uid, mufhem: item };
});
exports.desktopWork = feedAlias('portfolio', ['workId', 'portfolioId']);
exports.desktopWorks = feedAlias('my-works', ['workId', 'portfolioId']);

/** الدور الحالي للحساب — من نفس بيانات desktopBootstrap. */
exports.desktopRole = onCall(async (request) => {
  const uid = reqUid(request);
  const boot = await callExisting('desktopBootstrap', request);
  const me = await meOf(uid);
  return {
    ...boot,
    ok: true,
    role: String(me.role || ''),
    mode: String(me.mode || ''),
    isAdmin: me.isAdmin === true || me.role === 'admin',
    isMufhem: me.role === 'mufhem' || me.mode === 'mofahhem',
  };
});

/* ============================ ٢) التشغيل (الفيديو) ============================ */

/** getDesktopPlayback = getLessonPlayback (نفس عقد التشغيل). */
exports.getDesktopPlayback = onCall(async (request) => {
  reqUid(request);
  return callExisting('getLessonPlayback', request);
});

/** تجديد رابط التشغيل — نفس النداء، والـsessionId يفضل زي ما هو لو اتبعت. */
exports.renewDesktopPlayback = onCall(async (request) => {
  reqUid(request);
  return callExisting('getLessonPlayback', request);
});

/** إنهاء التشغيل: مفيش جلسة مخزّنة على السيرفر — بنأكد الإنهاء ونرجّع ok. */
exports.endDesktopPlayback = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  return {
    ok: true, ended: true, uid,
    courseId: String(pick(d, ['courseId', 'course_id']) || ''),
    lessonId: String(pick(d, ['lessonId', 'lesson_id']) || ''),
    endedAtMs: Date.now(),
  };
});

/* ============================ ٣) المسودات والمراجعة ============================ */

/** saveDraft: type = course (افتراضي) أو istifham. */
exports.saveDraft = onCall(async (request) => {
  reqUid(request);
  const d = request.data || {};
  const type = String(pick(d, ['type', 'kind', 'draftType']) || 'course').toLowerCase();
  if (type.startsWith('istifham') || type === 'request') return callExisting('saveIstifhamDraft', request);
  return callExisting('saveCourseDraft', request);
});

exports.submitForReview = onCall(async (request) => {
  reqUid(request);
  const d = request.data || {};
  const type = String(pick(d, ['type', 'kind']) || '').toLowerCase();
  if (type === 'istifham' || type === 'request' || (!d.courseId && d.requestId)) {
    return callExisting('submitIstifhamDraft', { ...request, data: { ...d, requestId: pick(d, ['requestId', 'id']) } });
  }
  return callExisting('submitCourseForReview', { ...request, data: { ...d, courseId: pick(d, ['courseId', 'course_id', 'id']) } });
});

/* ============================ ٤) المجموعات ============================ */

exports.getGroupPlanUsage = onCall(async (request) => {
  reqUid(request);
  const d = request.data || {};
  return callExisting('getGroupUsage', { ...request, data: { ...d, groupId: pick(d, ['groupId', 'group_id', 'id']) } });
});

/** اختبارات المجموعة — قراءة للمالك/المحرر/العضو المسموح له. */
exports.getGroupQuizzes = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const groupId = String(pick(d, ['groupId', 'group_id', 'id']) || '').trim();
  if (!groupId) throw new HttpsError('invalid-argument', 'معرّف المجموعة مطلوب');
  const gRef = db.collection('groups').doc(groupId);
  const g = (await gRef.get()).data() || {};
  const allowed = g.ownerUid === uid || (await isAdminUid(uid)) || (await gRef.collection('members').doc(uid).get()).exists;
  if (!allowed) throw new HttpsError('permission-denied', 'لست عضوًا في هذه المجموعة');
  const snap = await gRef.collection('quizzes').limit(200).get();
  const quizzes = snap.docs.map((x) => ({ id: x.id, ...x.data() }));
  return { ok: true, groupId, quizzes, items: quizzes, count: quizzes.length };
});

/** دعوات المجموعات الموجهة للحساب الحالي. */
exports.listMyGroupInvites = onCall(async (request) => {
  const uid = reqUid(request);
  const snap = await db.collection('groupInvites').where('toUid', '==', uid).limit(200).get();
  const invites = snap.docs.map((x) => ({ id: x.id, ...x.data() }));
  return { ok: true, invites, items: invites, count: invites.length };
});

/** تعديل بيانات المجموعة — لصاحبها أو الأدمن فقط، وحقول محدودة. */
exports.updateGroupInfo = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const groupId = String(pick(d, ['groupId', 'group_id', 'id']) || '').trim();
  if (!groupId) throw new HttpsError('invalid-argument', 'معرّف المجموعة مطلوب');
  const ref = db.collection('groups').doc(groupId);
  const g = (await ref.get()).data() || {};
  if (g.ownerUid !== uid && !(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'تعديل المجموعة لصاحبها فقط');
  const patch = { updatedAtMs: Date.now(), updatedAt: FV.serverTimestamp() };
  const name = pick(d, ['name', 'title']);
  if (name !== undefined) {
    const n = String(name).trim();
    if (n.length < 3 || n.length > 80) throw new HttpsError('invalid-argument', 'اسم المجموعة من 3 إلى 80 حرفًا');
    patch.name = n;
  }
  const description = pick(d, ['description', 'desc']);
  if (description !== undefined) patch.description = String(description).trim().slice(0, 500);
  if (Object.keys(patch).length === 2) throw new HttpsError('invalid-argument', 'مفيش حقول للتعديل');
  await ref.set(patch, { merge: true });
  return { ok: true, groupId, updated: Object.keys(patch).filter((k) => k !== 'updatedAtMs' && k !== 'updatedAt') };
});

/* ============================ ٥) عام ============================ */

exports.getLegal = onCall(async (request) => {
  const out = await callExisting('getLegalPublic', request);
  return { ...out, ok: true, ...(out?.legal ? out.legal : {}) };
});

exports.markNotificationsRead = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const ids = Array.isArray(pick(d, ['ids', 'notificationIds'])) ? pick(d, ['ids', 'notificationIds']) : [];
  const nowMs = Date.now();
  if (ids.length) {
    for (const id of ids.slice(0, 200)) {
      const key = String(id || '').trim();
      if (!key) continue;
      await db.collection('users').doc(uid).collection('notifications').doc(key).set({ read: true, readAtMs: nowMs }, { merge: true }).catch(() => {});
      await db.collection('notifications').doc(`${uid}_${key}`).set({ read: true, readAtMs: nowMs }, { merge: true }).catch(() => {});
    }
    return { ok: true, marked: ids.length };
  }
  const snap = await db.collection('users').doc(uid).collection('notifications').where('read', '==', false).limit(300).get();
  const batch = db.batch();
  snap.docs.forEach((x) => batch.set(x.ref, { read: true, readAtMs: nowMs }, { merge: true }));
  await batch.commit();
  return { ok: true, marked: snap.size, all: true };
});

exports.reportWorkWatchTime = onCall(async (request) => {
  reqUid(request);
  return callExisting('reportWatchTime', request);
});

/* ============================ ٦) الهوية والوسائط ============================ */

exports.sendPhoneOtp = onCall(async (request) => {
  reqUid(request);
  const d = request.data || {};
  return callExisting('sendWhatsappOtp', { ...request, data: { ...d, phone: pick(d, ['phone', 'phoneNumber', 'number']) } });
});

exports.verifyPhoneOtp = onCall(async (request) => {
  reqUid(request);
  const d = request.data || {};
  return callExisting('verifyWhatsappOtp', { ...request, data: { ...d, phone: pick(d, ['phone', 'phoneNumber', 'number']), code: pick(d, ['code', 'otp']) } });
});

exports.createIdentityUploadUrl = onCall(async (request) => {
  reqUid(request);
  const d = request.data || {};
  return callExisting('createR2UploadUrl', { ...request, data: { ...d, folder: String(pick(d, ['folder', 'purpose']) || 'identity') } });
});

/** حذف وسائط عمل من المعرض — لصاحب العمل أو الأدمن. */
exports.deletePortfolioMedia = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const workId = String(pick(d, ['id', 'workId', 'portfolioId']) || '').trim();
  if (!workId) throw new HttpsError('invalid-argument', 'معرّف العمل مطلوب');
  const ref = db.collection('portfolio').doc(workId);
  const w = (await ref.get()).data() || {};
  const owner = String(w.mufhemId || w.uid || w.ownerUid || '');
  if (owner !== uid && !(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'حذف الوسائط لصاحب العمل فقط');
  const urls = Array.isArray(pick(d, ['urls', 'mediaUrls'])) ? pick(d, ['urls', 'mediaUrls']) : [];
  const one = String(pick(d, ['url', 'mediaUrl']) || '');
  const drop = new Set([...urls, one].map(String).filter(Boolean));
  const media = Array.isArray(w.media) ? w.media.filter((m) => !drop.has(String(m?.url || m))) : [];
  await ref.set({ media, updatedAtMs: Date.now(), updatedAt: FV.serverTimestamp() }, { merge: true });
  return { ok: true, workId, deleted: drop.size, removed: drop.size, mediaCount: media.length };
});
