'use strict';
/**
 * حذف الحساب (مطلوب لمتاجر التطبيقات).
 * - getDeletionPreflight: المستخدم يعرف إيه اللي هيتمسح وإيه اللي هيتحفظ وإيه اللي بيمنع الحذف.
 * - deleteMyAccount: حذف فعلي بعد إعادة تسجيل الدخول (آخر 10 دقايق) وكتابة عبارة التأكيد.
 * - submitDeletionRequest: طلب بدون تسجيل دخول (إيميل أو رقم) للي مش قادر يدخل. بيتراجع يدويًا من الأدمن.
 * - adminListDeletionRequests / adminProcessDeletionRequest: مراجعة الطلبات (أدمن فقط).
 * السجلات المالية (المعاملات، المدفوعات، المشتريات، طلبات السحب) بتتحفظ للالتزامات القانونية؛ البيانات الشخصية بتتمسح أو بتتجهّل.
 */
const { onCall, HttpsError } = require('./shim').https;
const admin = require('firebase-admin');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;
const CONFIRM_PHRASE = 'حذف حسابي';
const REAUTH_MS = 10 * 60 * 1000;
const LIVE_ISTIFHAM = ['accepted', 'paid', 'live', 'in_progress', 'in_session', 'scheduled'];
const PII_FIELDS = ['email', 'phone', 'phoneNumber', 'whatsapp', 'whatsappNumber', 'birthDate', 'birthYear', 'address', 'city', 'country',
  'idCardFront', 'idCardBack', 'verificationRejectReason', 'fcmToken', 'deviceId', 'photoURL', 'telegram', 'facebook', 'linkedin'];

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const isAdminData = (u) => !!u && (u.isAdmin === true || u.role === 'admin');
const normEmail = (v) => String(v || '').trim().toLowerCase();
const normPhone = (v) => String(v || '').replace(/[^\d+]/g, '');

async function isAdminCaller(request) {
  const uid = request?.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول');
  const me = (await db.collection('users').doc(uid).get()).data() || {};
  if (!(isAdminData(me) || request.auth.token?.admin === true)) throw new HttpsError('permission-denied', 'للأدمن فقط');
  return uid;
}

/** يرجّع { blockers:[{code,message}], warnings:[...], balance } */
async function inspect(uid, me) {
  const blockers = [];
  const warnings = [];
  const w = (await db.collection('wallets').doc(uid).get()).data() || {};
  let balance = Number(w.balance);
  if (!Number.isFinite(balance)) balance = Number(me.balance);
  balance = round2(Number.isFinite(balance) ? balance : 0);
  if (balance > 0) blockers.push({ code: 'balance', message: `عندك رصيد ${balance.toFixed(2)} جنيه في المحفظة. اسحبه أو تواصل مع الدعم قبل الحذف.` });

  const [payouts, topups, groups, ownedCourses, mustafhemReq, mufhemReq] = await Promise.all([
    db.collection('payoutRequests').where('userId', '==', uid).where('status', '==', 'pending').limit(1).get(),
    db.collection('payments').where('uid', '==', uid).where('status', '==', 'pending_verification').limit(1).get(),
    db.collection('groups').where('ownerUid', '==', uid).get(),
    db.collection('courses').where('ownerUid', '==', uid).get(),
    db.collection('istifhams').where('mustafhemId', '==', uid).get(),
    db.collection('istifhams').where('mufhemId', '==', uid).get(),
  ]);
  if (!payouts.empty) blockers.push({ code: 'pending_withdrawal', message: 'عندك طلب سحب لسه قيد التنفيذ. استنى لحد ما يتم.' });
  if (!topups.empty) blockers.push({ code: 'pending_payment', message: 'عندك عملية شحن قيد المراجعة. استنى لحد ما تتأكد.' });
  const liveGroups = groups.docs.filter((d) => ['active', 'frozen'].includes(d.data().status));
  if (liveGroups.length) blockers.push({ code: 'active_groups', message: `عندك ${liveGroups.length} مجموعة نشطة. لازم تقفلها أو تنقل ملكيتها الأول.` });
  const live = [...mustafhemReq.docs, ...mufhemReq.docs].filter((d) => LIVE_ISTIFHAM.includes(d.data().status));
  if (live.length) blockers.push({ code: 'active_sessions', message: `عندك ${live.length} استفهام أو جلسة شغالة. استنى لحد ما تخلص.` });

  let soldCourses = 0;
  for (const c of ownedCourses.docs.slice(0, 50)) {
    const p = await db.collection('purchases').where('courseId', '==', c.id).limit(1).get();
    if (!p.empty) soldCourses++;
  }
  if (soldCourses) blockers.push({ code: 'active_courses', message: `عندك ${soldCourses} كورس عليه مشتريات. لازم تتواصل مع الدعم لترتيب انتقاله أو إغلاقه قبل الحذف.` });
  const memberships = await db.collection('users').doc(uid).collection('groupMemberships').limit(1).get();
  if (!memberships.empty) warnings.push('هتخرج تلقائيًا من المجموعات اللي أنت عضو فيها.');
  const purchases = await db.collection('purchases').where('uid', '==', uid).limit(1).get();
  if (!purchases.empty) warnings.push('هتفقد الوصول للكورسات اللي اشتريتها، ومفيش استرداد بعد الحذف.');
  return { blockers, warnings, balance };
}

