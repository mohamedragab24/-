/**
 * إدارة المستخدمين + إيقاف/استئناف بيع الكورس — حسب عقد desktop_contract_admin6.
 * كل الدوال محمية بقسم "users" أو أدمن كامل، وكل إجراء بيتسجل في adminLogs.
 */
const { onCall, HttpsError } = require('./shim').https;
const admin = require('firebase-admin');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;
const nowMs = () => Date.now();
const str = (v) => String(v === undefined || v === null ? '' : v);
const num = (v) => Number(v) || 0;
const pick = (d, keys) => { for (const k of keys) { if (d && d[k] !== undefined && d[k] !== null && d[k] !== '') return d[k]; } return undefined; };
const reqUid = (request) => { const uid = request?.auth?.uid; if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً'); return uid; };

async function meOf(uid) { return (await db.collection('users').doc(String(uid)).get()).data() || {}; }

/** أدمن كامل أو موظف قسمه فيه users. */
async function requireUsersAdmin(request) {
  const uid = reqUid(request);
  const me = await meOf(uid);
  const claims = request.auth?.token || {};
  const isAdmin = me.isAdmin === true || str(me.role) === 'admin' || claims.admin === true || claims.master === true;
  if (isAdmin) return { uid, me, isAdmin: true };
  let staffCan = false;
  try {
    const sections = require('../admin-sections');
    staffCan = typeof sections.staffCanCall === 'function' ? Boolean(sections.staffCanCall(me, 'adminListUsers')) : false;
  } catch (e) { staffCan = false; }
  if (!staffCan) throw new HttpsError('permission-denied', 'ليس لديك صلاحية إدارة المستخدمين');
  return { uid, me, isAdmin: false };
}

/** حساب محمي (المالك/المؤسسون). */
function isProtectedUser(u) {
  const role = str(u.role);
  return u.isOwner === true || role === 'owner' || u.isFounder === true || role === 'founder';
}

function toIso(v) {
  if (!v) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return new Date(v).toISOString();
  if (typeof v.toDate === 'function') return v.toDate().toISOString();
  if (typeof v.toMillis === 'function') return new Date(v.toMillis()).toISOString();
  return '';
}

const USER_FIELDS = ['fullName', 'name', 'role', 'mode', 'status', 'isVerified', 'verificationStatus', 'publicId', 'email', 'phoneNumber', 'phone', 'birthDate', 'profilePictureUrl', 'gender', 'bannedBy', 'banReason', 'accountDeleted', 'specialization'];

function userRow(id, u) {
  const row = { id, uid: id };
  for (const k of USER_FIELDS) {
    const v = u[k];
    if (v === undefined || v === null) continue;
    row[k] = v;
  }
  if (u.createdAt) row.createdAt = toIso(u.createdAt);
  else if (u.createdAtMs) row.createdAt = new Date(num(u.createdAtMs)).toISOString();
  return row;
}

async function logAdmin(uid, me, action, targetUid, extra = {}) {
  try {
    await db.collection('adminLogs').add({
      action, adminId: uid, adminName: str(me.name || me.fullName || ''), adminEmail: str(me.email || ''),
      targetUid: String(targetUid || ''), atMs: nowMs(), createdAt: FV.serverTimestamp(), ...extra,
    });
  } catch (e) { console.error('adminLogs write failed', e?.message || e); }
}
async function notifyUser(targetUid, title, body, type) {
  try {
    const id = db.collection('users').doc(targetUid).collection('notifications').doc().id;
    const data = { title, body, type: str(type || 'admin'), read: false, createdAtMs: nowMs(), createdAt: FV.serverTimestamp() };
    await db.collection('users').doc(targetUid).collection('notifications').doc(id).set(data, { merge: true });
    await db.collection('notifications').doc(`${targetUid}_${id}`).set({ ...data, userId: targetUid }, { merge: true });
  } catch (e) { console.error('notify failed', e?.message || e); }
}

/** قايمة المستخدمين. data: { role?, status?, q?, limit? } */
exports.adminListUsers = onCall(async (request) => {
  await requireUsersAdmin(request);
  const d = request.data || {};
  const rawLimit = Number(d.limit);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 2000) : 500;
  const role = str(d.role).trim();
  const status = str(d.status).trim();
  const q = str(pick(d, ['q', 'query', 'search'])).trim();

  if (q) {
    const phone = q.replace(/[^\d]/g, '');
    const phones = [...new Set([q, phone, phone.replace(/^0/, '20'), phone.replace(/^0/, '+20'), `+${phone.replace(/^0/, '20')}`].filter(Boolean))];
    const found = new Map();
    const tryQuery = async (field, value) => {
      try {
        const s = await db.collection('users').where(field, '==', value).limit(20).get();
        s.docs.forEach((x) => found.set(x.id, x.data() || {}));
      } catch (_) { /* تجاهل */ }
    };
    if (q.length >= 15 && !q.includes('/')) await tryQuery('__name__', q).catch(() => {});
    await tryQuery('email', q.toLowerCase());
    for (const p of phones.slice(0, 4)) await tryQuery('phone', p);
    await tryQuery('phoneNumber', q);
    await tryQuery('publicId', q.toLowerCase());
    if (!found.size) {
      try {
        const s = await db.collection('users').limit(500).get();
        s.docs.forEach((x) => { const u = x.data() || {}; if (str(u.fullName || u.name).toLowerCase().includes(q.toLowerCase())) found.set(x.id, u); });
      } catch (_) { /* تجاهل */ }
    }
    const items = [...found.entries()].slice(0, 20).map(([id, u]) => userRow(id, u));
    return { ok: true, items, users: items, count: 0, limit };
  }

  // فلتر واحد بس (مفيش composite indexes)
  let snap;
  if (role) snap = await db.collection('users').where('role', '==', role).limit(limit).get();
  else if (status) snap = await db.collection('users').where('status', '==', status).limit(limit).get();
  else snap = await db.collection('users').limit(limit).get();
  const items = snap.docs.map((x) => userRow(x.id, x.data() || {}));
  return { ok: true, items, users: items, count: items.length, limit };
});

