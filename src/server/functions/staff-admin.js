/**
 * حسابات الأدمن بصلاحيات محدودة (فريق الإدارة).
 * - الإنشاء/التعديل/الحذف للمالك (Master) فقط.
 * - الحساب موظف: users/{uid} فيه isStaff:true و staffSections و isAdmin:true (لتمرير فحوص الأدمن في الدوال)،
 *   لكن بوابة /api/fn تمنعه من أي دالة خارج أقسامه، وقواعد Firestore تستثنيه من صلاحية الأدمن الكاملة.
 * - الموظف ليس مشتركًا: بلا محفظة ولا publicId ولا دور مفهم/مستفهم.
 */
const { onCall, HttpsError } = require('./shim').https;
const { optionalId } = require('./validate-id');
const admin = require('firebase-admin');
const { SECTIONS } = require('../admin-sections');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;
const DOMAIN = '@fahemt.online';
const RULES_MARKER = 'STAFF_RULES_V1';
// WEB-21: علامة تأكيد إن قواعد منع تغيير حقول الصلاحية من المتصفح منشورة فعلًا
const PRIV_LOCK_MARKER = 'ADMIN_PRIV_LOCK_V1';
const { MASTER_EMAILS, isMaster } = require('./master-admins');

const isOwnerReq = (request) => {
  const a = request.auth;
  if (!a?.uid) return false;
  if (a.token?.staff === true) return false;
  return isMaster(a.uid, a.token?.email);
};
const requireOwner = (request) => {
  if (!isOwnerReq(request)) throw new HttpsError('permission-denied', 'إدارة فريق الأدمن للمالك فقط');
};
const cleanSections = (arr) => {
  const list = Array.isArray(arr) ? arr.map(String) : [];
  const ok = list.filter((s) => SECTIONS[s]);
  return Array.from(new Set(ok));
};
const log = (request, action, target, details) =>
  db.collection('adminLogs').add({
    action, targetUserId: target?.uid || null, targetUserName: target?.name || null, details,
    adminId: request.auth.uid, adminName: 'المالك', timestamp: FV.serverTimestamp(),
  }).catch(() => {});

/** هل القواعد المنشورة فعلًا في Firebase هي نسخة الصلاحيات؟ (يقرأ القواعد الحية) */
async function liveRulesStatus() {
  try {
    const rs = await admin.securityRules().getFirestoreRuleset();
    const src = (rs.source || []).map((f) => f.content || '').join('\n');
    return { ok: src.includes(RULES_MARKER) && src.includes(PRIV_LOCK_MARKER), readable: true, staffMarker: src.includes(RULES_MARKER), privLockMarker: src.includes(PRIV_LOCK_MARKER) };
  } catch (e) {
    return { ok: false, readable: false, error: String(e?.message || e).slice(0, 200) };
  }
}

exports.getStaffRulesStatus = onCall(async (request) => {
  requireOwner(request);
  const st = await liveRulesStatus();
  return { published: st.ok, readable: st.readable, error: st.error || null };
});

/** نشر قواعد Firestore الجديدة (المالك فقط، صراحةً من زر في صفحة فريق الإدارة). */
exports.publishFirestoreRules = onCall(async (request) => {
  requireOwner(request);
  const dryRun = request.data?.dryRun === true;
  if (!dryRun && request.data?.confirm !== true) throw new HttpsError('failed-precondition', 'لازم تأكيد صريح قبل النشر');
  const source = require('../firestore-rules').RULES_SOURCE;
  if (!source || !source.includes(RULES_MARKER)) throw new HttpsError('internal', 'ملف القواعد غير صالح');
  const sr = admin.securityRules();
  let ruleset;
  try {
    // إنشاء الـ ruleset يتحقق من صحة الصياغة بدون نشر
    ruleset = await sr.createRuleset(sr.createRulesFileFromSource('firestore.rules', source));
  } catch (e) {
    throw new HttpsError('failed-precondition', 'القواعد فيها خطأ ولم تُنشر: ' + String(e?.message || e).slice(0, 400));
  }
  if (dryRun) return { ok: true, validated: true, published: false };
  try {
    await sr.releaseFirestoreRuleset(ruleset);
    await log(request, 'publish_firestore_rules', null, 'نشر قواعد Firestore الجديدة: ' + (ruleset?.name || ''));
    return { ok: true, published: true, name: ruleset?.name || '' };
  } catch (e) {
    throw new HttpsError('internal', 'تعذر نشر القواعد: ' + String(e?.message || e).slice(0, 300));
  }
});

