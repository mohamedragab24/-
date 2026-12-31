'use strict';
/**
 * دوال إدارية ناقصة كانت اللوحة بتنفّذها من المتصفح مباشرة:
 *   - adminLogAction: القاعدة بقت adminLogs create: if false، فالسجل بقى من السيرفر بس.
 *   - unbanUser: فك الحظر كان بيكتب users من العميل.
 *   - adminCancelDeletionRequest: أدمن يلغي طلب/مهلة حذف مجدولة.
 * كلهم أدمن فقط، وكلهم بيسجلوا في adminLogs.
 */
const { onCall, HttpsError } = require('./shim').https;
const { optionalId } = require('./validate-id');
const admin = require('firebase-admin');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;

async function requireAdmin(request) {
  const uid = request?.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول');
  const me = (await db.collection('users').doc(uid).get()).data() || {};
  const isAdmin = request.auth.token?.admin === true || me.isAdmin === true || me.role === 'admin';
  if (!isAdmin) throw new HttpsError('permission-denied', 'للأدمن فقط');
  return uid;
}

async function logAction(adminId, action, targetType, targetId, details) {
  try {
    await db.collection('adminLogs').add({
      action: String(action || '').slice(0, 120),
      targetType: String(targetType || '').slice(0, 60),
      targetId: String(targetId || '').slice(0, 200),
      details: typeof details === 'string' ? details.slice(0, 800) : details || null,
      adminId,
      timestamp: FV.serverTimestamp(),
      createdAtMs: Date.now(),
    });
  } catch (e) { console.error('adminLogAction write failed', e?.message || e); }
}

/** { action, targetType?, targetId?, details? } — يسجل سطر في adminLogs */
exports.adminLogAction = onCall(async (request) => {
  const adminId = await requireAdmin(request);
  const action = String(request.data?.action || '').trim();
  if (!action) throw new HttpsError('invalid-argument', 'اسم الإجراء مطلوب');
  await logAction(adminId, action, request.data?.targetType, request.data?.targetId, request.data?.details);
  return { ok: true };
});

/** { uid, reason? } — فك حظر: يرجع الحساب نشط ويفتح تسجيل الدخول تاني */
exports.unbanUser = onCall(async (request) => {
  const adminId = await requireAdmin(request);
  const targetUid = optionalId(request.data?.uid, 'uid');
  if (!targetUid) throw new HttpsError('invalid-argument', 'uid مطلوب');
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { isMaster } = require('./master-admins');
    const t = await admin.auth().getUser(targetUid).catch(() => null);
    if (t && isMaster(targetUid, String(t.email || ''))) {
      // المالك مش محظور أصلًا؛ نفك أي أثر قديم من غير ما نلمس الحساب
    }
  } catch (_) {}
  const snap = await db.collection('users').doc(targetUid).get();
  if (!snap.exists) throw new HttpsError('not-found', 'الحساب غير موجود');
  await admin.auth().updateUser(targetUid, { disabled: false }).catch((e) => {
    if (String(e?.code || '') !== 'auth/user-not-found') throw new HttpsError('internal', `تعذر فتح الحساب: ${e?.message || e}`);
  });
  await db.collection('users').doc(targetUid).set({
    status: 'active',
    banReason: FV.delete(),
    banDays: FV.delete(),
    bannedAt: FV.delete(),
    bannedUntil: FV.delete(),
    unbannedAt: FV.serverTimestamp(),
    unbannedBy: adminId,
  }, { merge: true });
  await logAction(adminId, 'user_unbanned', 'user', targetUid, String(request.data?.reason || '').slice(0, 300));
  return { ok: true };
});

/**
 * { id, source?, reason? } — إلغاء طلب حذف.
 * source = 'scheduled' → id هو uid في deletionRequests (مهلة حذف مجدولة).
 * غير كده id هو مستند في accountDeletionRequests (طلب من الفورم)، ولو عنده uid بنلغي المهلة كمان.
 */
exports.adminCancelDeletionRequest = onCall(async (request) => {
  const adminId = await requireAdmin(request);
  const id = optionalId(request.data?.id, 'id');
  const source = String(request.data?.source || 'form');
  const reason = String(request.data?.reason || '').slice(0, 300);
  if (!id) throw new HttpsError('invalid-argument', 'id مطلوب');
  const now = Date.now();

  const cancelScheduled = async (uid) => {
    const ref = db.collection('deletionRequests').doc(uid);
    const snap = await ref.get();
    if (!snap.exists) return false;
    const d = snap.data() || {};
    if (String(d.status || '') !== 'pending') return false;
    await ref.set({ status: 'cancelled', cancelledAtMs: now, cancelledVia: 'admin', cancelledBy: adminId, cancelReason: reason }, { merge: true });
    await db.collection('users').doc(uid).set({ status: 'active', deletionScheduledForMs: 0 }, { merge: true });
    await logAction(adminId, 'account_deletion_cancelled', 'user', uid, reason || 'إلغاء من الإدارة');
    return true;
  };

  if (source === 'scheduled') {
    const done = await cancelScheduled(id);
    if (!done) throw new HttpsError('failed-precondition', 'مفيش مهلة حذف قائمة على الحساب ده');
    return { ok: true, cancelled: 'scheduled', uid: id };
  }

  const ref = db.collection('accountDeletionRequests').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'الطلب غير موجود');
  const v = snap.data() || {};
  await ref.set({ status: 'cancelled', resultNote: reason || 'أُلغي من الإدارة', decidedAtMs: now, decidedBy: adminId }, { merge: true });
  let scheduledCancelled = false;
  if (v.uid) scheduledCancelled = await cancelScheduled(String(v.uid));
  await logAction(adminId, 'account_deletion_request_cancelled', 'accountDeletionRequest', id, reason || 'إلغاء من الإدارة');
  return { ok: true, cancelled: 'request', scheduledCancelled };
});