/** تغيير رتبة مستخدم. data: { uid, role } */
exports.adminSetUserRole = onCall(async (request) => {
  const { uid: adminUid, me } = await requireUsersAdmin(request);
  const d = request.data || {};
  const target = str(pick(d, ['uid', 'userId', 'id'])).trim();
  const role = str(d.role).trim();
  if (!target) throw new HttpsError('invalid-argument', 'المستخدم غير محدد');
  if (!['mufhem', 'mustafhem'].includes(role)) throw new HttpsError('invalid-argument', 'الرتبة غير معروفة');
  const ref = db.collection('users').doc(target);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'المستخدم غير موجود');
  const u = snap.data() || {};
  if (str(u.role) === 'admin' || u.isAdmin === true) throw new HttpsError('failed-precondition', 'رتبة الأدمن ماتتغيرش من هنا');
  const mode = role === 'mufhem' ? 'mofahhem' : 'mostafhem';
  await ref.set({ role, mode, accountType: role, roleChangedAt: FV.serverTimestamp(), roleChangedAtMs: nowMs(), roleSource: 'admin', updatedAt: FV.serverTimestamp() }, { merge: true });
  await logAdmin(adminUid, me, 'set_user_role', target, { role });
  await notifyUser(target, 'تم تحديث رتبتك', role === 'mufhem' ? 'رتبتك بقت مُفهم.' : 'رتبتك بقت مُستفهم.', 'role');
  return { ok: true, role, mode };
});

/** حظر/تفعيل حساب. data: { uid, status, reason? } */
exports.adminSetUserStatus = onCall(async (request) => {
  const { uid: adminUid, me } = await requireUsersAdmin(request);
  const d = request.data || {};
  const target = str(pick(d, ['uid', 'userId', 'id'])).trim();
  const status = str(d.status).trim();
  const reason = str(d.reason).slice(0, 300);
  if (!target) throw new HttpsError('invalid-argument', 'المستخدم غير محدد');
  if (!['active', 'blocked'].includes(status)) throw new HttpsError('invalid-argument', 'الحالة لازم تكون active أو blocked');
  const ref = db.collection('users').doc(target);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'المستخدم غير موجود');
  const u = snap.data() || {};
  if (status === 'blocked' && isProtectedUser(u)) throw new HttpsError('permission-denied', 'حساب المالك محمي من الحظر');
  if (status === 'blocked') {
    await ref.set({ status: 'blocked', banReason: reason, bannedBy: adminUid, bannedAt: FV.serverTimestamp(), bannedAtMs: nowMs(), updatedAt: FV.serverTimestamp() }, { merge: true });
    await admin.auth().updateUser(target, { disabled: true }).catch((e) => console.error('auth disable failed', e?.message || e));
    await notifyUser(target, 'تم إيقاف حسابك', reason || 'تم إيقاف الحساب من الإدارة.', 'ban');
  } else {
    await ref.set({
      status: 'active', banReason: FV.delete(), bannedBy: FV.delete(), banDays: FV.delete(), bannedAt: FV.delete(), bannedAtMs: FV.delete(), updatedAt: FV.serverTimestamp(),
    }, { merge: true });
    await admin.auth().updateUser(target, { disabled: false }).catch((e) => console.error('auth enable failed', e?.message || e));
    await notifyUser(target, 'تم تفعيل حسابك', 'تقدر تدخل المنصة تاني.', 'unban');
  }
  await logAdmin(adminUid, me, status === 'blocked' ? 'ban_user' : 'unban_user', target, { reason });
  return { ok: true, status };
});

