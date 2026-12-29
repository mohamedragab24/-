/**
 * المجموعات (Groups): الرقم التعريفي، الدعوات، الأعضاء، المحتوى، الجلسات، الفوترة الأسبوعية، التجميد والحذف.
 * كل الكتابة الحساسة هنا (Admin SDK) — القواعد تمنع العميل من الكتابة المباشرة.
 */
const { onCall, HttpsError } = require('./shim').https;
const { onDocumentCreated } = require('./shim').firestore;
const { onSchedule } = require('./shim').scheduler;
const admin = require('firebase-admin');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { presignedUrl, deleteObject } = require('./r2');
const plans = require('./group-plans')._plans; // تسعيرة المجموعات (اشتراك شهري)

const db = admin.firestore();
const FV = admin.firestore.FieldValue;
const TS = admin.firestore.Timestamp;
const R2_SECRETS = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET'];

const PRICE_PER_GB_WEEK = 5;       // جنيه / جيجا / أسبوع
const PRICE_PER_STUDENT_WEEK = 10; // جنيه / مستفهم / أسبوع
const MIN_PREPAID = 100;           // أقل رصيد لإضافة طلاب بعد رفع محتوى
const FREEZE_AFTER_HOURS = 48;
// SHR-31: مفيش رقم احتفاظ ثابت في الكود — بيُقرأ من settings/groupPricing.retentionDays (group-plans.js)
const GROUP_PRICING_DEFAULTS = { retentionDays: 30 };
const GB = 1024 * 1024 * 1024;
const CONTENT_KINDS = ['videos', 'files', 'quizzes'];
const TZ = 'Africa/Cairo';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const reqUid = (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  return uid;
};

// ---------------------------------------------------------------- الرقم التعريفي
const ID_CHARS = '0123456789abcdefghijklmnopqrstuvwxyz';
const randomPublicId = () => Array.from({ length: 8 }, () => ID_CHARS[crypto.randomInt(ID_CHARS.length)]).join('');

async function ensurePublicIdFor(uid) {
  return db.runTransaction(async (t) => {
    const userRef = db.collection('users').doc(uid);
    const userSnap = await t.get(userRef);
    const existing = userSnap.exists ? userSnap.data()?.publicId : null;
    if (existing) return String(existing);
    const candidates = Array.from({ length: 6 }, randomPublicId);
    const refs = candidates.map((c) => db.collection('publicIds').doc(c));
    const snaps = await Promise.all(refs.map((r) => t.get(r)));
    const idx = snaps.findIndex((s) => !s.exists);
    if (idx < 0) throw new HttpsError('aborted', 'تعذر توليد رقم تعريفي، حاول مرة أخرى');
    t.set(refs[idx], { uid, createdAt: FV.serverTimestamp() });
    t.set(userRef, { publicId: candidates[idx] }, { merge: true });
    return candidates[idx];
  });
}

exports.ensurePublicId = onCall(async (request) => {
  const uid = reqUid(request);
  return { publicId: await ensurePublicIdFor(uid) };
});

exports.assignPublicIdOnSignup = onDocumentCreated('users/{uid}', async (event) => {
  if (event.data?.data()?.publicId) return;
  await ensurePublicIdFor(event.params.uid);
});

/** للأدمن: توليد رقم تعريفي لكل من لا يملكه. */
exports.backfillPublicIds = onCall({ timeoutSeconds: 540 }, async (request) => {
  const uid = reqUid(request);
  const me = (await db.collection('users').doc(uid).get()).data() || {};
  if (!(me.isAdmin === true || me.role === 'admin')) throw new HttpsError('permission-denied', 'للأدمن فقط');
  const users = await db.collection('users').get();
  let n = 0;
  for (const u of users.docs) {
    if (u.data()?.publicId) continue;
    try { await ensurePublicIdFor(u.id); n++; } catch (e) { console.error('backfill', u.id, e); }
  }
  return { ok: true, assigned: n };
});

// ---------------------------------------------------------------- مساعدات
async function isAdminUid(uid) {
  const p = (await db.collection('users').doc(uid).get()).data() || {};
  return p.isAdmin === true || p.role === 'admin';
}

async function loadOwnedGroup(uid, groupId, { requireActive = true } = {}) {
  const id = String(groupId || '').trim();
  if (!id) throw new HttpsError('invalid-argument', 'معرف المجموعة غير صحيح');
  const ref = db.collection('groups').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'المجموعة غير موجودة');
  const g = snap.data() || {};
  if (g.ownerUid !== uid && !(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'هذه المجموعة ليست مجموعتك');
  if (requireActive && g.status === 'frozen') throw new HttpsError('failed-precondition', 'المجموعة مجمّدة بسبب رسوم غير مدفوعة');
  return { ref, g, id };
}

const EDITOR_PERMS = ['uploadVideos', 'uploadFiles', 'createQuizzes', 'manageSessions', 'addStudents'];

/**
 * بديل loadOwnedGroup للإجراءات التي يسمح بها صاحب المجموعة أو المحرر الذي عنده الصلاحية [perm].
 * (الأدمن مسموح له دائمًا كما في loadOwnedGroup.)
 */
async function loadManageableGroup(uid, groupId, perm, { requireActive = true } = {}) {
  const id = String(groupId || '').trim();
  if (!id) throw new HttpsError('invalid-argument', 'معرف المجموعة غير صحيح');
  const ref = db.collection('groups').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'المجموعة غير موجودة');
  const g = snap.data() || {};
  let allowed = g.ownerUid === uid || (await isAdminUid(uid));
  if (!allowed && perm) {
    const m = (await ref.collection('members').doc(uid).get()).data() || {};
    allowed = m.role === 'editor' && !!m.permissions && m.permissions[perm] === true;
  }
  if (!allowed) throw new HttpsError('permission-denied', 'ليست لديك صلاحية لهذا الإجراء في المجموعة');
  if (requireActive && g.status === 'frozen') throw new HttpsError('failed-precondition', 'المجموعة مجمّدة بسبب رسوم غير مدفوعة');
  return { ref, g, id };
}

async function walletBalance(uid) {
  const wallet = await db.collection('wallets').doc(uid).get();
  if (wallet.exists && Number.isFinite(Number(wallet.data()?.balance))) return round2(wallet.data().balance);
  const snap = await db.collection('users').doc(uid).collection('transactions').get();
  let b = 0;
  snap.forEach((d) => {
    const tx = d.data() || {};
    const amount = Number(tx.amount || 0);
    if (tx.status === 'rejected' || tx.status === 'pending' || tx.status === 'cancelled') return;
    if (tx.type === 'deposit' || tx.type === 'earning' || tx.type === 'refund') b += amount;
    else b -= amount;
  });
  return round2(b);
}

async function chargeWallet(uid, amount, description, extra = {}) {
  const walletRef = db.collection('wallets').doc(uid);
  const txRef = db.collection('users').doc(uid).collection('transactions').doc();
  const value = round2(amount);
  await db.runTransaction(async (t) => {
    const wallet = await t.get(walletRef);
    const current = Number(wallet.data()?.balance || 0);
    if (current < value) throw new HttpsError('failed-precondition', 'رصيد المحفظة غير كافٍ');
    const next = round2(current - value);
    t.set(walletRef, { balance: next, updatedAt: FV.serverTimestamp() }, { merge: true });
    t.set(txRef, { type: 'group_fee', amount: value, status: 'completed', description, timestamp: FV.serverTimestamp(), balanceAfter: next, ...extra });
  });
}

