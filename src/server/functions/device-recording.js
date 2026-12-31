/**
 * تسجيل الجلسات من جهاز صاحبها (تطبيق أندرويد) ورفعها إلى Cloudflare R2:
 *  - createRecordingUploadUrl: رابط رفع مؤقت بمفتاح ثابت (إعادة الرفع تستبدل الملف فلا تتكرر التسجيلات).
 *  - completeClientRecording:  يتحقق أن الملف وصل R2 فعلًا (HEAD) ثم يضع الحالة «جاهز».
 *  - failClientRecording:      يسجّل سبب الفشل ليظهر في لوحة الإدارة.
 */
const { onCall, HttpsError } = require('./shim').https;
const { optionalId } = require('./validate-id');
const admin = require('firebase-admin');
const { presignedUrl } = require('./r2');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;
const DAY = 24 * 60 * 60 * 1000;
const MAX_BYTES = 2 * 1024 * 1024 * 1024; // 2GB
const MIN_READY_BYTES = 30 * 1024; // أقل من ده = ملف فاضي (بدون صوت/فيديو) ولا يُعتبر «جاهز»

const reqUid = (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  return uid;
};
const isAdminUid = async (uid) => {
  const p = (await db.collection('users').doc(uid).get()).data() || {};
  return p.isAdmin === true || p.role === 'admin';
};

/** قاعدة بيانات تسجيل جلسة الاستفهام (موافقات الطرفين + مدد الاحتفاظ). */
function buildIstifhamRecordingBase(r, requestId, now = Date.now()) {
  const ret = r.retention || {};
  const agreed = ret.mustafhem && ret.mufhem && ret.mustafhem === ret.mufhem ? Number(ret.mustafhem) : 0;
  return {
    requestId, sessionId: requestId, mustafhemId: r.mustafhemId, mufhemId: r.mufhemId, participants: [r.mustafhemId, r.mufhemId].filter(Boolean),
    title: String(r.title || ''),
    startedAtMs: Number(r.recordingStartedAtMs || 0), endedAtMs: now, complaint: false,
    adminExpiresAt: now + 2 * DAY, // للإدارة فقط: يومان ثم حذف تلقائي (14 يومًا كحد أقصى لو فيه شكوى)
    studentSaveDays: agreed, studentExpiresAt: agreed ? now + agreed * DAY : 0,
    consent: { mustafhem: { days: ret.mustafhem || 0, at: r.retentionAt?.mustafhem || 0 }, mufhem: { days: ret.mufhem || 0, at: r.retentionAt?.mufhem || 0 } },
  };
}

