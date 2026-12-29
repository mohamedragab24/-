/**
 * SHR-01 · SHR-02 · SHR-03 · SHR-04 (ended_at) · SHR-11 · SHR-31 — تسجيل الجلسات.
 *
 *  SHR-01: بوت واحد على السيرفر لكل جلسة (استفهام ومجموعة). مفيش اعتماد على تسجيل جهاز.
 *          فشل تشغيل البوت ⇒ recordingFailed = true + إشعار فوري للإدارة + سبب نصي في botRecordings/{jobId}.error،
 *          ومحاولة إعادة واحدة تلقائية قبل إعلان الفشل. الجلسة «مسجلة» فقط لو التسجيل بدأ فعلًا.
 *  SHR-02: احتفاظ 35 يومًا لتسجيلات الاستفهام من ended_at (مش من createdAt)، وبعدها حذف الملف من R2
 *          والمستند، وسطر في recordingDeletionLogs فيه deletedAt وrequestId وr2Key وbytes وreason.
 *  SHR-03: التسجيل للمنصة وحدها. مفيش قراءة مباشرة (Worker بيرفض /sessions و/meetings)، والرابط الموقّع
 *          15 دقيقة للأدمن فقط، وكل فتح بيتسجل في sessionRecordingAccess.
 *  SHR-04: ended_at يُكتب في نفس عملية إقفال الجلسة، ونافذة الشكوى 24 ساعة منه.
 *  SHR-11: إشعار التسجيل نصه من settings/legal، يظهر مرة واحدة لكل جلسة، ويتسجل recordingNoticeSeenAt.
 *  SHR-31: تسجيل المجموعة ما بيتحذفش بمدة خالص — تلات حالات بس (المالك يمسح التسجيل، المالك يمسح
 *          المجموعة، أو الاشتراك خلص ولم يتجدد لحد ما الإدارة تحذف). مفيش حذف تلقائي بالوقت.
 */
const crypto = require('crypto');
const { onCall, HttpsError } = require('./shim').https;
const { db, FV, DAY, HOUR, toMs, isAdminUid, alertAdmins, legal } = require('./session-shared');
const { presignedUrl, deleteObject } = require('./r2');

const MAX_DELETE_ATTEMPTS = 3;      // SHR-02: بعد 3 محاولات فاشلة يتعلّم للمراجعة
const SIGNED_URL_SECONDS = 900;     // SHR-03: 15 دقيقة

const reqUid = (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  return uid;
};

const jobIdFor = (kind, ids) => (kind === 'istifham' ? `i_${ids.requestId}` : `g_${ids.groupId}_${ids.sessionId}`);

/** مفتاح عشوائي لكل ملف (SHR-03): sessions/<requestId>/<32 hex>.mp4 — مفيش تخمين. */
async function sessionRecordingKey(requestId) {
  const ref = db.collection('sessionRecordings').doc(requestId);
  const cur = (await ref.get()).data() || {};
  if (cur.r2Key) return String(cur.r2Key);
  const key = `sessions/${requestId}/${crypto.randomBytes(16).toString('hex')}.mp4`;
  await ref.set({ r2Key: key }, { merge: true });
  return key;
}

async function r2Head(key) {
  try {
    const signed = presignedUrl({ method: 'HEAD', key, expiresSeconds: 120 });
    const res = await fetch(signed.url, { method: 'HEAD' });
    return { ok: res.ok, size: Number(res.headers.get('content-length') || 0) };
  } catch (_) { return { ok: false, size: 0 }; }
}