/** push لأجهزة المستخدم (FCM). أي فشل لا يوقف العملية. */
async function pushToUser(uid, title, body, extra = {}) {
  try {
    const toks = await db.collection('users').doc(uid).collection('fcmTokens').get();
    const tokens = [...new Set(toks.docs.map((d) => d.data()?.token).filter(Boolean))];
    if (!tokens.length) return;
    const data = Object.fromEntries(Object.entries(extra || {}).map(([k, v]) => [k, String(v ?? '')]));
    const res = await admin.messaging().sendEachForMulticast({
      tokens, notification: { title, body },
      android: { priority: 'high', notification: { sound: 'default' } },
      apns: { payload: { aps: { sound: 'default' } } }, data,
    });
    await Promise.all(res.responses.map(async (r, i) => {
      if (r.success) return;
      if (['messaging/registration-token-not-registered', 'messaging/invalid-registration-token'].includes(r.error?.code)) {
        const d = toks.docs.find((x) => x.data()?.token === tokens[i]);
        if (d) await d.ref.delete().catch(() => {});
      }
    }));
  } catch (e) { console.error('push failed', e?.message || e); }
}

// إشعار داخل التطبيق (subcollection للتطبيق + collection مسطّح للموقع) + push
async function notify(uid, title, body, extra = {}, docId) {
  let nid = '';
  try {
    const col = db.collection('users').doc(uid).collection('notifications');
    const id = docId || col.doc().id;
    const data = { title, body, read: false, createdAt: FV.serverTimestamp(), ...extra };
    await col.doc(id).set(data, { merge: true });
    await db.collection('notifications').doc(`${uid}_${id}`).set({ ...data, userId: uid }, { merge: true });
    nid = id;
  } catch (e) { console.error('notify failed', e); }
  // نفس معرّف الإشعار في الـ push، عشان التطبيق ما يكرّرش النسخة (يكتب بنفس الـ id)
  await pushToUser(uid, title, body, { ...extra, ...(nid ? { notificationId: nid } : {}) });
}

async function collectR2Keys(groupRef) {
  const keys = [];
  for (const col of ['videos', 'files', 'recordings']) {
    const s = await groupRef.collection(col).get();
    s.forEach((d) => { const k = d.data()?.r2Key; if (k) keys.push(String(k)); });
  }
  return keys;
}

/** حذف نهائي: ملفات R2 + كل المستندات + عضويات الطلاب + الدعوات. */
async function purgeGroup(groupId) {
  const ref = db.collection('groups').doc(groupId);
  const keys = await collectR2Keys(ref).catch(() => []);
  for (const k of keys) { try { await deleteObject(k); } catch (e) { console.error('r2 delete', k, e); } }
  const members = await ref.collection('members').get();
  for (const m of members.docs) {
    try { await db.collection('users').doc(m.id).collection('groupMemberships').doc(groupId).delete(); } catch (_) {}
  }
  const invites = await db.collection('groupInvites').where('groupId', '==', groupId).get();
  for (const i of invites.docs) { try { await i.ref.delete(); } catch (_) {} }
  try {
    const lr = await db.collection('lectureRecordings').where('groupId', '==', groupId).get();
    for (const l of lr.docs) { try { await l.ref.delete(); } catch (_) {} }
  } catch (_) {}
  await db.recursiveDelete(ref);
}

// ---------------------------------------------------------------- المجموعات
exports.createGroup = onCall(async (request) => {
  const uid = reqUid(request);
  const me = (await db.collection('users').doc(uid).get()).data() || {};
  await require('./identity')._requireVerifiedIdentity(uid, 'create_group', me);
  if (!(me.role === 'mufhem' || me.mode === 'mofahhem' || me.isAdmin === true || me.role === 'admin')) throw new HttpsError('permission-denied', 'إنشاء المجموعات للمُفهمين فقط');
  const name = String(request.data?.name || '').trim();
  const description = String(request.data?.description || '').trim().slice(0, 500);
  if (name.length < 3 || name.length > 80) throw new HttpsError('invalid-argument', 'اسم المجموعة من 3 إلى 80 حرفًا');
  const ref = db.collection('groups').doc();
  const res = await plans.createGroupWithSubscription(uid, ref, {
    name, description, ownerUid: uid, ownerName: String(me.name || me.fullName || ''),
    status: 'active', memberCount: 0, storageBytes: 0, contentCount: 0,
    category: String(request.data?.category || '').slice(0, 80), categorySub: String(request.data?.categorySub || '').slice(0, 80),
    categoryOpt: String(request.data?.categoryOpt || '').slice(0, 80), categoryCustom: String(request.data?.categoryCustom || '').slice(0, 80),
    createdAt: FV.serverTimestamp(),
  }, String(request.data?.planId || ''), { autoRenew: request.data?.autoRenew === true, renewPlanId: String(request.data?.renewPlanId || request.data?.planId || '') });
  return { ok: true, groupId: ref.id, trial: res.kind === 'trial', charged: res.amount, subscription: res.sub };
});

/** تعيين/تعديل/إلغاء محرر — لصاحب المجموعة فقط. data: { groupId, uid, editor: bool, permissions: {...} } */
exports.setGroupEditor = onCall(async (request) => {
  const uid = reqUid(request);
  const { ref, g, id } = await loadOwnedGroup(uid, request.data?.groupId); // صاحب المجموعة فقط
  const memberUid = String(request.data?.uid || '').trim();
  if (!memberUid) throw new HttpsError('invalid-argument', 'الطالب غير محدد');
  const mRef = ref.collection('members').doc(memberUid);
  const m = await mRef.get();
  if (!m.exists) throw new HttpsError('not-found', 'هذا الشخص ليس عضوًا في المجموعة');

  if (request.data?.editor === true) {
    const input = request.data?.permissions || {};
    const permissions = Object.fromEntries(EDITOR_PERMS.map((k) => [k, input[k] === true]));
    await mRef.update({ role: 'editor', permissions, editorSince: FV.serverTimestamp() });
    await notify(memberUid, 'تم تعيينك محررًا', `عيّنك المُفهم محررًا في مجموعة «${g.name}»`, { type: 'group_editor', groupId: id });
  } else {
    await mRef.update({ role: 'student', permissions: FV.delete(), editorSince: FV.delete() });
  }
  return { ok: true };
});

exports.sendGroupInvite = onCall(async (request) => {
  const uid = reqUid(request);
  const { ref, g, id } = await loadManageableGroup(uid, request.data?.groupId, 'addStudents');
  const publicId = String(request.data?.publicId || '').trim().toLowerCase();
  if (!/^[0-9a-z]{8}$/.test(publicId)) throw new HttpsError('invalid-argument', 'الرقم التعريفي يتكون من 8 أرقام/حروف إنجليزية');
  const idSnap = await db.collection('publicIds').doc(publicId).get();
  if (!idSnap.exists) throw new HttpsError('not-found', 'لا يوجد مستخدم بهذا الرقم التعريفي');
  const toUid = String(idSnap.data().uid);
  if (toUid === g.ownerUid) throw new HttpsError('invalid-argument', 'لا يمكنك دعوة نفسك');
  if ((await ref.collection('members').doc(toUid).get()).exists) throw new HttpsError('already-exists', 'الطالب عضو بالفعل');

  // حدود الشريحة (عدد الطلاب) وحالة الاشتراك
  plans.assertCanAddStudents(g, await plans.getPricing());
  const toUser = (await db.collection('users').doc(toUid).get()).data() || {};
  const inviteRef = db.collection('groupInvites').doc(`${id}_${toUid}`);
  await inviteRef.set({
    groupId: id, groupName: g.name, ownerUid: g.ownerUid, ownerName: g.ownerName || '',
    toUid, toPublicId: publicId, toName: String(toUser.name || toUser.fullName || ''),
    status: 'pending', createdAt: FV.serverTimestamp(),
  });
  await notify(toUid, 'دعوة للانضمام إلى مجموعة', `${g.ownerName || 'مُفهم'} يدعوك للانضمام إلى مجموعة «${g.name}»`, { type: 'group_invite', groupId: id }, `ginvite_${id}`);
  return { ok: true, toName: String(toUser.name || toUser.fullName || '') };
});