/** توثيق/إلغاء توثيق حساب. data: { uid, verified } */
exports.adminSetUserVerification = onCall(async (request) => {
  const { uid: adminUid, me } = await requireUsersAdmin(request);
  const d = request.data || {};
  const target = str(pick(d, ['uid', 'userId', 'id'])).trim();
  const verified = d.verified === true;
  if (!target) throw new HttpsError('invalid-argument', 'المستخدم غير محدد');
  const ref = db.collection('users').doc(target);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'المستخدم غير موجود');
  const u = snap.data() || {};
  if (isProtectedUser(u)) throw new HttpsError('permission-denied', 'حساب المالك محمي من تغيير التوثيق');
  if (verified) {
    await ref.set({
      isVerified: true, verificationStatus: 'verified', verifiedAt: FV.serverTimestamp(), verifiedAtMs: nowMs(),
      verificationRejectReason: FV.delete(),
      // قفل حقول الهوية على قيمها الحالية
      identityLocked: { name: str(u.name || u.fullName || ''), phone: str(u.phone || u.phoneNumber || ''), birthDate: str(u.birthDate || '') },
      updatedAt: FV.serverTimestamp(),
    }, { merge: true });
    await notifyUser(target, 'تم توثيق حسابك', 'هويتك اتوثقت. كل الميزات المتاحة ليك مفتوحة.', 'identity');
  } else {
    await ref.set({ isVerified: false, verificationStatus: 'none', verifiedAt: FV.delete(), verifiedAtMs: FV.delete(), updatedAt: FV.serverTimestamp() }, { merge: true });
  }
  await logAdmin(adminUid, me, 'set_user_verification', target, { verified });
  return { ok: true, isVerified: verified, verificationStatus: verified ? 'verified' : 'none' };
});

/** إيقاف بيع كورس. data: { id } */
exports.stopSelling = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const id = str(pick(d, ['id', 'courseId'])).trim();
  if (!id) throw new HttpsError('invalid-argument', 'معرّف الكورس مطلوب');
  const ref = db.collection('courses').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'الكورس غير موجود');
  const c = snap.data() || {};
  const me = await meOf(uid);
  const isAdmin = me.isAdmin === true || str(me.role) === 'admin';
  const owner = str(c.instructorId) === uid || str(c.ownerUid) === uid || str(c.instructorUid) === uid || str(c.createdBy) === uid;
  if (!owner && !isAdmin) throw new HttpsError('permission-denied', 'المحتوى ده مش بتاعك');
  const current = str(c.reviewStatus || c.status);
  if (current !== 'published') throw new HttpsError('failed-precondition', 'الكورس مش منشور أصلاً', { code: 'NOT_PUBLISHED' });
  await ref.set({ reviewStatus: 'stopped', status: 'stopped', sellingPaused: true, stoppedAt: FV.serverTimestamp(), stoppedAtMs: nowMs(), stoppedBy: uid }, { merge: true });
  return { ok: true, reviewStatus: 'stopped' };
});

/** استئناف بيع كورس. data: { id } */
exports.resumeSelling = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const id = str(pick(d, ['id', 'courseId'])).trim();
  if (!id) throw new HttpsError('invalid-argument', 'معرّف الكورس مطلوب');
  const ref = db.collection('courses').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'الكورس غير موجود');
  const c = snap.data() || {};
  const me = await meOf(uid);
  const isAdmin = me.isAdmin === true || str(me.role) === 'admin';
  const owner = str(c.instructorId) === uid || str(c.ownerUid) === uid || str(c.instructorUid) === uid || str(c.createdBy) === uid;
  if (!owner && !isAdmin) throw new HttpsError('permission-denied', 'المحتوى ده مش بتاعك');
  const current = str(c.reviewStatus || c.status);
  if (current !== 'stopped') throw new HttpsError('failed-precondition', 'الكورس مش موقوف', { code: 'NOT_STOPPED' });
  await ref.set({ reviewStatus: 'published', status: 'published', sellingPaused: false, resumedAt: FV.serverTimestamp(), resumedAtMs: nowMs(), resumedBy: uid }, { merge: true });
  return { ok: true, reviewStatus: 'published' };
});