async function deleteSubcollection(ref, max = 2000) {
  let n = 0;
  for (;;) {
    const snap = await ref.limit(400).get();
    if (snap.empty) break;
    const batch = db.batch();
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    n += snap.size;
    if (n >= max) break;
  }
  return n;
}

/** يمسح ملف صورة البروفايل من R2 (best-effort) لو الرابط/المفتاح تابع لحساب المستخدم. */
async function removeProfilePictureFile(uid, u) {
  try {
    const { deleteObject } = require('./r2');
    const urls = [u.profilePictureUrl, u.photoURL, u.pendingProfilePictureUrl].filter(Boolean).map(String);
    const keys = new Set();
    for (const url of urls) {
      const m = url.match(/((?:pending\/)?profiles\/[^/?#]+\/[^?#]+)/);
      if (m && m[1].includes('/' + uid + '/')) keys.add(decodeURIComponent(m[1]));
    }
    for (const k of keys) { try { await deleteObject(k); } catch (e) { console.error('r2 profile delete', e); } }
  } catch (e) { console.error('profile picture cleanup', e); }
}

async function eraseUser(uid, via) {
  const uRef = db.collection('users').doc(uid);
  const u = (await uRef.get()).data() || {};
  await removeProfilePictureFile(uid, u);
  const patch = {
    fullName: 'مستخدم محذوف', name: 'مستخدم محذوف', bio: '', profilePictureUrl: '', specialization: '',
    status: 'deleted', accountDeleted: true, deletedAt: FV.serverTimestamp(), deletedVia: via,
    verificationStatus: 'none', isVerified: false, isBanned: false, needsProfileCompletion: false,
  };
  for (const f of PII_FIELDS) patch[f] = FV.delete();
  await uRef.set(patch, { merge: true });
  await Promise.all([
    db.collection('identityDocs').doc(uid).delete(),
    db.collection('identityDocs').doc(`${uid}__back`).delete(),
  ]);
  let notifications = 0; let tokens = 0; let memberships = 0;
  // خروج من المجموعات (أعضاء المجموعة + سجل العضوية)
  const ms = await uRef.collection('groupMemberships').get();
  for (const m of ms.docs) {
    await db.collection('groups').doc(m.id).collection('members').doc(uid).delete().catch(() => {});
    memberships++;
  }
  memberships += 0;
  await deleteSubcollection(uRef.collection('groupMemberships'));
  notifications = await deleteSubcollection(uRef.collection('notifications'));
  tokens = await deleteSubcollection(uRef.collection('fcmTokens'));
  if (u.publicId) await db.collection('publicIds').doc(String(u.publicId)).delete().catch(() => {});
  await db.collection('accountDeletions').doc(uid).set({
    uid, at: FV.serverTimestamp(), via, role: u.role || '', hadIdentityDocs: u.verificationStatus === 'verified' || u.verificationStatus === 'pending',
    notifications, tokens, memberships,
  });
  // حذف تسجيل الدخول فعليًا: إبطال الجلسات ثم حذف الحساب (وأي سجل دخول تاني بنفس الإيميل/الموبايل)، وبعدين التأكد إنه اختفى.
  const authIds = new Set([uid]);
  const emailBefore = normEmail(u.email);
  if (emailBefore) { try { authIds.add((await admin.auth().getUserByEmail(emailBefore)).uid); } catch (_) {} }
  const phoneBefore = String(u.phoneNumber || u.phone || '').replace(/[^\d+]/g, '');
  if (phoneBefore) {
    const e164 = phoneBefore.startsWith('+') ? phoneBefore : (phoneBefore.startsWith('0') ? '+20' + phoneBefore.slice(1) : '+' + phoneBefore);
    try { authIds.add((await admin.auth().getUserByPhoneNumber(e164)).uid); } catch (_) {}
  }
  for (const id of authIds) {
    try { await admin.auth().revokeRefreshTokens(id); } catch (_) {}
    try { await admin.auth().deleteUser(id); } catch (e) {
      if (e?.code !== 'auth/user-not-found') {
        console.error('auth deleteUser failed', id, e?.code, e?.message);
        throw new HttpsError('internal', 'اتمسحت بيانات الحساب لكن تعذّر حذف تسجيل الدخول (' + String(e?.code || e?.message || '').slice(0, 80) + ').');
      }
    }
  }
  for (const id of authIds) {
    let still = false;
    try { await admin.auth().getUser(id); still = true; } catch (e) { still = e?.code !== 'auth/user-not-found'; }
    if (still) throw new HttpsError('internal', 'تسجيل الدخول لسه موجود بعد الحذف. جرب تاني أو راجع Firebase Authentication.');
  }
  return { notifications, tokens, memberships };
}

exports.getDeletionPreflight = onCall(async (request) => {
  const uid = request?.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول');
  const me = (await db.collection('users').doc(uid).get()).data() || {};
  if (isAdminData(me)) return { canDelete: false, blockers: [{ code: 'admin', message: 'حسابات الإدارة بتتحذف من المالك فقط.' }], warnings: [], balance: 0 };
  const r = await inspect(uid, me);
  return { canDelete: r.blockers.length === 0, ...r, phrase: CONFIRM_PHRASE };
});

exports.deleteMyAccount = onCall(async (request) => {
  const uid = request?.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول');
  const authTime = Number(request.auth.token?.auth_time || 0) * 1000;
  if (!authTime || Date.now() - authTime > REAUTH_MS) {
    throw new HttpsError('failed-precondition', 'لأمان حسابك، أعد تسجيل الدخول (أدخل كلمة السر) ثم أكد الحذف.', { code: 'reauth-required' });
  }
  if (String(request.data?.confirm || '').trim() !== CONFIRM_PHRASE) throw new HttpsError('invalid-argument', `اكتب العبارة "${CONFIRM_PHRASE}" للتأكيد`);
  const me = (await db.collection('users').doc(uid).get()).data() || {};
  if (isAdminData(me)) throw new HttpsError('permission-denied', 'حسابات الإدارة بتتحذف من المالك فقط.');
  const r = await inspect(uid, me);
  if (r.blockers.length) throw new HttpsError('failed-precondition', r.blockers[0].message, { code: 'deletion-blocked', blockers: r.blockers });
  await eraseUser(uid, 'self');
  return { ok: true };
});

/** بدون تسجيل دخول. { email?, phone?, note? } */
exports.submitDeletionRequest = onCall(async (request) => {
  const d = request.data || {};
  const email = normEmail(d.email);
  const phone = normPhone(d.phone);
  const note = String(d.note || '').trim().slice(0, 500);
  if (!email && !phone) throw new HttpsError('invalid-argument', 'اكتب الإيميل أو رقم الموبايل المسجّل بيه الحساب');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new HttpsError('invalid-argument', 'الإيميل غير صحيح');
  if (phone && phone.replace(/\D/g, '').length < 8) throw new HttpsError('invalid-argument', 'رقم الموبايل غير صحيح');
  const since = Date.now() - 60 * 60 * 1000;
  const recent = await db.collection('accountDeletionRequests').where('createdAtMs', '>=', since).get();
  if (recent.size >= 40) throw new HttpsError('resource-exhausted', 'طلبات كتير حاليًا. جرب بعد ساعة.');
  const key = email || phone;
  const dup = recent.docs.find((x) => x.data().contactKey === key);
  const day = await db.collection('accountDeletionRequests').where('contactKey', '==', key).where('createdAtMs', '>=', Date.now() - 24 * 3600 * 1000).limit(1).get();
  if (dup || !day.empty) return { ok: true, already: true };
  await db.collection('accountDeletionRequests').add({
    email, phone, note, contactKey: key, status: 'pending', createdAtMs: Date.now(), createdAt: FV.serverTimestamp(),
  });
  return { ok: true };
});

exports.adminListDeletionRequests = onCall(async (request) => {
  await isAdminCaller(request);
  const snap = await db.collection('accountDeletionRequests').orderBy('createdAtMs', 'desc').limit(100).get();
  return { requests: snap.docs.map((x) => { const v = x.data(); return { id: x.id, email: v.email || '', phone: v.phone || '', note: v.note || '', status: v.status || 'pending', createdAtMs: v.createdAtMs || 0, resultNote: v.resultNote || '' }; }) };
});

/** { id, action: 'lookup'|'delete'|'reject', reason? } — lookup بيرجّع الحساب المطابق (اسم/دور/عوائق) من غير تنفيذ */
exports.adminProcessDeletionRequest = onCall(async (request) => {
  const adminUid = await isAdminCaller(request);
  const { id, action } = request.data || {};
  const ref = db.collection('accountDeletionRequests').doc(String(id || ''));
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'الطلب غير موجود');
  const r = snap.data();
  if (action === 'reject') {
    await ref.set({ status: 'rejected', resultNote: String(request.data?.reason || '').slice(0, 300), handledBy: adminUid, handledAt: FV.serverTimestamp() }, { merge: true });
    return { ok: true };
  }
  let uid = '';
  if (r.email) { try { uid = (await admin.auth().getUserByEmail(r.email)).uid; } catch (_) {} }
  if (!uid && r.phone) {
    const q = await db.collection('users').where('phone', '==', r.phone).limit(2).get();
    if (q.size === 1) uid = q.docs[0].id;
    else if (q.size > 1) throw new HttpsError('failed-precondition', 'أكتر من حساب بنفس الرقم. راجع يدويًا.');
  }
  if (!uid) return { found: false };
  const me = (await db.collection('users').doc(uid).get()).data() || {};
  if (isAdminData(me)) throw new HttpsError('failed-precondition', 'ده حساب إدارة.');
  const info = await inspect(uid, me);
  if (action !== 'delete') return { found: true, uid, name: me.fullName || '', role: me.role || '', ...info };
  if (info.blockers.length) throw new HttpsError('failed-precondition', info.blockers[0].message, { code: 'deletion-blocked', blockers: info.blockers });
  await eraseUser(uid, 'admin_request');
  await ref.set({ status: 'done', handledBy: adminUid, handledAt: FV.serverTimestamp() }, { merge: true });
  return { ok: true };
});


/** بحث الأدمن عن حساب: { q } إيميل أو موبايل أو publicId أو الاسم بالكامل. بيرجع لحد 10 حسابات. */
exports.adminSearchUsers = onCall(async (request) => {
  await isAdminCaller(request);
  const q = String((request.data || {}).q || '').trim();
  if (q.length < 3 || q.length > 120) throw new HttpsError('invalid-argument', 'اكتب 3 حروف أو أرقام على الأقل');
  const found = new Map();
  const add = (snap) => { if (snap && snap.exists) found.set(snap.id, snap.data() || {}); };
  if (q.includes('@')) {
    try { add(await db.collection('users').doc((await admin.auth().getUserByEmail(normEmail(q))).uid).get()); } catch (_) {}
    (await db.collection('users').where('email', '==', normEmail(q)).limit(5).get()).docs.forEach(add);
  } else if (/^[\d+\s()-]{6,}$/.test(q)) {
    const n = normPhone(q);
    const digits = n.replace(/\D/g, '');
    const variants = new Set([q, n, digits, '+' + digits]);
    if (digits.startsWith('0')) { variants.add('+20' + digits.slice(1)); variants.add('20' + digits.slice(1)); }
    if (digits.startsWith('20')) { variants.add('0' + digits.slice(2)); variants.add('+' + digits); }
    for (const v of variants) {
      for (const f of ['phone', 'phoneNumber']) {
        try { (await db.collection('users').where(f, '==', v).limit(5).get()).docs.forEach(add); } catch (_) {}
      }
    }
    if (!found.size) {
      try { const a = await admin.auth().getUserByPhoneNumber('+' + (digits.startsWith('0') ? '20' + digits.slice(1) : digits)); add(await db.collection('users').doc(a.uid).get()); } catch (_) {}
    }
  }
  if (!found.size) {
    try { (await db.collection('users').where('publicId', '==', q).limit(5).get()).docs.forEach(add); } catch (_) {}
    if (!found.size && /^\d+$/.test(q)) { try { (await db.collection('users').where('publicId', '==', Number(q)).limit(5).get()).docs.forEach(add); } catch (_) {} }
  }
  if (!found.size) { try { (await db.collection('users').where('fullName', '==', q).limit(10).get()).docs.forEach(add); } catch (_) {} }
  const users = [...found.entries()].slice(0, 10).map(([uid, u]) => ({
    uid, fullName: u.fullName || u.name || '', role: u.role || '', publicId: u.publicId || '', email: u.email || '', phone: u.phone || '',
    isAdmin: isAdminData(u), deleted: u.accountDeleted === true,
  }));
  return { users };
});

/**
 * حذف حساب من لوحة الأدمن (نفس eraseUser بتاع حذف الحساب الذاتي: بيانات شخصية + صور الهوية + صورة البروفايل + تسجيل الدخول).
 * data: { uid, action: 'lookup'|'delete', confirmName } — الحذف بيتطلب كتابة اسم الحساب بالظبط، ومرفوض لحسابات الإدارة ولو في موانع.
 */
exports.adminDeleteUser = onCall(async (request) => {
  const adminUid = await isAdminCaller(request);
  const { uid, action } = request.data || {};
  if (!uid || String(uid).includes('/')) throw new HttpsError('invalid-argument', 'uid مطلوب');
  if (uid === adminUid) throw new HttpsError('failed-precondition', 'مينفعش تحذف حسابك من هنا.');
  const snap = await db.collection('users').doc(String(uid)).get();
  if (!snap.exists) throw new HttpsError('not-found', 'الحساب غير موجود');
  const me = snap.data() || {};
  if (isAdminData(me)) throw new HttpsError('failed-precondition', 'ده حساب إدارة. بيتحذف من المالك فقط.');
  if (me.accountDeleted === true) throw new HttpsError('failed-precondition', 'الحساب اتحذف قبل كده.');
  const info = await inspect(String(uid), me);
  const base = { uid: String(uid), name: me.fullName || me.name || '', role: me.role || '', publicId: me.publicId || '', ...info };
  if (action !== 'delete') return { found: true, ...base };
  const given = String((request.data || {}).confirmName || '').trim();
  const expected = String(me.fullName || me.name || '').trim();
  if (!expected || given !== expected) throw new HttpsError('invalid-argument', 'اكتب اسم الحساب بالظبط للتأكيد');
  if (info.blockers.length) throw new HttpsError('failed-precondition', info.blockers[0].message, { code: 'deletion-blocked', blockers: info.blockers });
  await eraseUser(String(uid), 'admin_direct');
  await db.collection('accountDeletions').doc(String(uid)).set({ handledBy: adminUid }, { merge: true });
  return { ok: true };
});