/** SHR-01: يبدأ التسجيل ببوت واحد، ويحاول مرتين (محاولة + إعادة واحدة) قبل إعلان الفشل. */
async function startRecordingFor({ kind, requestId, groupId, sessionId, title }) {
  const ids = { requestId, groupId, sessionId };
  const jobId = jobIdFor(kind, ids);
  const botRef = db.collection('botRecordings').doc(jobId);
  const target = kind === 'istifham'
    ? db.collection('istifhams').doc(requestId)
    : db.collection('groups').doc(groupId).collection('sessions').doc(sessionId);
  let lastError = '';
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const state = await require('./recorder-bot').dispatchRecording({ kind, groupId, sessionId, requestId, title });
      await botRef.set({ jobId, kind, requestId: requestId || '', groupId: groupId || '', sessionId: sessionId || '', status: 'started', mode: state.mode || 'bot', attempts: attempt, atMs: Date.now(), startedAt: FV.serverTimestamp() }, { merge: true });
      await target.set({
        recordingJob: state, recordingMode: state.mode || 'bot', recordingBotJob: state.jobId || jobId,
        recordingOpen: true, recordingStartedAtMs: Date.now(), recordingStarting: false,
        recordingFailed: false, recordingError: FV.delete(),
      }, { merge: true });
      return { ok: true, attempt, jobId };
    } catch (e) {
      lastError = String(e?.message || e).slice(0, 300);
      await botRef.set({ status: 'failed', error: lastError, attempts: attempt, atMs: Date.now() }, { merge: true });
      if (attempt === 1) await new Promise((r) => setTimeout(r, 1500));
    }
  }
  await target.set({ recordingStarting: false, recordingFailed: true, recordingOpen: false, recordingError: lastError }, { merge: true });
  await alertAdmins('recording_failed', 'فشل تشغيل تسجيل الجلسة', `تعذر تشغيل بوت التسجيل بعد محاولتين (${kind === 'istifham' ? 'استفهام' : 'مجموعة'}). الجلسة مستمرة بدون تسجيل. السبب: ${lastError}`, { jobId, requestId: requestId || '', groupId: groupId || '', sessionId: sessionId || '' });
  return { ok: false, error: lastError, jobId, recordingFailed: true };
}

/** SHR-04: إقفال الجلسة وكتابة ended_at في نفس العملية. */
async function closeIstifhamSession(ref, r, requestId, whenMs = Date.now()) {
  const cfg = await legal();
  const windowHours = Number(cfg.sessionComplaintWindowHours || 24) || 24;
  const won = await db.runTransaction(async (tx) => {
    const cur = (await tx.get(ref)).data() || {};
    if (cur.recordingStopped && toMs(cur.ended_at)) return false;
    tx.set(ref, {
      recordingStopped: true, recordingOpen: false, recordingEndedAtMs: whenMs,
      ended_at: require('firebase-admin').firestore.Timestamp.fromMillis(whenMs), ended_at_ms: whenMs,
      complaintWindowEndsAt: whenMs + windowHours * HOUR, complaintWindowHours: windowHours,
    }, { merge: true });
    return true;
  });
  return { won, whenMs, windowHours };
}

/** يُنهي التسجيل ويعتمد الملف، ويكتب ended_at. idempotent. */
async function finalizeIstifham(requestId, whenMs = Date.now()) {
  const ref = db.collection('istifhams').doc(requestId);
  const r = (await ref.get()).data();
  if (!r) throw new HttpsError('not-found', 'المحاضرة غير موجودة');
  const { won, windowHours } = await closeIstifhamSession(ref, r, requestId, whenMs);
  const out = db.collection('sessionRecordings').doc(requestId);
  const cur = (await out.get()).data() || {};
  const job = r.recordingJob || (r.recordingBotJob ? { mode: 'bot', jobId: r.recordingBotJob } : null);
  if (job && won) {
    try { await require('./recorder-bot').stopRecording(job); } catch (e) { console.error('stop recording failed', requestId, e?.message || e); }
  }
  const key = cur.r2Key || (await sessionRecordingKey(requestId));
  let head = await r2Head(key);
  for (let i = 0; i < 4 && !(head.ok && head.size > 1024); i++) { await new Promise((res) => setTimeout(res, 3000)); head = await r2Head(key); }
  const ready = head.ok && head.size > 1024;
  const retentionDays = Number((await legal()).sessionRecordingRetentionDays || 35) || 35;
  const endedAtMs = toMs(r.ended_at) || whenMs;
  await out.set({
    requestId, sessionId: requestId, mustafhemId: r.mustafhemId || '', mufhemId: r.mufhemId || '',
    participants: [r.mustafhemId, r.mufhemId].filter(Boolean), title: String(r.title || ''),
    startedAtMs: Number(r.recordingStartedAtMs || 0), endedAtMs,
    ended_at: require('firebase-admin').firestore.Timestamp.fromMillis(endedAtMs),
    status: ready ? 'ready' : (r.recordingFailed ? 'failed' : 'uploading'),
    r2Key: key, size: head.size || 0, retentionDays,
    expiresAt: endedAtMs + retentionDays * DAY, adminExpiresAt: endedAtMs + retentionDays * DAY,
    complaintWindowEndsAt: endedAtMs + windowHours * HOUR,
    error: ready ? '' : (r.recordingFailed ? String(r.recordingError || 'فشل تشغيل البوت') : 'بانتظار وصول الملف إلى التخزين'),
    createdAt: cur.createdAt || FV.serverTimestamp(),
  }, { merge: true });
  await db.collection('botRecordings').doc(jobIdFor('istifham', { requestId })).set({ status: ready ? 'done' : 'stopped', endedAtMs, atMs: Date.now() }, { merge: true });
  return { ok: true, status: ready ? 'ready' : 'pending', r2Key: key };
}