exports.respondGroupInvite = onCall(async (request) => {
  const uid = reqUid(request);
  const inviteId = String(request.data?.inviteId || '').trim();
  const accept = request.data?.accept === true;
  const inviteRef = db.collection('groupInvites').doc(inviteId);
  const invite = await inviteRef.get();
  if (!invite.exists) throw new HttpsError('not-found', 'الدعوة غير موجودة');
  const inv = invite.data();
  if (inv.toUid !== uid) throw new HttpsError('permission-denied', 'هذه الدعوة ليست لك');
  if (inv.status !== 'pending') throw new HttpsError('failed-precondition', 'تم الرد على هذه الدعوة من قبل');
  if (!accept) { await inviteRef.update({ status: 'declined', respondedAt: FV.serverTimestamp() }); return { ok: true, joined: false }; }

  const groupRef = db.collection('groups').doc(inv.groupId);
  const me = (await db.collection('users').doc(uid).get()).data() || {};
  const pricing = await plans.getPricing();
  await db.runTransaction(async (t) => {
    const gs = await t.get(groupRef);
    if (!gs.exists) throw new HttpsError('not-found', 'المجموعة لم تعد موجودة');
    if (gs.data().status === 'frozen') throw new HttpsError('failed-precondition', 'المجموعة متوقفة مؤقتًا');
    plans.assertCanAddStudents(gs.data(), pricing);
    const memberRef = groupRef.collection('members').doc(uid);
    const ms = await t.get(memberRef);
    if (!ms.exists) {
      t.set(memberRef, { uid, name: String(me.name || me.fullName || ''), publicId: String(me.publicId || inv.toPublicId || ''), joinedAt: FV.serverTimestamp() });
      t.update(groupRef, { memberCount: FV.increment(1) });
    }
    t.set(db.collection('users').doc(uid).collection('groupMemberships').doc(inv.groupId), { groupId: inv.groupId, groupName: inv.groupName, ownerUid: inv.ownerUid, joinedAt: FV.serverTimestamp() });
    t.update(inviteRef, { status: 'accepted', respondedAt: FV.serverTimestamp() });
  });
  await notify(inv.ownerUid, 'انضم طالب إلى مجموعتك', `${String(me.name || me.fullName || 'طالب')} انضم إلى «${inv.groupName}»`, { type: 'group_joined', groupId: inv.groupId });
  return { ok: true, joined: true, groupId: inv.groupId };
});

exports.removeGroupMember = onCall(async (request) => {
  const uid = reqUid(request);
  const { ref, id } = await loadOwnedGroup(uid, request.data?.groupId, { requireActive: false });
  const memberUid = String(request.data?.uid || '').trim();
  if (!memberUid) throw new HttpsError('invalid-argument', 'الطالب غير محدد');
  await db.runTransaction(async (t) => {
    const memberRef = ref.collection('members').doc(memberUid);
    const ms = await t.get(memberRef);
    if (ms.exists) { t.delete(memberRef); t.update(ref, { memberCount: FV.increment(-1) }); }
    t.delete(db.collection('users').doc(memberUid).collection('groupMemberships').doc(id));
    t.delete(db.collection('groupInvites').doc(`${id}_${memberUid}`));
  });
  return { ok: true };
});

/** إنهاء المجموعة وحذفها نهائيًا. يتطلب تسجيل دخول حديث (خلال 5 دقائق) للتأكد أن الحساب حساب صاحبه. */
exports.deleteGroup = onCall({ secrets: R2_SECRETS, timeoutSeconds: 540 }, async (request) => {
  const uid = reqUid(request);
  const { id, g } = await loadOwnedGroup(uid, request.data?.groupId, { requireActive: false });
  const authTime = Number(request.auth?.token?.auth_time || 0);
  if (!authTime || Date.now() / 1000 - authTime > 300) {
    throw new HttpsError('failed-precondition', 'REAUTH_REQUIRED');
  }
  if (String(request.data?.confirmName || '').trim() !== String(g.name || '')) {
    throw new HttpsError('invalid-argument', 'اكتب اسم المجموعة بالضبط لتأكيد الحذف');
  }
  await purgeGroup(id);
  await plans.logEvent('delete', id, g, { actorUid: uid, details: 'حذف من المالك' });
  return { ok: true };
});

// ---------------------------------------------------------------- المحتوى
exports.registerGroupContent = onCall(async (request) => {
  const uid = reqUid(request);
  const kind = String(request.data?.kind || '');
  if (!['videos', 'files'].includes(kind)) throw new HttpsError('invalid-argument', 'نوع المحتوى غير صحيح');
  const { ref, id, g } = await loadManageableGroup(uid, request.data?.groupId, kind === 'videos' ? 'uploadVideos' : 'uploadFiles');
  const title = String(request.data?.title || '').trim().slice(0, 120);
  const r2Key = String(request.data?.r2Key || '').trim();
  const size = Math.max(0, Math.floor(Number(request.data?.size || 0)));
  if (!title) throw new HttpsError('invalid-argument', 'اكتب عنوانًا للمحتوى');
  plans.assertCanAddBytes(g, await plans.getPricing(), size);
  if (!r2Key.startsWith(`groups/${id}/`) || r2Key.includes('..')) throw new HttpsError('invalid-argument', 'مسار الملف غير صحيح');
  const doc = ref.collection(kind).doc();
  await db.runTransaction(async (t) => {
    t.set(doc, { title, r2Key, size, contentType: String(request.data?.contentType || ''), createdAt: FV.serverTimestamp(), order: Date.now() });
    t.update(ref, { storageBytes: FV.increment(size), contentCount: FV.increment(1) });
  });
  return { ok: true, id: doc.id };
});

exports.createGroupQuiz = onCall(async (request) => {
  const uid = reqUid(request);
  const { ref } = await loadManageableGroup(uid, request.data?.groupId, 'createQuizzes');
  const title = String(request.data?.title || '').trim().slice(0, 120);
  const questions = Array.isArray(request.data?.questions) ? request.data.questions : [];
  if (!title || questions.length < 1 || questions.length > 100) throw new HttpsError('invalid-argument', 'الاختبار يحتاج عنوانًا وسؤالًا واحدًا على الأقل');
  const clean = questions.map((q, i) => {
    const type = q?.type === 'essay' ? 'essay' : 'mcq';
    const text = String(q?.text || '').trim().slice(0, 1000);
    if (!text) throw new HttpsError('invalid-argument', `السؤال ${i + 1} فارغ`);
    const points = Math.max(1, Math.min(100, Number(q?.points) || 1));
    if (type === 'essay') return { type, text, points };
    const options = (Array.isArray(q?.options) ? q.options : []).map((o) => String(o || '').trim().slice(0, 300)).filter(Boolean);
    const correct = Number(q?.correct);
    if (options.length < 2 || !Number.isInteger(correct) || correct < 0 || correct >= options.length) throw new HttpsError('invalid-argument', `السؤال ${i + 1}: اختيارات أو إجابة صحيحة غير صحيحة`);
    return { type, text, options, correct, points };
  });
  const doc = ref.collection('quizzes').doc();
  await db.runTransaction(async (t) => {
    t.set(doc, { title, questions: clean, questionCount: clean.length, hasEssay: clean.some((q) => q.type === 'essay'), createdAt: FV.serverTimestamp(), order: Date.now() });
    t.update(ref, { contentCount: FV.increment(1) });
  });
  return { ok: true, id: doc.id };
});