/**
 * { id, name?, provider?, enabled?, config?, accounts? } — إضافة/تعديل بوابة دفع.
 * التخزين: settings/paymentGateways → { gateways: { <id>: {...} } }
 */
exports.adminSaveGateway = onCall(async (request) => {
  const adminId = await requireAdmin(request);
  const d = request.data || {};
  const id = String(d.id || d.gatewayId || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (!id) throw new HttpsError('invalid-argument', 'id البوابة مطلوب');
  const patch = {
    id,
    name: String(d.name || id).slice(0, 80),
    provider: String(d.provider || d.type || id).slice(0, 40),
    enabled: d.enabled !== false,
    updatedAtMs: Date.now(),
    updatedBy: adminId,
  };
  if (d.config && typeof d.config === 'object' && !Array.isArray(d.config)) patch.config = d.config;
  if (Array.isArray(d.accounts)) patch.accounts = d.accounts.map((a) => ({ label: String(a?.label || ''), number: String(a?.number || '') })).filter((a) => a.number);
  await db.collection('settings').doc('paymentGateways').set(
    { gateways: { [id]: patch }, updatedAt: FV.serverTimestamp() },
    { merge: true },
  );
  await logAction(adminId, 'gateway_saved', 'paymentGateway', id, patch.name);
  return { ok: true, id, gateway: patch };
});

/** { id } — حذف بوابة دفع من settings/paymentGateways */
exports.adminDeleteGateway = onCall(async (request) => {
  const adminId = await requireAdmin(request);
  const id = String(request.data?.id || request.data?.gatewayId || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (!id) throw new HttpsError('invalid-argument', 'id البوابة مطلوب');
  await db.collection('settings').doc('paymentGateways').set(
    { gateways: { [id]: FV.delete() }, updatedAt: FV.serverTimestamp() },
    { merge: true },
  );
  await logAction(adminId, 'gateway_deleted', 'paymentGateway', id, '');
  return { ok: true, id };
});

/**
 * { id | recordingId } — حذف تسجيل محاضرة: الملف من R2 + مسح حقول الملف من المستند.
 * المستند بيفضل موجود بحالة deleted (سجل)، والمحتوى بيتشال.
 */
exports.adminDeleteLectureRecording = onCall(async (request) => {
  const adminId = await requireAdmin(request);
  const id = String(request.data?.id || request.data?.recordingId || request.data?.sessionId || '').trim();
  if (!id) throw new HttpsError('invalid-argument', 'id التسجيل مطلوب');
  const ref = db.collection('lectureRecordings').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'التسجيل غير موجود');
  const v = snap.data() || {};
  const keys = [v.r2Key, v.storagePath, v.fileKey, v.key].filter(Boolean).map(String);
  const removed = [];
  const failed = [];
  if (keys.length) {
    let r2;
    try { r2 = require('./r2'); } catch (e) { r2 = null; }
    for (const k of keys) {
      try {
        if (!r2 || typeof r2.deleteObject !== 'function') throw new Error('r2 delete غير متاح');
        await r2.deleteObject(k);
        removed.push(k);
      } catch (e) {
        console.error('lecture recording r2 delete failed', k, e?.message || e);
        failed.push(k);
      }
    }
  }
  await ref.set({
    status: 'deleted',
    deletedAt: FV.serverTimestamp(),
    deletedAtMs: Date.now(),
    deletedBy: adminId,
    r2Key: FV.delete(),
    storagePath: FV.delete(),
    fileKey: FV.delete(),
    key: FV.delete(),
    url: FV.delete(),
    size: 0,
  }, { merge: true });
  await logAction(adminId, 'lecture_recording_deleted', 'lectureRecording', id, `files removed: ${removed.length}, failed: ${failed.length}`);
  return { ok: true, id, removedFiles: removed.length, failedFiles: failed.length };
});

/**
 * { uid, title, body, type? } — إشعار لمستخدم واحد (أدمن أو سيرفر بس).
 * scheduleNotification بيبعت للكل، وده للقرارات الفردية (اعتماد/رفض).
 */
exports.notifyUser = onCall(async (request) => {
  const adminId = await requireAdmin(request);
  const d = request.data || {};
  const uid = String(d.uid || d.userId || '').trim();
  const title = String(d.title || '').trim().slice(0, 140);
  const body = String(d.body || d.message || '').trim().slice(0, 900);
  const type = String(d.type || 'admin_notice').slice(0, 60);
  if (!uid) throw new HttpsError('invalid-argument', 'uid مطلوب');
  if (!title || !body) throw new HttpsError('invalid-argument', 'العنوان والنص مطلوبين');
  const col = db.collection('users').doc(uid).collection('notifications');
  const ref = col.doc();
  const payload = { userId: uid, title, body, message: body, type, read: false, createdAt: FV.serverTimestamp(), createdAtMs: Date.now() };
  const batch = db.batch();
  batch.set(ref, payload);
  batch.set(db.collection('notifications').doc(`${uid}_${ref.id}`), payload);
  await batch.commit();
  await logAction(adminId, 'notify_user', 'user', uid, `${type}: ${title}`);
  return { ok: true, notificationId: ref.id };
});