/** يحدد نوع التسجيل ويتحقق من الصلاحية ويرجع { kind, key, ... }. uid = null ⇒ البوت (سر المنصة تحقق منه الـ route). */
async function resolveTarget(uid, data) {
  const bot = uid === null;
  const kind = data?.kind === 'istifham' ? 'istifham' : 'group';
  if (kind === 'istifham') {
    const requestId = optionalId(data?.requestId, 'requestId');
    if (!requestId) throw new HttpsError('invalid-argument', 'الجلسة غير محددة');
    const ref = db.collection('istifhams').doc(requestId);
    const r = (await ref.get()).data();
    if (!r) throw new HttpsError('not-found', 'المحاضرة غير موجودة');
    if (!bot && uid !== r.mufhemId && uid !== r.mustafhemId && !(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'لست من أطراف هذه المحاضرة');
    // SHR-03: مفتاح عشوائي لكل ملف — مفيش تخمين لمسار التسجيل
    return { kind, requestId, ref, r, key: await require('./session-recordings')._sessionRecordingKey(requestId) };
  }
  // مجموعة: من يملك صلاحية إدارة الجلسات
  const gid = optionalId(data?.groupId, 'groupId');
  const sid = optionalId(data?.sessionId, 'sessionId');
  if (!gid || !sid) throw new HttpsError('invalid-argument', 'الجلسة غير محددة');
  const ref = db.collection('groups').doc(gid);
  const g = (await ref.get()).data();
  if (!g) throw new HttpsError('not-found', 'المجموعة غير موجودة');
  if (!bot) {
    let allowed = g.ownerUid === uid;
    if (!allowed) {
      const m = (await ref.collection('members').doc(uid).get()).data();
      allowed = !!(m && m.role === 'editor' && m.permissions && m.permissions.manageSessions === true);
    }
    if (!allowed && !(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'غير مسموح برفع تسجيل هذه الجلسة');
  }
  return { kind, gid, sid, ref, g, key: `groups/${gid}/recordings/${sid}.mp4` };
}

exports.createRecordingUploadUrl = onCall(async (request) => {
  const uid = reqUid(request);
  const t = await resolveTarget(uid, request.data);
  return uploadUrlCore(t, request.data);
});

async function uploadUrlCore(t, data) {
  const request = { data };
  const size = Math.max(0, Math.floor(Number(request.data?.size || 0)));
  if (size > MAX_BYTES) throw new HttpsError('invalid-argument', 'حجم التسجيل أكبر من الحد المسموح (2 جيجابايت)');
  const signed = presignedUrl({ method: 'PUT', key: t.key, expiresSeconds: 6 * 3600, contentType: 'video/mp4' });
  const now = Date.now();
  if (t.kind === 'istifham') {
    const out = db.collection('sessionRecordings').doc(t.requestId);
    const cur = (await out.get()).data();
    if (!cur || cur.status !== 'ready') {
      await out.set({ ...buildIstifhamRecordingBase(t.r, t.requestId, now), r2Key: t.key, status: 'uploading', error: '', uploadStartedAtMs: now, createdAt: cur?.createdAt || FV.serverTimestamp() }, { merge: true });
    }
  } else {
    const rRef = t.ref.collection('recordings').doc(t.sid);
    const lRef = db.collection('lectureRecordings').doc(t.sid);
    const [r1, l1] = await Promise.all([rRef.get(), lRef.get()]);
    if (!(r1.data()?.status === 'ready')) await rRef.set({ sessionId: t.sid, title: r1.data()?.title || `جلسة ${t.sid}`, status: 'uploading', error: '', r2Key: t.key, uploadStartedAtMs: now, ...(r1.exists ? {} : { size: 0, createdAt: FV.serverTimestamp(), order: now }) }, { merge: true });
    if (!(l1.data()?.status === 'ready')) await lRef.set({ kind: 'group', groupId: t.gid, groupName: t.g.name || '', ownerUid: t.g.ownerUid || '', ownerName: t.g.ownerName || '', sessionId: t.sid, title: l1.data()?.title || r1.data()?.title || `جلسة ${t.sid}`, status: 'uploading', error: '', r2Key: t.key, uploadStartedAtMs: now, ...(l1.exists ? {} : { size: 0, durationSec: 0, createdAt: FV.serverTimestamp(), order: now }) }, { merge: true });
  }
  return { url: signed.url, key: t.key };
}

/** يتأكد أن الملف موجود في R2 فعلًا وحجمه معقول. */
async function r2Head(key) {
  try {
    const signed = presignedUrl({ method: 'HEAD', key, expiresSeconds: 120 });
    const res = await fetch(signed.url, { method: 'HEAD' });
    return { ok: res.ok, size: Number(res.headers.get('content-length') || 0) };
  } catch (_) { return { ok: false, size: 0 }; }
}

exports.completeClientRecording = onCall(async (request) => {
  const uid = reqUid(request);
  const t = await resolveTarget(uid, request.data);
  return completeCore(t, request.data, 'device');
});

async function completeCore(t, data, source, keyOverride) {
  const request = { data };
  const key = keyOverride || t.key;
  const durationSec = Math.max(0, Math.floor(Number(request.data?.durationSec || 0)));
  // لا نعتبر التسجيل جاهزًا إلا بعد التأكد أن الملف وصل التخزين بالفعل
  let head = await r2Head(key);
  for (let i = 0; i < 3 && (!head.ok || head.size < MIN_READY_BYTES); i++) { await new Promise((r) => setTimeout(r, 1500)); head = await r2Head(key); }
  if (!head.ok || head.size < MIN_READY_BYTES) throw new HttpsError('failed-precondition', 'الملف لم يصل إلى التخزين بعد، أعد المحاولة');
  const now = Date.now();
  if (t.kind === 'istifham') {
    // نقفل الموافقات الآن لتُحسب مدة حفظ نسخة المستفهم من وقت الحفظ
    await t.ref.update({ recordingStopped: true, recordingOpen: false, recordingEndedAtMs: now });
    const r = (await t.ref.get()).data() || t.r;
    await db.collection('sessionRecordings').doc(t.requestId).set({
      ...buildIstifhamRecordingBase(r, t.requestId, now), r2Key: key, status: 'ready', error: '', source, size: head.size, durationSec, savedAtMs: now,
    }, { merge: true });
  } else {
    const rRef = t.ref.collection('recordings').doc(t.sid);
    const lRef = db.collection('lectureRecordings').doc(t.sid);
    const prev = (await rRef.get()).data() || {};
    const prevSize = prev.status === 'ready' ? Number(prev.size || 0) : 0;
    await rRef.set({ r2Key: key, status: 'ready', error: '', source, size: head.size, durationSec, savedAtMs: now }, { merge: true });
    await lRef.set({ r2Key: key, status: 'ready', error: '', source, size: head.size, durationSec, readyAt: FV.serverTimestamp() }, { merge: true });
    // عدّاد التخزين: نضيف الفرق فقط (إعادة الرفع لا تضاعف الحجم)
    if (head.size !== prevSize) await t.ref.update({ storageBytes: FV.increment(head.size - prevSize) });
  }
  return { ok: true, size: head.size };
}

exports.failClientRecording = onCall(async (request) => {
  const uid = reqUid(request);
  const t = await resolveTarget(uid, request.data);
  return failCore(t, request.data);
});

async function failCore(t, data) {
  const request = { data };
  const error = String(request.data?.error || 'فشل التسجيل').slice(0, 300);
  const now = Date.now();
  if (t.kind === 'istifham') {
    const out = db.collection('sessionRecordings').doc(t.requestId);
    const cur = (await out.get()).data();
    if (cur?.status === 'ready') return { ok: true, ignored: true };
    await out.set({ ...buildIstifhamRecordingBase(t.r, t.requestId, now), r2Key: '', status: 'failed', error, createdAt: cur?.createdAt || FV.serverTimestamp() }, { merge: true });
  } else {
    const rRef = t.ref.collection('recordings').doc(t.sid);
    const lRef = db.collection('lectureRecordings').doc(t.sid);
    const [r1, l1] = await Promise.all([rRef.get(), lRef.get()]);
    if (r1.data()?.status !== 'ready') await rRef.set({ sessionId: t.sid, title: r1.data()?.title || `جلسة ${t.sid}`, status: 'failed', error, ...(r1.exists ? {} : { size: 0, createdAt: FV.serverTimestamp(), order: now }) }, { merge: true });
    if (l1.data()?.status !== 'ready') await lRef.set({ kind: 'group', groupId: t.gid, groupName: t.g.name || '', ownerUid: t.g.ownerUid || '', ownerName: t.g.ownerName || '', sessionId: t.sid, title: l1.data()?.title || `جلسة ${t.sid}`, status: 'failed', error, ...(l1.exists ? {} : { size: 0, durationSec: 0, createdAt: FV.serverTimestamp(), order: now }) }, { merge: true });
  }
  return { ok: true };
}

/** واجهات البوت (يتحقق الـ route من سر البوت قبل الاستدعاء). */
module.exports.botUploadUrl = async (data) => uploadUrlCore(await resolveTarget(null, data), data);
module.exports.botComplete = async (data) => completeCore(await resolveTarget(null, data), data, 'bot');
module.exports.botFail = async (data) => failCore(await resolveTarget(null, data), data);

/** تسجيل Agora web: الملف كتبته Agora مباشرة في R2 باسم key. نتحقق من وجوده ثم نعلّم «جاهز»، وإلا «بانتظار الرفع» ويُعاد الفحص لاحقًا. */
module.exports.attachRecordingFile = async (data, key) => {
  const t = await resolveTarget(null, data);
  const expectedPrefix = t.kind === 'istifham' ? `sessions/${t.requestId}/` : `groups/${t.gid}/`;
  if (!key || !key.startsWith(expectedPrefix) || key.includes('..')) throw new HttpsError('invalid-argument', 'مسار الملف غير صحيح');
  let head = await r2Head(key);
  for (let i = 0; i < 4 && (!head.ok || head.size < MIN_READY_BYTES); i++) { await new Promise((r) => setTimeout(r, 4000)); head = await r2Head(key); }
  if (head.ok && head.size >= MIN_READY_BYTES) return completeCore(t, { durationSec: Number(data?.durationSec || 0) }, 'agora-web', key);
  if (head.ok && head.size > 0) { // الملف وصل لكنه فاضي تقريبًا: نعلّمه فاشل بصدق مع الحجم الفعلي
    const err = `الملف وصل من Agora لكنه فاضي تقريبًا (${head.size} بايت): الصفحة لم تلتقط صوتًا أو فيديو`;
    await failCore(t, { error: err });
    return { ok: false, empty: true, size: head.size };
  }
  // لم يظهر بعد: نحفظ المسار وننتظر (يُفحص عند فتح التسجيلات أو بالـ cron)
  if (t.kind === 'istifham') {
    await db.collection('sessionRecordings').doc(t.requestId).set({ r2Key: key, status: 'uploading', error: 'بانتظار وصول الملف إلى التخزين' }, { merge: true });
  } else {
    await t.ref.collection('recordings').doc(t.sid).set({ r2Key: key, status: 'uploading', error: '' }, { merge: true });
    await db.collection('lectureRecordings').doc(t.sid).set({ r2Key: key, status: 'uploading', error: '' }, { merge: true });
  }
  return { ok: true, pending: true };
};

/** يفحص تسجيلات المجموعات المعلّقة (uploading + r2Key) ويجعل الموجود في R2 «جاهز». */
async function refreshUploadingGroupRecordings(groupId) {
  let q = db.collection('lectureRecordings').where('status', '==', 'uploading');
  if (groupId) q = q.where('groupId', '==', groupId);
  const snap = await q.get();
  let updated = 0;
  for (const d of snap.docs) {
    const m = d.data();
    if (!m.r2Key) continue;
    const head = await r2Head(String(m.r2Key));
    if (!head.ok || head.size < MIN_READY_BYTES) continue;
    const gid = String(m.groupId || ''); const sid = String(m.sessionId || d.id);
    await d.ref.set({ status: 'ready', error: '', size: head.size, readyAt: FV.serverTimestamp() }, { merge: true });
    if (gid) {
      const gRef = db.collection('groups').doc(gid);
      const rRef = gRef.collection('recordings').doc(sid);
      const prev = (await rRef.get()).data() || {};
      await rRef.set({ status: 'ready', error: '', size: head.size, r2Key: m.r2Key, savedAtMs: Date.now() }, { merge: true });
      if (prev.status !== 'ready') await gRef.update({ storageBytes: FV.increment(head.size) }).catch(() => {});
    }
    updated++;
  }
  return updated;
}
module.exports.refreshUploadingGroupRecordings = refreshUploadingGroupRecordings;
exports.refreshGroupRecordings = onCall(async (request) => {
  reqUid(request);
  const groupId = optionalId(request.data?.groupId, 'groupId');
  if (!groupId) throw new HttpsError('invalid-argument', 'المجموعة غير محددة');
  return { ok: true, updated: await refreshUploadingGroupRecordings(groupId) };
});

module.exports.buildIstifhamRecordingBase = buildIstifhamRecordingBase;