/** SHR-11: نص إشعار التسجيل من الإعدادات القانونية + تسجيل أنه اتعرض (بدون اختيار مدة). */
exports.getRecordingNotice = onCall(async (request) => {
  const uid = reqUid(request);
  const requestId = String(request.data?.requestId || '').trim();
  const groupId = String(request.data?.groupId || '').trim();
  const sessionId = String(request.data?.sessionId || '').trim();
  const cfg = await legal();
  const days = Number(cfg.sessionRecordingRetentionDays || 35) || 35;
  const text = String(cfg.recordingNoticeText || `يتم تسجيل هذه الجلسة لأغراض المراجعة، ويُحذف التسجيل بعد ${days} يومًا.`).slice(0, 600);
  const payload = { noticeText: text, retentionDays: days, hasChoice: false, platformOnly: true };
  if (requestId) {
    const ref = db.collection('istifhams').doc(requestId);
    const r = (await ref.get()).data() || {};
    if (uid !== r.mustafhemId && uid !== r.mufhemId && !(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'لست من أطراف هذه الجلسة');
    const seen = r.recordingNoticeSeenAt || {};
    if (!seen[uid]) await ref.set({ [`recordingNoticeSeenAt.${uid}`]: Date.now() }, { merge: true });
    return { ...payload, seenAt: Number(seen[uid] || Date.now()) };
  }
  // جلسة مجموعة لسه ما بدأتش: نص الإشعار بس (بدون تسجيل «شوهد» لأن مفيش مستند جلسة بعد)
  if (groupId && !sessionId) {
    const g = (await db.collection('groups').doc(groupId).get()).data();
    if (!g) throw new HttpsError('not-found', 'المجموعة غير موجودة');
    if (g.ownerUid !== uid) {
      const m = (await db.collection('groups').doc(groupId).collection('members').doc(uid).get()).data();
      if (!m && !(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'لست عضوًا في هذه المجموعة');
    }
    return { ...payload, noticeText: `يتم تسجيل جلسة المجموعة تلقائيًا لأغراض المراجعة. ${text}` };
  }
  if (groupId && sessionId) {
    const ref = db.collection('groups').doc(groupId).collection('sessions').doc(sessionId);
    const seen = (await ref.get()).data()?.recordingNoticeSeenAt || {};
    if (!seen[uid]) await ref.set({ [`recordingNoticeSeenAt.${uid}`]: Date.now() }, { merge: true });
    return { ...payload, seenAt: Number(seen[uid] || Date.now()) };
  }
  throw new HttpsError('invalid-argument', 'الجلسة غير محددة');
});

/** SHR-11: اختيار مدة الحفظ اتشال — التسجيل للمنصة وحدها ومدة الحفظ ثابتة من الإعدادات. */
exports.setSessionRetention = onCall(async () => {
  const days = Number((await legal()).sessionRecordingRetentionDays || 35) || 35;
  throw new HttpsError('failed-precondition', `مدة حفظ التسجيل ثابتة (${days} يومًا) ولا تُختار. التسجيل للإدارة للمراجعة فقط.`);
});

/** SHR-01/04: بدء وإنهاء تسجيل جلسة الاستفهام. */
async function ensureIstifhamRecording(requestId) {
  const ref = db.collection('istifhams').doc(requestId);
  const r = (await ref.get()).data();
  if (!r) throw new HttpsError('not-found', 'المحاضرة غير موجودة');
  if (r.recordingOpen || r.recordingStopped || r.recordingJob) return { ok: true, already: true };
  const lock = await db.runTransaction(async (tx) => {
    const cur = (await tx.get(ref)).data() || {};
    if (cur.recordingJob || cur.recordingStarting) return false;
    tx.update(ref, { recordingStarting: true });
    return true;
  });
  if (!lock) return { ok: true, already: true };
  return startRecordingFor({ kind: 'istifham', requestId, title: String(r.title || '') });
}
exports._ensureIstifhamRecording = ensureIstifhamRecording;
exports._startRecordingFor = startRecordingFor;
exports._finalizeIstifham = finalizeIstifham;
exports._sessionRecordingKey = sessionRecordingKey;

exports.startIstifhamRecording = onCall(async (request) => {
  const uid = reqUid(request);
  const requestId = String(request.data?.requestId || '').trim();
  const r = (await db.collection('istifhams').doc(requestId).get()).data();
  if (!r) throw new HttpsError('not-found', 'المحاضرة غير موجودة');
  if (uid !== r.mustafhemId && uid !== r.mufhemId && !(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'لست من أطراف هذه المحاضرة');
  return ensureIstifhamRecording(requestId);
});

exports.endIstifhamRecording = onCall(async (request) => {
  const uid = reqUid(request);
  const requestId = String(request.data?.requestId || '').trim();
  const r = (await db.collection('istifhams').doc(requestId).get()).data();
  if (!r) throw new HttpsError('not-found', 'المحاضرة غير موجودة');
  if (uid !== r.mustafhemId && uid !== r.mufhemId && !(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'لست من أطراف هذه المحاضرة');
  return finalizeIstifham(requestId);
});

/** SHR-03: التسجيل للمنصة وحدها — أدمن فقط، رابط 15 دقيقة، وكل فتح مسجَّل. */
exports.getSessionRecordingUrl = onCall(async (request) => {
  const uid = reqUid(request);
  const requestId = String(request.data?.requestId || '').trim();
  if (!(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'التسجيل للإدارة للمراجعة فقط');
  const reason = String(request.data?.reason || '').trim().slice(0, 300);
  if (!reason) throw new HttpsError('invalid-argument', 'اكتب سبب فتح التسجيل (يُسجَّل في سجل المراجعة)');
  const d = (await db.collection('sessionRecordings').doc(requestId).get()).data();
  if (!d || !d.r2Key) throw new HttpsError('not-found', 'التسجيل غير موجود');
  if (d.status !== 'ready') throw new HttpsError('failed-precondition', 'التسجيل غير جاهز بعد');
  await db.collection('sessionRecordingAccess').add({ requestId, uid, role: 'admin', reason, complaintId: String(request.data?.complaintId || ''), at: FV.serverTimestamp(), atMs: Date.now() });
  const me = (await db.collection('users').doc(uid).get()).data() || {};
  const signed = presignedUrl({ method: 'GET', key: String(d.r2Key), expiresSeconds: SIGNED_URL_SECONDS });
  return { ...signed, expiresSeconds: SIGNED_URL_SECONDS, watermark: { uid, name: String(me.name || me.fullName || ''), publicId: String(me.publicId || '') } };
});

/** SHR-02: تنظيف دوري — تسجيلات الاستفهام فقط، 35 يومًا من ended_at. تسجيلات المجموعات مستثناة (SHR-31). */
async function cleanupExpiredRecordings() {
  const now = Date.now();
  const cfg = await legal(true);
  const retentionDays = Number(cfg.sessionRecordingRetentionDays || 35) || 35;
  let removed = 0; let reviewed = 0; let finalized = 0;
  const open = await db.collection('istifhams').where('recordingOpen', '==', true).get();
  for (const doc of open.docs) {
    const r = doc.data();
    if (now - Number(r.recordingStartedAtMs || 0) > 45 * 60 * 1000) {
      try { await finalizeIstifham(doc.id); finalized++; } catch (e) { console.error('finalize abandoned failed', doc.id, e?.message || e); }
    }
  }
  const snap = await db.collection('sessionRecordings').limit(2000).get();
  for (const doc of snap.docs) {
    const d = doc.data() || {};
    if (d.kind === 'group' || d.groupId) continue; // SHR-31: مفيش حذف بمدة لتسجيلات المجموعات
    const endedAt = toMs(d.ended_at) || Number(d.endedAtMs || 0) || Number(d.adminExpiresAt || 0) - retentionDays * DAY;
    if (!endedAt) continue;
    if (now < endedAt + retentionDays * DAY) continue;
    if (d.status === 'uploading' && !d.r2Key) continue;
    if (d.r2Key) {
      try { await deleteObject(String(d.r2Key)); } catch (e) {
        const attempts = Number(d.deleteAttempts || 0) + 1;
        await doc.ref.set({ deleteAttempts: attempts, deleteError: String(e?.message || e).slice(0, 200), ...(attempts >= MAX_DELETE_ATTEMPTS ? { needsReview: true } : {}) }, { merge: true });
        if (attempts >= MAX_DELETE_ATTEMPTS) reviewed++;
        continue;
      }
    }
    await db.collection('recordingDeletionLogs').add({
      requestId: doc.id, deletedAt: FV.serverTimestamp(), deletedAtMs: now, r2Key: String(d.r2Key || ''),
      bytes: Number(d.size || 0), reason: 'retention_35_days', retentionDays, endedAtMs: endedAt,
    });
    await doc.ref.delete();
    removed++;
  }
  return { removed, finalized, needsReview: reviewed, retentionDays };
}
exports._cleanupExpiredRecordings = cleanupExpiredRecordings;

/** SHR-01: إعادة فحص تسجيل لم يكتمل. */
exports.adminRetrySessionRecording = onCall(async (request) => {
  const uid = reqUid(request);
  if (!(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'للأدمن فقط');
  const requestId = String(request.data?.requestId || '').trim();
  const ref = db.collection('sessionRecordings').doc(requestId);
  const d = (await ref.get()).data();
  if (!d) throw new HttpsError('not-found', 'التسجيل غير موجود');
  const key = d.r2Key || (await sessionRecordingKey(requestId));
  const head = await r2Head(key);
  const ready = head.ok && head.size > 1024;
  await ref.set(ready ? { status: 'ready', error: '', r2Key: key, size: head.size, savedAtMs: Date.now() } : { status: d.status === 'ready' ? 'ready' : 'uploading', error: 'الملف لم يصل بعد' }, { merge: true });
  return { ok: ready, status: ready ? 'ready' : 'uploading' };
});

/**
 * SHR-04 + SHR-31: أرشفة جلسة مجموعة عند إنهائها (بدل الحذف الأعمى):
 * ended_at الرسمي + نافذة شكوى 24 ساعة + التسجيل يبقى بلا حذف بمدة.
 */
async function archiveGroupSession({ groupId, sessionId, title, room, record, endedAtMs = Date.now() }) {
  const cfg = await legal();
  const windowHours = Number(cfg.sessionComplaintWindowHours || 24) || 24;
  const ref = db.collection('sessions_archive').doc(`${groupId}_${sessionId}`);
  await ref.set({
    groupId, sessionId, title: String(title || ''), room: String(room || ''), record: record !== false,
    ended_at: require('firebase-admin').firestore.Timestamp.fromMillis(endedAtMs), endedAtMs,
    complaintWindowEndsAt: endedAtMs + windowHours * HOUR, complaintWindowHours: windowHours,
    recordingRetention: 'no_time_limit', at: FV.serverTimestamp(),
  }, { merge: true });
  return { endedAtMs, complaintWindowEndsAt: endedAtMs + windowHours * HOUR };
}
exports._archiveGroupSession = archiveGroupSession;