exports.deleteGroupContent = onCall({ secrets: R2_SECRETS }, async (request) => {
  const uid = reqUid(request);
  const { ref } = await loadOwnedGroup(uid, request.data?.groupId);
  const kind = String(request.data?.kind || '');
  if (![...CONTENT_KINDS, 'recordings'].includes(kind)) throw new HttpsError('invalid-argument', 'نوع المحتوى غير صحيح');
  const docRef = ref.collection(kind).doc(String(request.data?.id || ''));
  const snap = await docRef.get();
  if (!snap.exists) throw new HttpsError('not-found', 'المحتوى غير موجود');
  const d = snap.data() || {};
  if (d.r2Key) { try { await deleteObject(String(d.r2Key)); } catch (e) { console.error('r2 delete', e); } }
  await docRef.delete();
  if (kind === 'recordings') { try { await db.collection('lectureRecordings').doc(String(request.data?.id || '')).delete(); } catch (_) {} }
  await ref.update({ storageBytes: FV.increment(-Number(d.size || 0)), contentCount: FV.increment(-1) });
  return { ok: true };
});

/** رابط مشاهدة مؤقت — للتطبيق فقط. المنصة (الويب) لا تستدعيه. */
exports.getGroupMediaUrl = onCall({ secrets: R2_SECRETS }, async (request) => {
  const uid = reqUid(request);
  const groupId = String(request.data?.groupId || '').trim();
  const kind = String(request.data?.kind || '');
  if (!['videos', 'files', 'recordings'].includes(kind)) throw new HttpsError('invalid-argument', 'نوع المحتوى غير صحيح');
  const gs = await db.collection('groups').doc(groupId).get();
  if (!gs.exists) throw new HttpsError('not-found', 'المجموعة غير موجودة');
  const g = gs.data();
  if (g.status !== 'active') throw new HttpsError('failed-precondition', 'المجموعة متوقفة مؤقتًا');
  const isOwner = g.ownerUid === uid;
  if (!isOwner && !(await isAdminUid(uid))) {
    const m = await gs.ref.collection('members').doc(uid).get();
    if (!m.exists) throw new HttpsError('permission-denied', 'لست عضوًا في هذه المجموعة');
  }
  const item = await gs.ref.collection(kind).doc(String(request.data?.id || '')).get();
  if (!item.exists || !item.data()?.r2Key) throw new HttpsError('not-found', 'المحتوى غير موجود');
  const signed = presignedUrl({ method: 'GET', key: String(item.data().r2Key), expiresSeconds: 600 });
  const me = (await db.collection('users').doc(uid).get()).data() || {};
  return { ...signed, watermark: { uid, name: String(me.name || me.fullName || ''), publicId: String(me.publicId || '') } };
});

/** تصحيح تلقائي للاختياري؛ المقالي يبقى "بانتظار مراجعة المُفهم". يستدعيه التطبيق. */
exports.submitGroupQuiz = onCall(async (request) => {
  const uid = reqUid(request);
  const groupId = String(request.data?.groupId || '').trim();
  const quizId = String(request.data?.quizId || '').trim();
  const gs = await db.collection('groups').doc(groupId).get();
  if (!gs.exists || gs.data().status !== 'active') throw new HttpsError('failed-precondition', 'المجموعة غير متاحة');
  const member = await gs.ref.collection('members').doc(uid).get();
  if (!member.exists) throw new HttpsError('permission-denied', 'لست عضوًا في هذه المجموعة');
  const quizSnap = await gs.ref.collection('quizzes').doc(quizId).get();
  if (!quizSnap.exists) throw new HttpsError('not-found', 'الاختبار غير موجود');
  const subRef = quizSnap.ref.collection('submissions').doc(uid);
  if ((await subRef.get()).exists) throw new HttpsError('already-exists', 'سبق أن أرسلت هذا الاختبار');
  const quiz = quizSnap.data();
  const answers = Array.isArray(request.data?.answers) ? request.data.answers : [];
  let autoScore = 0, autoMax = 0, essayMax = 0;
  quiz.questions.forEach((q, i) => {
    if (q.type === 'mcq') { autoMax += q.points; if (Number(answers[i]) === q.correct) autoScore += q.points; }
    else essayMax += q.points;
  });
  const me = (await db.collection('users').doc(uid).get()).data() || {};
  await subRef.set({
    uid, name: String(me.name || me.fullName || ''), answers: answers.map((a) => (typeof a === 'string' ? a.slice(0, 5000) : Number(a))),
    autoScore, autoMax, essayMax, essayScore: null,
    status: quiz.hasEssay ? 'pending_review' : 'graded', submittedAt: FV.serverTimestamp(),
  });
  return { ok: true, autoScore, autoMax, pendingReview: !!quiz.hasEssay };
});

// ---------------------------------------------------------------- الجلسات
exports.startGroupSession = onCall(async (request) => {
  const uid = reqUid(request);
  const { ref, g, id } = await loadManageableGroup(uid, request.data?.groupId, 'manageSessions');
  const record = true; // التسجيل إجباري لكل جلسات المجموعات
  const title = String(request.data?.title || '').trim().slice(0, 120) || `جلسة ${new Date().toLocaleDateString('ar-EG', { timeZone: TZ })}`;
  const doc = ref.collection('sessions').doc();
  await doc.set({ title, record, status: 'live', startedAt: FV.serverTimestamp(), room: `Fahimni_group_${id}_${doc.id}` });
  // إشعار كل الأعضاء ببدء الجلسة (لازم await: Netlify يوقف أي شغل بعد الرد)
  try {
    const members = await ref.collection('members').get();
    const ids = members.docs.map((m) => m.id).filter((m) => m !== uid);
    for (let i = 0; i < ids.length; i += 15) {
      await Promise.all(ids.slice(i, i + 15).map((m) => notify(m, 'بدأت جلسة جديدة', `بدأ المُفهم جلسة في «${g.name}» — ادخل من التطبيق`, { type: 'group_session', groupId: id, sessionId: doc.id }, `gsession_${doc.id}`)));
    }
  } catch (e) { console.error('session notify failed', e); }
  // التسجيل يتم عبر «بوت فهمت» (ينضم للقناة كمشاهد خفي ويسجّل الجلسة كاملة ثم يرفعها إلى R2) — لا يحتاج أي إجراء من المدير أو الطلاب.
  // SHR-01: بوت واحد على السيرفر، محاولة + إعادة واحدة، وفشل ⇒ recordingFailed + إشعار إدارة فوري
  const rec = await require('./session-recordings')._startRecordingFor({ kind: 'group', groupId: id, sessionId: doc.id, title });
  const recordingWarning = rec.ok ? '' : String(rec.error || '');
  return { ok: true, sessionId: doc.id, room: `Fahimni_group_${id}_${doc.id}`, recordingWarning };
});