exports.createStaffAdmin = onCall(async (request) => {
  requireOwner(request);
  const firstName = String(request.data?.firstName || '').trim().slice(0, 40);
  const lastName = String(request.data?.lastName || '').trim().slice(0, 40);
  const prefix = String(request.data?.emailPrefix || '').trim().toLowerCase();
  const password = String(request.data?.password || '');
  const jobTitle = String(request.data?.jobTitle || '').trim().slice(0, 60);
  const sections = cleanSections(request.data?.sections);
  if (!firstName || !lastName) throw new HttpsError('invalid-argument', 'أدخل الاسم الأول والاسم الثاني');
  if (!/^[a-z0-9._-]{2,40}$/.test(prefix)) throw new HttpsError('invalid-argument', 'الجزء قبل @ حروف إنجليزية صغيرة وأرقام و . _ - فقط (2 إلى 40)');
  if (password.length < 8) throw new HttpsError('invalid-argument', 'كلمة المرور لا تقل عن 8 أحرف');
  if (!sections.length) throw new HttpsError('invalid-argument', 'اختر قسمًا واحدًا على الأقل');

  // أمان: ما ينفعش ننشئ موظف قبل ما قواعد Firestore الجديدة تتنشر (وإلا يبقى أدمن كامل من المتصفح)
  const st = await liveRulesStatus();
  if (!st.ok) {
    throw new HttpsError('failed-precondition', st.readable
      ? 'لازم تنشر قواعد Firestore الجديدة أولًا (زر «نشر القواعد» في صفحة فريق الإدارة) قبل إنشاء حساب بصلاحيات محدودة.'
      : 'تعذر التأكد من قواعد Firestore المنشورة (' + (st.error || '') + '). انشرها من زر «نشر القواعد» أولًا.');
  }

  const email = prefix + DOMAIN;
  const fullName = `${firstName} ${lastName}`;
  let record;
  try {
    record = await admin.auth().createUser({ email, password, displayName: fullName, emailVerified: true });
  } catch (e) {
    if (e?.code === 'auth/email-already-exists') throw new HttpsError('already-exists', 'البريد ده مستخدم بالفعل');
    throw new HttpsError('internal', 'تعذر إنشاء حساب الدخول: ' + (e?.message || 'خطأ غير معروف'));
  }
  await admin.auth().setCustomUserClaims(record.uid, { staff: true });
  await db.collection('users').doc(record.uid).set({
    id: record.uid, uid: record.uid, fullName, firstName, lastName, email,
    role: 'admin', isAdmin: true, isStaff: true, staffSections: sections, jobTitle,
    status: 'active', isProfileApproved: true, needsProfileCompletion: false,
    createdAt: new Date().toISOString(), createdBy: request.auth.uid,
  });
  await log(request, 'create_staff_admin', { uid: record.uid, name: fullName }, `إنشاء أدمن بصلاحيات محدودة (${jobTitle || 'بدون منصب'}): ${sections.join(', ')}`);
  return { ok: true, uid: record.uid, email };
});

exports.listStaffAdmins = onCall(async (request) => {
  requireOwner(request);
  const snap = await db.collection('users').where('isStaff', '==', true).get();
  const staff = snap.docs.map((d) => {
    const x = d.data() || {};
    return { uid: d.id, fullName: x.fullName || '', firstName: x.firstName || '', lastName: x.lastName || '', email: x.email || '',
      jobTitle: x.jobTitle || '', staffSections: x.staffSections || [], status: x.status || 'active', createdAt: x.createdAt || '' };
  });
  const st = await liveRulesStatus();
  return { staff, rulesPublished: st.ok, rulesReadable: st.readable, sections: Object.entries(SECTIONS).map(([key, s]) => ({ key, label: s.label })) };
});

exports.updateStaffAdmin = onCall(async (request) => {
  requireOwner(request);
  const uid = optionalId(request.data?.uid, 'uid');
  if (!uid) throw new HttpsError('invalid-argument', 'الحساب مطلوب');
  const ref = db.collection('users').doc(uid);
  const snap = await ref.get();
  if (!snap.exists || snap.data()?.isStaff !== true) throw new HttpsError('not-found', 'ده مش حساب موظف');
  const patch = {};
  const notes = [];
  if (request.data?.sections !== undefined) {
    const sections = cleanSections(request.data.sections);
    if (!sections.length) throw new HttpsError('invalid-argument', 'اختر قسمًا واحدًا على الأقل');
    patch.staffSections = sections; notes.push('الأقسام: ' + sections.join(', '));
  }
  if (request.data?.jobTitle !== undefined) { patch.jobTitle = String(request.data.jobTitle).trim().slice(0, 60); notes.push('المنصب'); }
  if (request.data?.firstName !== undefined || request.data?.lastName !== undefined) {
    const fn = String(request.data.firstName ?? snap.data().firstName ?? '').trim().slice(0, 40);
    const ln = String(request.data.lastName ?? snap.data().lastName ?? '').trim().slice(0, 40);
    if (!fn || !ln) throw new HttpsError('invalid-argument', 'الاسم الأول والثاني مطلوبين');
    patch.firstName = fn; patch.lastName = ln; patch.fullName = `${fn} ${ln}`;
    await admin.auth().updateUser(uid, { displayName: patch.fullName });
  }
  if (request.data?.disabled !== undefined) {
    const disabled = request.data.disabled === true;
    patch.status = disabled ? 'disabled' : 'active';
    await admin.auth().updateUser(uid, { disabled });
    if (disabled) await admin.auth().revokeRefreshTokens(uid);
    notes.push(disabled ? 'إيقاف الحساب' : 'تفعيل الحساب');
  }
  if (request.data?.password) {
    const pw = String(request.data.password);
    if (pw.length < 8) throw new HttpsError('invalid-argument', 'كلمة المرور لا تقل عن 8 أحرف');
    await admin.auth().updateUser(uid, { password: pw });
    await admin.auth().revokeRefreshTokens(uid);
    notes.push('تغيير كلمة المرور');
  }
  if (Object.keys(patch).length) await ref.set(patch, { merge: true });
  await log(request, 'update_staff_admin', { uid, name: snap.data().fullName }, 'تعديل أدمن محدود: ' + (notes.join(' | ') || '—'));
  return { ok: true };
});

