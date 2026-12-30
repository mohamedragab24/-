'use strict';
/**
 * دوال إدارية ناقصة كانت اللوحة بتنفّذها من المتصفح مباشرة:
 *   - adminLogAction: القاعدة بقت adminLogs create: if false، فالسجل بقى من السيرفر بس.
 *   - unbanUser: فك الحظر كان بيكتب users من العميل.
 *   - adminCancelDeletionRequest: أدمن يلغي طلب/مهلة حذف مجدولة.
 * كلهم أدمن فقط، وكلهم بيسجلوا في adminLogs.
 */
const { onCall, HttpsError } = require('./shim').https;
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
  const targetUid = String(request.data?.uid || '').trim();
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
  const id = String(request.data?.id || '').trim();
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