exports.endGroupSession = onCall(async (request) => {
  const uid = reqUid(request);
  const { ref } = await loadManageableGroup(uid, request.data?.groupId, 'manageSessions', { requireActive: false });
  const sid = String(request.data?.sessionId || '').trim();
  const sRef = ref.collection('sessions').doc(sid);
  const s = await sRef.get();
  // الجلسة أُنهيت من قبل (ضغطتين/انقطاع): نعتبر العملية ناجحة بدل خطأ يربك المستخدم
  if (!s.exists) return { ok: true, already: true, recording: false };
  const d = s.data();
  // إنهاء الاجتماع: يُحذف من المجموعة فيختفي عند الجميع (والمتصلون يُخرَجون تلقائيًا من التطبيق)،
  // ويُحذف إشعار «بدأت جلسة» من كل الأعضاء. التسجيل (إن وُجد) يبقى في «الجلسات المسجلة».
  // SHR-04: ended_at الرسمي + نافذة شكوى 24 ساعة في سجل أرشيف الجلسة قبل ما تختفي من عرض الأعضاء
  await require('./session-recordings')._archiveGroupSession({ groupId: ref.id, sessionId: sid, title: d.title, room: d.room, record: d.record !== false });
  await sRef.delete();
  try {
    const members = await ref.collection('members').get();
    for (let i = 0; i < members.docs.length; i += 200) {
      const batch = db.batch();
      for (const m of members.docs.slice(i, i + 200)) { batch.delete(db.collection('users').doc(m.id).collection('notifications').doc(`gsession_${sid}`)); batch.delete(db.collection('notifications').doc(`${m.id}_gsession_${sid}`)); }
      await batch.commit();
    }
  } catch (e) { console.error('delete session notifications failed', e); }
  if (d.record) {
    // يظهر في «الجلسات المسجلة» بحالة «بانتظار الرفع» حتى يرفع تطبيق المدير الملف إلى R2 ويتأكد السيرفر من وصوله.
    // لا نعيد حالة تسجيل اكتمل بالفعل (قد يسبق الرفع إنهاء الجلسة).
    const rRef = ref.collection('recordings').doc(sid);
    const lRef = db.collection('lectureRecordings').doc(sid);
    const [rEx, lEx] = await Promise.all([rRef.get(), lRef.get()]);
    if (!rEx.exists) await rRef.set({ title: d.title, sessionId: sid, status: 'uploading', size: 0, createdAt: FV.serverTimestamp(), order: Date.now() });
    const g = (await ref.get()).data() || {};
    const meta = { kind: 'group', title: d.title, groupId: ref.id, groupName: g.name || '', ownerUid: g.ownerUid || '', ownerName: g.ownerName || '', sessionId: sid, room: d.room || '' };
    if (!lEx.exists) await lRef.set({ ...meta, status: 'uploading', size: 0, durationSec: 0, createdAt: FV.serverTimestamp(), order: Date.now() });
    else await lRef.set(meta, { merge: true });
    // لم يبدأ البوت أصلًا ⇒ فشل واضح بسببه بدل «جارٍ المعالجة» للأبد
    if (d.recordingError && !d.recordingJob) {
      const err = String(d.recordingError).slice(0, 300);
      if ((rEx.data() || {}).status !== 'ready') await rRef.set({ status: 'failed', error: err }, { merge: true });
      if ((lEx.data() || {}).status !== 'ready') await lRef.set({ status: 'failed', error: err }, { merge: true });
    }
    // نُنهي التسجيل (Agora web recording أو البوت) ونربط الملف بالجلسة
    const job = d.recordingJob || (d.recordingBotJob ? { mode: 'bot', jobId: d.recordingBotJob } : null);
    if (job) {
      try {
        const out = await require('./recorder-bot').stopRecording(job);
        if (job.mode === 'agora-web') {
          if (out.mp4) {
            await require('./device-recording').attachRecordingFile({ kind: 'group', groupId: ref.id, sessionId: sid, durationSec: Math.round((Date.now() - Number(job.startedAtMs || Date.now())) / 1000) }, out.mp4);
          } else {
            const err = `لم يُنتج ملف تسجيل — حالة الرفع: ${out.uploadingStatus || 'غير معروفة'}، الملفات: [${(out.files || []).join(', ') || 'لا شيء'}]${out.uploadingStatus === 'backuped' ? ' (تعذر الرفع إلى R2 فحُفظ احتياطيًا لدى Agora: راجع R2_* وصلاحيات المفتاح)' : ''} | ${out.raw || ''}`.slice(0, 300);
            await rRef.set({ status: 'failed', error: err }, { merge: true });
            await lRef.set({ status: 'failed', error: err }, { merge: true });
          }
        }
      } catch (e) {
        console.error('stop recording failed', e);
        const err = `تعذر إنهاء التسجيل: ${String(e?.message || e).slice(0, 220)}`;
        await rRef.set({ status: 'failed', error: err }, { merge: true });
        await lRef.set({ status: 'failed', error: err }, { merge: true });
      }
    }
  }
  return { ok: true, recording: !!d.record };
});

/** يحفظ شات الجلسة المسجلة مع التسجيل ليظهر لمن يشاهده (يُستدعى من مدير الاجتماع بعد إنهائها). */
exports.saveGroupSessionChat = onCall(async (request) => {
  const uid = reqUid(request);
  const { ref } = await loadManageableGroup(uid, request.data?.groupId, 'manageSessions', { requireActive: false });
  const sid = String(request.data?.sessionId || '').trim();
  if (!sid) throw new HttpsError('invalid-argument', 'الجلسة غير محددة');
  const rRef = ref.collection('recordings').doc(sid);
  if (!(await rRef.get()).exists) return { ok: true, saved: 0 }; // الجلسة لم تكن مسجلة
  const raw = Array.isArray(request.data?.messages) ? request.data.messages.slice(0, 500) : [];
  const chatLog = raw
    .map((m) => ({ n: String(m?.n || '').slice(0, 60), x: String(m?.x || '').slice(0, 300), at: Number(m?.at) || 0 }))
    .filter((m) => m.x.trim());
  await rRef.set({ chatLog }, { merge: true });
  return { ok: true, saved: chatLog.length };
});

exports.attachGroupRecording = onCall(async (request) => {
  const uid = reqUid(request);
  const { ref, id } = await loadManageableGroup(uid, request.data?.groupId, 'manageSessions', { requireActive: false });
  const sid = String(request.data?.sessionId || '').trim();
  const r2Key = String(request.data?.r2Key || '').trim();
  const size = Math.max(0, Math.floor(Number(request.data?.size || 0)));
  if (!r2Key.startsWith(`groups/${id}/`) || r2Key.includes('..')) throw new HttpsError('invalid-argument', 'مسار الملف غير صحيح');
  const rRef = ref.collection('recordings').doc(sid);
  if (!(await rRef.get()).exists) throw new HttpsError('not-found', 'التسجيل غير موجود');
  await rRef.update({ r2Key, size, status: 'ready' });
  await ref.update({ storageBytes: FV.increment(size) });
  return { ok: true };
});