exports.deleteStaffAdmin = onCall(async (request) => {
  requireOwner(request);
  const uid = optionalId(request.data?.uid, 'uid');
  const ref = db.collection('users').doc(uid);
  const snap = await ref.get();
  if (!uid || !snap.exists || snap.data()?.isStaff !== true) throw new HttpsError('not-found', 'ده مش حساب موظف');
  try { await admin.auth().deleteUser(uid); } catch (e) { if (e?.code !== 'auth/user-not-found') throw new HttpsError('internal', 'تعذر حذف حساب الدخول'); }
  await ref.delete();
  await log(request, 'delete_staff_admin', { uid, name: snap.data().fullName }, 'حذف حساب أدمن محدود');
  return { ok: true };
});

// ===== كل حسابات الأدمن (الكاملة والمحدودة): عرض وتعديل وإيقاف وحظر وحذف (للمالك فقط) =====
const isMasterRecord = (uid, email) => isMaster(uid, email);

exports.listAllAdmins = onCall(async (request) => {
  requireOwner(request);
  const snap = await db.collection('users').where('isAdmin', '==', true).get();
  const admins = snap.docs.map((d) => {
    const x = d.data() || {};
    return { uid: d.id, fullName: x.fullName || '', email: x.email || '', jobTitle: x.jobTitle || '',
      isStaff: x.isStaff === true, status: x.status || 'active', owner: isMasterRecord(d.id, x.email),
      staffSections: x.staffSections || [], createdAt: x.createdAt || '' };
  });
  // الماستر قد لا يكون له مستند isAdmin: نضيفه من Auth لو غير موجود
  for (const em of MASTER_EMAILS) {
    try {
      const rec = await admin.auth().getUserByEmail(em);
      if (!admins.some((a) => a.uid === rec.uid)) {
        const x = (await db.collection('users').doc(rec.uid).get()).data() || {};
        admins.push({ uid: rec.uid, fullName: x.fullName || rec.displayName || em, email: em, jobTitle: x.jobTitle || 'المالك',
          isStaff: false, status: 'active', owner: true, staffSections: [], createdAt: x.createdAt || '' });
      }
    } catch (_) {}
  }
  return { admins: admins.filter((a) => !a.isStaff) };
});