exports.getGroupMeetingToken = onCall(async (request) => {
  const uid = reqUid(request);
  const groupId = String(request.data?.groupId || '').trim();
  const sessionId = String(request.data?.sessionId || '').trim();
  const gs = await db.collection('groups').doc(groupId).get();
  if (!gs.exists) throw new HttpsError('not-found', 'المجموعة غير موجودة');
  const g = gs.data();
  if (g.status !== 'active') throw new HttpsError('failed-precondition', 'المجموعة متوقفة مؤقتًا');
  const isOwner = g.ownerUid === uid;
  const isAdm = !isOwner && (await isAdminUid(uid));
  let isSessionEditor = false;
  if (!isOwner && !isAdm) {
    const mem = await gs.ref.collection('members').doc(uid).get();
    if (!mem.exists) throw new HttpsError('permission-denied', 'الجلسة لأعضاء المجموعة فقط');
    const md = mem.data() || {};
    isSessionEditor = md.role === 'editor' && !!md.permissions && md.permissions.manageSessions === true;
  }
  const ss = await gs.ref.collection('sessions').doc(sessionId).get();
  if (!ss.exists || ss.data().status !== 'live') throw new HttpsError('failed-precondition', 'الجلسة غير متاحة الآن');
  const appId = String(process.env.AGORA_APP_ID || '').trim();
  const certificate = String(process.env.AGORA_APP_CERTIFICATE || '').trim();
  if (!appId || !certificate) throw new HttpsError('failed-precondition', 'إعدادات الاجتماع غير مكتملة على الخادم', { cause: 'ناقص في Vercel: ' + [!appId && 'AGORA_APP_ID', !certificate && 'AGORA_APP_CERTIFICATE'].filter(Boolean).join(', ') + '.', fix: 'أضف المتغيرات من Agora Console ← Project Management ثم Redeploy.' });
  const { RtcTokenBuilder, RtcRole } = require('agora-access-token');
  const channel = `Group_${groupId}_${sessionId}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  // Agora UID لازم يكون رقم صحيح موجب، ثابت لنفس المستخدم في نفس الجلسة.
  let numericUid = 0;
  for (const ch of `${uid}:${groupId}:${sessionId}`) numericUid = (Math.imul(numericUid, 31) + ch.charCodeAt(0)) >>> 0;
  numericUid = (numericUid % 2147483646) + 1;
  const expire = Math.floor(Date.now() / 1000) + 3 * 60 * 60;
  const token = RtcTokenBuilder.buildTokenWithUid(appId, certificate, channel, numericUid, RtcRole.PUBLISHER, expire);
  return { appId, channel, uid: numericUid, token, expiresAt: expire, moderator: isOwner || isSessionEditor, record: ss.data().record === true };
});

/** رابط رفع مؤقت (PUT) مباشر إلى R2 — للمُفهم صاحب المجموعة فقط. */
exports.createGroupUploadUrl = onCall({ secrets: R2_SECRETS }, async (request) => {
  const uid = reqUid(request);
  const kind = String(request.data?.kind || '');
  if (!['videos', 'files'].includes(kind)) throw new HttpsError('invalid-argument', 'نوع المحتوى غير صحيح');
  const { id, g } = await loadManageableGroup(uid, request.data?.groupId, kind === 'videos' ? 'uploadVideos' : 'uploadFiles');
  const contentType = String(request.data?.contentType || 'application/octet-stream');
  if (kind === 'files' && contentType !== 'application/pdf') throw new HttpsError('invalid-argument', 'الملفات يجب أن تكون PDF');
  if (kind === 'videos' && !contentType.startsWith('video/')) throw new HttpsError('invalid-argument', 'الملف يجب أن يكون فيديو');
  const size = Number(request.data?.size || 0);
  if (size > 5 * GB) throw new HttpsError('invalid-argument', 'الحد الأقصى للملف 5 جيجا');
  plans.assertCanAddBytes(g, await plans.getPricing(), size);
  const safe = String(request.data?.fileName || 'file').replace(/[^a-zA-Z0-9._-]/g, '_').slice(-120) || 'file';
  const key = `groups/${id}/${kind}/${Date.now()}_${crypto.randomBytes(3).toString('hex')}_${safe}`;
  const signed = presignedUrl({ method: 'PUT', key, expiresSeconds: 3600, contentType });
  return { ...signed, key };
});

// ---------------------------------------------------------------- الفوترة الأسبوعية
const jobs = {}; // الدوال المجدولة، تُشغَّل من /api/cron/groups (Netlify مفيهوش scheduler)
const cairoParts = (d = new Date()) => {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false });
  const o = Object.fromEntries(f.formatToParts(d).map((p) => [p.type, p.value]));
  return { date: `${o.year}-${o.month}-${o.day}`, hour: o.hour };
};

/** عيّنة استخدام كل 6 ساعات: عدد الطلاب + حجم المحتوى. */
exports.groupUsageSnapshot = onSchedule({ schedule: 'every 6 hours', timeZone: TZ }, jobs.usage = async () => {
  const { date, hour } = cairoParts();
  const groups = await db.collection('groups').where('status', '==', 'active').get();
  let n = 0;
  for (const g of groups.docs) {
    const d = g.data();
    n++;
    await g.ref.collection('usage').doc(`${date}_${hour}`).set({ students: Number(d.memberCount || 0), bytes: Number(d.storageBytes || 0), at: FV.serverTimestamp(), day: date });
  }
  return { groups: n };
});

async function settleOwnerBills(ownerUid) {
  const bills = await db.collection('groupBills').where('ownerUid', '==', ownerUid).where('status', '==', 'unpaid').get();
  if (bills.empty) return { paid: 0, remaining: 0, groups: [] };
  const sorted = bills.docs.sort((a, b) => (a.data().createdAt?.toMillis?.() || 0) - (b.data().createdAt?.toMillis?.() || 0));
  let balance = await walletBalance(ownerUid);
  let paid = 0, remaining = 0;
  const groups = new Set();
  for (const b of sorted) {
    const d = b.data();
    groups.add(d.groupId);
    if (balance >= d.fee) {
      // خصم + تعليم الفاتورة مدفوعة في معاملة واحدة: لو اشتغلت مرتين ما يتخصمش مرتين
      const walletRef = db.collection('wallets').doc(ownerUid);
      const txRef = db.collection('users').doc(ownerUid).collection('transactions').doc(`gbill_${b.id}`);
      const done = await db.runTransaction(async (t) => {
        const fresh = await t.get(b.ref);
        if (!fresh.exists || fresh.data().status !== 'unpaid') return false;
        const w = await t.get(walletRef);
        const cur = Number(w.data()?.balance || 0);
        if (cur < d.fee) return false;
        const next = round2(cur - d.fee);
        t.set(walletRef, { balance: next, updatedAt: FV.serverTimestamp() }, { merge: true });
        t.set(txRef, { type: 'group_fee', amount: round2(d.fee), status: 'completed', description: `رسوم مجموعة «${d.groupName}» — أسبوع ${d.weekKey}`, timestamp: FV.serverTimestamp(), balanceAfter: next, groupId: d.groupId, billId: b.id });
        t.update(b.ref, { status: 'paid', paidAt: FV.serverTimestamp() });
        return true;
      });
      if (done) { balance = round2(balance - d.fee); paid++; } else remaining++;
    } else remaining++;
  }
  return { paid, remaining, groups: [...groups] };
}

/** لو مفيش فواتير غير مدفوعة للمجموعة: ارفع التنبيه وأعِد تفعيلها (قبل انتهاء 7 أيام). */
async function refreshGroupBillingState(groupId) {
  const ref = db.collection('groups').doc(groupId);
  const snap = await ref.get();
  if (!snap.exists) return;
  const g = snap.data();
  const open = await db.collection('groupBills').where('groupId', '==', groupId).where('status', '==', 'unpaid').limit(1).get();
  if (!open.empty) return;
  const purgeMs = g.purgeAt?.toMillis?.() || 0;
  if (g.status === 'frozen' && purgeMs && purgeMs < Date.now()) return;
  if (g.freezeAt || g.status === 'frozen') {
    await ref.update({ status: 'active', freezeAt: FV.delete(), frozenAt: FV.delete(), purgeAt: FV.delete() });
    await notify(g.ownerUid, 'تم تفعيل مجموعتك', `تم سداد الرسوم وعادت المجموعة «${g.name}» للعمل.`, { type: 'group_active', groupId }, `gactive_${groupId}_${Date.now()}`);
  }
}

exports.groupWeeklyBilling = onSchedule({ schedule: 'every monday 03:00', timeZone: TZ }, jobs.billing = async (opts = {}) => {
  const end = new Date();
  const since = new Date(end.getTime() - 7 * 24 * 3600 * 1000);
  // مفتاح الأسبوع = تاريخ يوم الاثنين (بتوقيت القاهرة)، عشان تشغيل في يوم تاني من نفس الأسبوع ما يعملش فاتورة تانية
  const cp = cairoParts(end).date;
  const cdow = new Date(`${cp}T12:00:00Z`).getUTCDay(); // 0=الأحد
  const weekKey = new Date(new Date(`${cp}T12:00:00Z`).getTime() - ((cdow + 6) % 7) * 86400000).toISOString().slice(0, 10);
  const plan = [];
  const groups = await db.collection('groups').where('status', '==', 'active').get();
  const owners = new Set();
  for (const g of groups.docs) {
    const d = g.data();
    const usage = await g.ref.collection('usage').where('at', '>=', TS.fromDate(since)).get();
    let students = 0, bytes = 0, n = 0;
    usage.forEach((u) => { students += Number(u.data().students || 0); bytes += Number(u.data().bytes || 0); n++; });
    const avgStudents = n ? students / n : Number(d.memberCount || 0);
    const avgGB = (n ? bytes / n : Number(d.storageBytes || 0)) / GB;
    const fee = round2(avgGB * PRICE_PER_GB_WEEK + avgStudents * PRICE_PER_STUDENT_WEEK);
    const billRef = db.collection('groupBills').doc(`${g.id}_${weekKey}`);
    if ((await billRef.get()).exists) continue;
    if (opts.dry) { plan.push({ n: plan.length + 1, fee, avgStudents: round2(avgStudents), avgGB: Math.round(avgGB * 1000) / 1000, samples: n }); continue; }
    await billRef.set({
      groupId: g.id, groupName: d.name, ownerUid: d.ownerUid, weekKey, samples: n,
      avgStudents: round2(avgStudents), avgGB: Math.round(avgGB * 1000) / 1000, fee,
      pricePerGB: PRICE_PER_GB_WEEK, pricePerStudent: PRICE_PER_STUDENT_WEEK,
      status: fee > 0 ? 'unpaid' : 'paid', createdAt: FV.serverTimestamp(),
    });
    if (fee > 0) owners.add(d.ownerUid);
  }
  if (opts.dry) return { dry: true, weekKey, bills: plan, total: round2(plan.reduce((a, b) => a + b.fee, 0)) };
  for (const ownerUid of owners) {
    const r = await settleOwnerBills(ownerUid);
    const mine = groups.docs.filter((g) => g.data().ownerUid === ownerUid);
    for (const g of mine) {
      const open = await db.collection('groupBills').where('groupId', '==', g.id).where('status', '==', 'unpaid').limit(1).get();
      if (open.empty) continue;
      const freezeAt = TS.fromMillis(Date.now() + FREEZE_AFTER_HOURS * 3600 * 1000);
      if (!g.data().freezeAt) await g.ref.update({ freezeAt });
      await notify(ownerUid, 'يجب شحن رصيدك', `رصيدك لا يكفي رسوم مجموعة «${g.data().name}». اشحن رصيدك خلال يومين وإلا سيتم تجميد المجموعة.`, { type: 'group_payment_due', groupId: g.id }, `gdue_${g.id}_${weekKey}`);
    }
    if (!r.remaining) for (const gid of r.groups) await refreshGroupBillingState(gid);
  }
  return { weekKey, owners: owners.size };
});

/** تنبيه مسبق (السبت والأحد) لو الرصيد لا يكفي تقدير رسوم الأسبوع. */
exports.groupBalanceWarnings = onSchedule({ schedule: 'every day 12:00', timeZone: TZ }, jobs.warnings = async () => {
  const dow = new Date(new Date().toLocaleString('en-US', { timeZone: TZ })).getDay(); // 0=الأحد
  if (dow !== 6 && dow !== 0) return { skipped: 'not weekend' };
  const { date } = cairoParts();
  const groups = await db.collection('groups').where('status', '==', 'active').get();
  const byOwner = {};
  groups.forEach((g) => { const d = g.data(); const est = (Number(d.storageBytes || 0) / GB) * PRICE_PER_GB_WEEK + Number(d.memberCount || 0) * PRICE_PER_STUDENT_WEEK; byOwner[d.ownerUid] = (byOwner[d.ownerUid] || 0) + est; });
  for (const [ownerUid, est] of Object.entries(byOwner)) {
    if (est <= 0) continue;
    const balance = await walletBalance(ownerUid);
    if (balance < est) await notify(ownerUid, 'اشحن رصيدك قبل موعد الخصم', `رسوم مجموعاتك التقديرية هذا الأسبوع ${round2(est)} جنيه ورصيدك ${balance} جنيه. اشحن رصيدك وإلا ستُجمّد المجموعة بعد يومين من موعد الاستحقاق.`, { type: 'group_low_balance' }, `glow_${ownerUid}_${date}`);
  }
});

/** كل ساعة: تسوية تلقائية بعد الشحن، ثم تجميد بعد 48 ساعة، ثم حذف نهائي بعد 7 أيام من التجميد. */
exports.groupFreezeAndPurge = onSchedule({ schedule: 'every 1 hours', timeZone: TZ, secrets: R2_SECRETS, timeoutSeconds: 540 }, jobs.freeze = async (opts = {}) => {
  const due = await db.collection('groups').where('freezeAt', '<=', TS.now()).get();
  if (opts.dry) return { dry: true, due: due.docs.map((g, i) => ({ n: i + 1, status: g.data().status, hasFreezeAt: !!g.data().freezeAt, purgeDue: g.data().purgeAt?.toMillis?.() <= Date.now() })) };
  for (const g of due.docs) {
    try {
      const d = g.data();
      const r = await settleOwnerBills(d.ownerUid);
      await refreshGroupBillingState(g.id);
      const fresh = (await g.ref.get()).data();
      if (!fresh) continue;
      if (fresh.status === 'active' && fresh.freezeAt) {
        const purgeDays = Number((await db.collection('settings').doc('groupPricing').get()).data()?.retentionDays || GROUP_PRICING_DEFAULTS.retentionDays);
        await g.ref.update({ status: 'frozen', frozenAt: FV.serverTimestamp(), purgeAt: TS.fromMillis(Date.now() + purgeDays * 24 * 3600 * 1000) });
        await notify(d.ownerUid, 'تم تجميد مجموعتك', `تم تجميد «${d.name}» لعدم سداد الرسوم. ادفع خلال ${purgeDays} يومًا لاسترجاعها وإلا ستُحذف نهائيًا.`, { type: 'group_frozen', groupId: g.id }, `gfrozen_${g.id}`);
        const members = await g.ref.collection('members').get();
        for (const m of members.docs) await notify(m.id, 'المجموعة متوقفة مؤقتًا', `مجموعة «${d.name}» متوقفة مؤقتًا.`, { type: 'group_frozen', groupId: g.id }, `gfrozen_${g.id}`);
      } else if (fresh.status === 'frozen' && fresh.purgeAt?.toMillis?.() <= Date.now()) {
        await purgeGroup(g.id);
      }
    } catch (e) { console.error('freeze/purge', g.id, e); }
  }
  return { due: due.size };
});

/** المُفهم يدفع الرسوم المستحقة بنفسه من رصيده (تسوية فورية + إعادة تفعيل). */
exports.payGroupBills = onCall(async (request) => {
  const uid = reqUid(request);
  const r = await settleOwnerBills(uid);
  for (const gid of r.groups) await refreshGroupBillingState(gid);
  if (r.remaining > 0) throw new HttpsError('failed-precondition', 'رصيدك لا يكفي لسداد كل الفواتير، اشحن رصيدك أولًا');
  return { ok: true, paid: r.paid };
});

// ============================ دعوات وطلبات الانضمام ============================
const cleanIds = (arr) => [...new Set((Array.isArray(arr) ? arr : []).map((x) => String(x || '').trim().toLowerCase()).filter(Boolean))].slice(0, 300);
const JOIN_BASE = 'https://www.fahemt.online';

async function assertCanAddStudents(g) {
  plans.assertCanAddStudents(g, await plans.getPricing());
}

/** يحوّل أرقام تعريفية إلى أسماء ليؤكدها منشئ المجموعة قبل الإرسال. */
exports.resolveGroupInvitees = onCall(async (request) => {
  const uid = reqUid(request);
  const { ref, g } = await loadManageableGroup(uid, request.data?.groupId, 'addStudents');
  const out = [];
  for (const pid of cleanIds(request.data?.publicIds)) {
    if (!/^[0-9a-z]{8}$/.test(pid)) { out.push({ publicId: pid, found: false, reason: 'صيغة الرقم غير صحيحة' }); continue; }
    const s = await db.collection('publicIds').doc(pid).get();
    if (!s.exists) { out.push({ publicId: pid, found: false, reason: 'لا يوجد مستخدم بهذا الرقم' }); continue; }
    const toUid = String(s.data().uid);
    const u = (await db.collection('users').doc(toUid).get()).data() || {};
    const member = (await ref.collection('members').doc(toUid).get()).exists;
    out.push({ publicId: pid, found: true, name: String(u.name || u.fullName || ''), alreadyMember: member || toUid === g.ownerUid });
  }
  return { items: out };
});

/** يرسل دعوات لعدة طلاب مرة واحدة. data: { groupId, publicIds: [] } */
exports.sendGroupInvites = onCall(async (request) => {
  const uid = reqUid(request);
  const { ref, g, id } = await loadManageableGroup(uid, request.data?.groupId, 'addStudents');
  const ids = cleanIds(request.data?.publicIds);
  if (!ids.length) throw new HttpsError('invalid-argument', 'لا توجد أرقام تعريفية');
  await assertCanAddStudents(g);
  const sent = []; const skipped = [];
  for (const pid of ids) {
    try {
      const s = /^[0-9a-z]{8}$/.test(pid) ? await db.collection('publicIds').doc(pid).get() : null;
      if (!s || !s.exists) { skipped.push({ publicId: pid, reason: 'غير موجود' }); continue; }
      const toUid = String(s.data().uid);
      if (toUid === g.ownerUid || (await ref.collection('members').doc(toUid).get()).exists) { skipped.push({ publicId: pid, reason: 'عضو بالفعل' }); continue; }
      const u = (await db.collection('users').doc(toUid).get()).data() || {};
      await db.collection('groupInvites').doc(`${id}_${toUid}`).set({
        groupId: id, groupName: g.name, ownerUid: g.ownerUid, ownerName: g.ownerName || '',
        toUid, toPublicId: pid, toName: String(u.name || u.fullName || ''), status: 'pending', createdAt: FV.serverTimestamp(),
      });
      await notify(toUid, 'دعوة للانضمام إلى مجموعة', `${g.ownerName || 'مُفهم'} يدعوك للانضمام إلى مجموعة «${g.name}»`, { type: 'group_invite', groupId: id }, `ginvite_${id}`);
      sent.push({ publicId: pid, name: String(u.name || u.fullName || '') });
    } catch (e) { skipped.push({ publicId: pid, reason: 'تعذر الإرسال' }); }
  }
  return { ok: true, sent, skipped };
});

/** رابط المجموعة: يرسله المنشئ للطلاب فيقدّمون طلب انضمام. */
exports.getGroupJoinLink = onCall(async (request) => {
  const uid = reqUid(request);
  const { ref, g, id } = await loadManageableGroup(uid, request.data?.groupId, 'addStudents');
  let code = String(g.joinCode || '');
  if (!code) {
    code = require('crypto').randomBytes(6).toString('hex');
    await ref.update({ joinCode: code });
    await db.collection('groupJoinCodes').doc(code).set({ groupId: id });
  }
  return { code, url: `${JOIN_BASE}/join/${code}` };
});

/** الطالب يفتح رابط المجموعة ويقدّم طلب انضمام. data: { code } */
exports.requestJoinGroup = onCall(async (request) => {
  const uid = reqUid(request);
  const code = String(request.data?.code || '').trim().toLowerCase();
  const c = code ? await db.collection('groupJoinCodes').doc(code).get() : null;
  if (!c || !c.exists) throw new HttpsError('not-found', 'رابط المجموعة غير صالح');
  const gid = c.data().groupId;
  const ref = db.collection('groups').doc(gid);
  const g = (await ref.get()).data();
  if (!g) throw new HttpsError('not-found', 'المجموعة لم تعد موجودة');
  if (g.status === 'frozen') throw new HttpsError('failed-precondition', 'المجموعة متوقفة مؤقتًا');
  if (g.ownerUid === uid || (await ref.collection('members').doc(uid).get()).exists) return { ok: true, already: true, groupName: g.name };
  const me = (await db.collection('users').doc(uid).get()).data() || {};
  const publicId = await ensurePublicIdFor(uid);
  await ref.collection('joinRequests').doc(uid).set({ uid, publicId, name: String(me.name || me.fullName || ''), status: 'pending', createdAt: FV.serverTimestamp() });
  await notify(g.ownerUid, 'طلب انضمام لمجموعتك', `${String(me.name || me.fullName || 'طالب')} (${publicId}) يطلب الانضمام إلى «${g.name}»`, { type: 'group_join_request', groupId: gid });
  return { ok: true, groupName: g.name };
});

exports.listGroupJoinRequests = onCall(async (request) => {
  const uid = reqUid(request);
  const { ref } = await loadManageableGroup(uid, request.data?.groupId, 'addStudents', { requireActive: false });
  const snap = await ref.collection('joinRequests').where('status', '==', 'pending').get();
  return { items: snap.docs.map((d) => ({ uid: d.id, publicId: d.data().publicId || '', name: d.data().name || '' })) };
});

/** قبول/رفض طلب انضمام. data: { groupId, uid, accept } */
exports.respondJoinRequest = onCall(async (request) => {
  const uid = reqUid(request);
  const { ref, g, id } = await loadManageableGroup(uid, request.data?.groupId, 'addStudents');
  const target = String(request.data?.uid || '').trim();
  const accept = request.data?.accept === true;
  const reqRef = ref.collection('joinRequests').doc(target);
  const rs = await reqRef.get();
  if (!rs.exists || rs.data().status !== 'pending') throw new HttpsError('failed-precondition', 'الطلب غير موجود أو تمت معالجته');
  if (!accept) { await reqRef.update({ status: 'declined' }); return { ok: true }; }
  await assertCanAddStudents(g);
  const u = (await db.collection('users').doc(target).get()).data() || {};
  await db.runTransaction(async (t) => {
    const memberRef = ref.collection('members').doc(target);
    const ms = await t.get(memberRef);
    if (!ms.exists) {
      t.set(memberRef, { uid: target, name: String(u.name || u.fullName || ''), publicId: String(rs.data().publicId || ''), joinedAt: FV.serverTimestamp() });
      t.update(ref, { memberCount: FV.increment(1) });
    }
    t.set(db.collection('users').doc(target).collection('groupMemberships').doc(id), { groupId: id, groupName: g.name, ownerUid: g.ownerUid, joinedAt: FV.serverTimestamp() });
    t.update(reqRef, { status: 'accepted' });
  });
  await notify(target, 'تم قبولك في المجموعة', `تم قبول انضمامك إلى «${g.name}»`, { type: 'group_joined', groupId: id });
  return { ok: true };
});

/** تشغيل دالة مجدولة من الـ cron. billing وfreeze (فيهم خصم فلوس/تجميد/حذف) متوقفين إلا لو GROUP_BILLING_ENABLED=1، والتشغيل التجريبي dry دايمًا مسموح. */
exports._runGroupJob = async (job, opts = {}) => {
  // الفوترة الأسبوعية القديمة (billing/warnings) اتبدلت بنظام الاشتراك الشهري ولا تُشغَّل
  if (job === 'billing' || job === 'warnings') return { ok: true, job, skipped: 'replaced by monthly subscription model' };
  if (job === 'subscriptions') {
    if (!opts.dry && process.env.GROUP_BILLING_ENABLED !== '1') return { ok: false, disabled: true, job, note: 'subscriptions sweep disabled until approved (GROUP_BILLING_ENABLED)' };
    return { ok: true, job, result: await plans.sweep({ dry: !!opts.dry, notify, purgeGroup }) };
  }
  const fn = jobs[job];
  if (!fn) throw new Error('unknown job');
  if ((job === 'billing' || job === 'freeze') && !opts.dry && process.env.GROUP_BILLING_ENABLED !== '1') {
    return { ok: false, disabled: true, job, note: 'billing/freeze disabled until approved (GROUP_BILLING_ENABLED)' };
  }
  return { ok: true, job, result: await fn(opts) };
};