/** إجراء على حساب أدمن: disable | enable | ban | unban | edit | revoke (سحب صلاحية الأدمن) */
exports.updateAdminAccount = onCall(async (request) => {
  requireOwner(request);
  const uid = optionalId(request.data?.uid, 'uid');
  const action = String(request.data?.action || '').trim();
  if (!uid) throw new HttpsError('invalid-argument', 'الحساب مطلوب');
  const ref = db.collection('users').doc(uid);
  const snap = await ref.get();
  const u = snap.data() || {};
  let authEmail = u.email || '';
  try { authEmail = (await admin.auth().getUser(uid)).email || authEmail; } catch (_) {}
  if (isMasterRecord(uid, authEmail)) throw new HttpsError('permission-denied', 'حساب المالك محمي: لا يمكن إيقافه أو حظره أو حذفه أو تعديله من هنا');
  if (uid === request.auth.uid) throw new HttpsError('permission-denied', 'لا يمكنك تنفيذ ذلك على حسابك');
  // WEB-20: التفعيل (grant) بيشتغل على أي حساب مستخدم، والباقي على حسابات الأدمن بس
  if (action !== 'grant' && (!snap.exists || u.isAdmin !== true)) throw new HttpsError('not-found', 'ده مش حساب أدمن');
  if (action === 'grant' && !snap.exists) throw new HttpsError('not-found', 'الحساب غير موجود');
  const name = u.fullName || authEmail;
  if (action === 'disable' || action === 'ban') {
    await admin.auth().updateUser(uid, { disabled: true });
    await admin.auth().revokeRefreshTokens(uid);
    await ref.set({ status: action === 'ban' ? 'banned' : 'disabled' }, { merge: true });
    await log(request, action === 'ban' ? 'ban_admin' : 'disable_admin', { uid, name }, action === 'ban' ? 'حظر حساب أدمن' : 'إيقاف حساب أدمن');
  } else if (action === 'enable' || action === 'unban') {
    await admin.auth().updateUser(uid, { disabled: false });
    await ref.set({ status: 'active' }, { merge: true });
    await log(request, 'enable_admin', { uid, name }, 'إعادة تفعيل حساب أدمن');
  } else if (action === 'edit') {
    const patch = {};
    if (request.data?.fullName !== undefined) { patch.fullName = String(request.data.fullName).trim().slice(0, 80); await admin.auth().updateUser(uid, { displayName: patch.fullName }); }
    if (request.data?.jobTitle !== undefined) patch.jobTitle = String(request.data.jobTitle).trim().slice(0, 60);
    if (request.data?.password) {
      const pw = String(request.data.password);
      if (pw.length < 8) throw new HttpsError('invalid-argument', 'كلمة المرور لا تقل عن 8 أحرف');
      await admin.auth().updateUser(uid, { password: pw });
      await admin.auth().revokeRefreshTokens(uid);
    }
    if (Object.keys(patch).length) await ref.set(patch, { merge: true });
    await log(request, 'edit_admin', { uid, name }, 'تعديل بيانات حساب أدمن');
  } else if (action === 'grant') {
    // WEB-20: تفعيل رتبة أدمن من السيرفر بس — الحقول + الـclaim + إبطال التوكن
    const perms = Array.isArray(request.data?.adminPermissions)
      ? Array.from(new Set(request.data.adminPermissions.map(String).filter((x) => SECTIONS[x])))
      : [];
    const claims = (await admin.auth().getUser(uid)).customClaims || {};
    await admin.auth().setCustomUserClaims(uid, { ...claims, admin: true });
    await ref.set({
      isAdmin: true,
      role: 'admin',
      // N10: المصدر المعتمد للصلاحيات هو staffSections (القواعد بتقراه)؛ adminPermissions للواجهة القديمة بس
      staffSections: perms,
      adminPermissions: perms,
      adminGrantedAt: new Date().toISOString(),
      adminGrantedBy: request.auth.uid,
      status: 'active',
    }, { merge: true });
    await admin.auth().revokeRefreshTokens(uid);
    await log(request, 'grant_admin', { uid, name }, `تفعيل رتبة أدمن بصلاحيات: ${perms.join(', ') || 'بدون'}`);
  } else if (action === 'revoke') {
    const claims = (await admin.auth().getUser(uid)).customClaims || {};
    // WEB-22: admin:false صريح بدل مسح الـclaim — عشان القواعد تشوف الرفض فورًا
    delete claims.staff;
    claims.admin = false;
    await admin.auth().setCustomUserClaims(uid, claims);
    await ref.set({ isAdmin: false, isStaff: false, staffSections: FV.delete(), adminPermissions: FV.delete(), role: u.role === 'admin' ? 'mustafhem' : (u.role || 'mustafhem') }, { merge: true });
    await admin.auth().revokeRefreshTokens(uid);
    await log(request, 'revoke_admin', { uid, name }, 'سحب صلاحية الأدمن (الحساب يبقى مستخدم عادي)');
  } else {
    throw new HttpsError('invalid-argument', 'إجراء غير معروف');
  }
  return { ok: true };
});

exports.deleteAdminAccount = onCall(async (request) => {
  requireOwner(request);
  const uid = optionalId(request.data?.uid, 'uid');
  const ref = db.collection('users').doc(uid);
  const snap = await ref.get();
  const u = snap.data() || {};
  let authEmail = u.email || '';
  try { authEmail = (await admin.auth().getUser(uid)).email || authEmail; } catch (_) {}
  if (isMasterRecord(uid, authEmail)) throw new HttpsError('permission-denied', 'حساب المالك محمي ولا يمكن حذفه');
  if (!uid || uid === request.auth.uid || !snap.exists || u.isAdmin !== true) throw new HttpsError('not-found', 'ده مش حساب أدمن قابل للحذف');
  try { await admin.auth().deleteUser(uid); } catch (e) { if (e?.code !== 'auth/user-not-found') throw new HttpsError('internal', 'تعذر حذف حساب الدخول'); }
  await ref.delete();
  await log(request, 'delete_admin', { uid, name: u.fullName }, 'حذف حساب أدمن');
  return { ok: true };
});
