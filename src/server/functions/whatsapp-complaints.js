/**
 * شكاوى واتساب + قاعدة معرفة البوت (لوحة الأدمن).
 * الشكاوى بتتسجل من البوت في whatsappComplaints؛ المراجعة: رفض / تحذير للمُفهّم (عداد warningCount على بروفايله) / حظر (عبر setUserBan).
 * كل الإجراءات بتتسجل في adminLogs.
 */
const { onCall, HttpsError } = require('./shim').https;
const admin = require('firebase-admin');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;
const TYPES = ['groups', 'courses', 'lectures', 'payments', 'technical', 'general'];

const isAdminRequest = async (request) => {
  const uid = request.auth?.uid;
  if (!uid) return false;
  const me = await db.collection('users').doc(uid).get();
  const p = me.data() || {};
  return request.auth.token?.admin === true || p.isAdmin === true || p.role === 'admin';
};
const requireAdmin = async (request) => {
  if (!request.auth?.uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  if (!(await isAdminRequest(request))) throw new HttpsError('permission-denied', 'ليس لديك صلاحية الأدمن');
};
const adminName = async (request) => {
  try { const d = await db.collection('users').doc(request.auth.uid).get(); const p = d.data() || {}; return p.fullName || p.name || request.auth.token?.email || 'أدمن'; } catch (_) { return 'أدمن'; }
};
const logAdmin = (request, action, target, details) =>
  db.collection('adminLogs').add({ action, targetUserId: target?.uid || null, targetUserName: target?.name || null, details, adminId: request.auth.uid, timestamp: FV.serverTimestamp() }).catch(() => {});

const clean = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
const kwList = (v) => {
  const arr = Array.isArray(v) ? v : String(v || '').split(/[\n,،;؛|]+/);
  return [...new Set(arr.map((k) => String(k || '').trim().toLowerCase()).filter(Boolean))].slice(0, 30);
};

// ------------------------------------------------------------------ قاعدة المعرفة
exports.adminListWaKnowledge = onCall(async (request) => {
  await requireAdmin(request);
  const snap = await db.collection('whatsappKnowledge').limit(300).get();
  const items = snap.docs.map((d) => { const x = d.data() || {}; return { id: d.id, question: x.question || '', answer: x.answer || '', keywords: x.keywords || [], enabled: x.enabled !== false, updatedAtMs: x.updatedAtMs || 0 }; });
  items.sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0));
  return { items };
});

exports.adminSaveWaKnowledge = onCall(async (request) => {
  await requireAdmin(request);
  const d = request.data || {};
  const question = clean(d.question, 200);
  const answer = clean(d.answer, 1500);
  if (!question || !answer) throw new HttpsError('invalid-argument', 'السؤال والجواب مطلوبين');
  const ref = d.id ? db.collection('whatsappKnowledge').doc(String(d.id)) : db.collection('whatsappKnowledge').doc();
  await ref.set({ question, answer, keywords: kwList(d.keywords), enabled: d.enabled !== false, updatedAt: FV.serverTimestamp(), updatedAtMs: Date.now() }, { merge: true });
  await logAdmin(request, 'whatsapp_knowledge_save', null, `حفظ سؤال في معرفة البوت: ${question.slice(0, 80)}`);
  return { ok: true, id: ref.id };
});

exports.adminDeleteWaKnowledge = onCall(async (request) => {
  await requireAdmin(request);
  const id = clean(request.data?.id, 80);
  if (!id) throw new HttpsError('invalid-argument', 'المعرف مطلوب');
  await db.collection('whatsappKnowledge').doc(id).delete();
  await logAdmin(request, 'whatsapp_knowledge_delete', null, `حذف سؤال من معرفة البوت (${id})`);
  return { ok: true };
});

// ------------------------------------------------------------------ الشكاوى
exports.adminListWaComplaints = onCall(async (request) => {
  await requireAdmin(request);
  const snap = await db.collection('whatsappComplaints').orderBy('createdAtMs', 'desc').limit(300).get();
  const items = snap.docs.map((d) => {
    const x = d.data() || {};
    return { ref: d.id, phone: x.phone || '', contactName: x.contactName || '', text: x.text || '', type: TYPES.includes(x.type) ? x.type : 'general', userUid: x.userUid || null, userName: x.userName || '', verified: x.verified === true, multipleAccounts: x.multipleAccounts === true, status: x.status || 'new', createdAtMs: x.createdAtMs || 0, lecturerUid: x.lecturerUid || null, answers: x.answers || null, sessionId: x.sessionId || null, sessionTitle: x.sessionTitle || '', hasRecording: x.hasRecording === true, mufhemId: x.mufhemId || null, mufhemName: x.mufhemName || '', lecturerName: x.lecturerName || '', resolution: x.resolution || '', warnedAtMs: x.warnedAtMs || 0 };
  });
  return { items };
});

exports.adminLookupLecturer = onCall(async (request) => {
  await requireAdmin(request);
  const q = clean(request.data?.query, 120);
  if (!q) throw new HttpsError('invalid-argument', 'اكتب الإيميل أو الرقم التعريفي أو الموبايل');
  const users = db.collection('users');
  let doc = null;
  const byId = await users.doc(q).get().catch(() => null);
  if (byId && byId.exists) doc = byId;
  const tries = [['email', q.toLowerCase()], ['publicId', q.toLowerCase()], ['publicId', q], ['phoneNumber', q], ['phone', q]];
  for (const [f, v] of tries) {
    if (doc) break;
    try { const s = await users.where(f, '==', v).limit(1).get(); if (!s.empty) doc = s.docs[0]; } catch (_) {}
  }
  if (!doc) throw new HttpsError('not-found', 'مفيش مستخدم بالبيانات دي');
  const u = doc.data() || {};
  return { uid: doc.id, name: u.fullName || u.name || u.displayName || '', email: u.email || '', publicId: u.publicId || '', role: u.role || '', isLecturer: u.role === 'mufhem' || u.mode === 'mofahhem', warningCount: Number(u.warningCount || 0), status: u.status || '' };
});

/** رفض/تعليق شكوى أو تعليم حالتها (بعد حظر مثلاً). status: dismissed | banned | reviewed */
exports.adminMarkWaComplaint = onCall(async (request) => {
  await requireAdmin(request);
  const ref = clean(request.data?.ref, 40);
  const status = clean(request.data?.status, 20);
  if (!['dismissed', 'banned', 'reviewed', 'approved', 'returned'].includes(status)) throw new HttpsError('invalid-argument', 'حالة غير صحيحة');
  const cref = db.collection('whatsappComplaints').doc(ref);
  const s = await cref.get();
  if (!s.exists) throw new HttpsError('not-found', 'الشكوى غير موجودة');
  const lecturerUid = clean(request.data?.lecturerUid, 80);
  await cref.set({ status, resolution: clean(request.data?.note, 500), reviewedBy: request.auth.uid, reviewedByName: await adminName(request), reviewedAtMs: Date.now(), ...(lecturerUid ? { lecturerUid } : {}) }, { merge: true });
  await logAdmin(request, 'whatsapp_complaint_' + status, lecturerUid ? { uid: lecturerUid } : null, `شكوى واتساب ${ref}: ${status}${request.data?.note ? ' - ' + clean(request.data.note, 120) : ''}`);
  return { ok: true };
});

/** تحذير للمُفهّم: عداد على بروفايله + إشعار داخل المنصة + سجل. */
exports.adminWarnFromComplaint = onCall(async (request) => {
  await requireAdmin(request);
  const ref = clean(request.data?.ref, 40);
  const lecturerUid = clean(request.data?.lecturerUid, 80);
  const reason = clean(request.data?.reason, 500);
  if (!ref || !lecturerUid || !reason) throw new HttpsError('invalid-argument', 'الشكوى والمُفهّم والسبب مطلوبين');
  const cref = db.collection('whatsappComplaints').doc(ref);
  const cs = await cref.get();
  if (!cs.exists) throw new HttpsError('not-found', 'الشكوى غير موجودة');
  if ((cs.data() || {}).status !== 'approved') throw new HttpsError('failed-precondition', 'اعتمد الشكوى الأول، وبعدها ابعت التحذير');
  const uref = db.collection('users').doc(lecturerUid);
  const us = await uref.get();
  if (!us.exists) throw new HttpsError('not-found', 'المُفهّم غير موجود');
  const u = us.data() || {};
  if (u.isAdmin === true || u.role === 'admin') throw new HttpsError('failed-precondition', 'مينفعش تحذير حساب أدمن');
  const name = u.fullName || u.name || '';
  const count = Number(u.warningCount || 0) + 1;
  await uref.set({ warningCount: FV.increment(1), lastWarningAt: FV.serverTimestamp(), lastWarningReason: reason }, { merge: true });
  await db.collection('userWarnings').add({ uid: lecturerUid, complaintRef: ref, reason, byUid: request.auth.uid, byName: await adminName(request), createdAt: FV.serverTimestamp(), createdAtMs: Date.now(), number: count });
  await uref.collection('notifications').add({ title: 'تحذير من إدارة فهمت', body: `وصلتنا شكوى بخصوصك وبعد المراجعة اتسجل عليك تحذير رقم ${count}. السبب: ${reason}. تكرار المخالفة ممكن يوصل لإيقاف الحساب.`, type: 'admin_warning', read: false, createdAt: FV.serverTimestamp() });
  await cref.set({ status: 'warned', lecturerUid, lecturerName: name, resolution: reason, warnedAtMs: Date.now(), reviewedBy: request.auth.uid, reviewedAtMs: Date.now() }, { merge: true });
  await logAdmin(request, 'whatsapp_complaint_warn', { uid: lecturerUid, name }, `تحذير رقم ${count} للمُفهّم بسبب شكوى ${ref}: ${reason.slice(0, 120)}`);
  return { ok: true, warningCount: count };
});

// ------------------------------------------------------------------ ضبط رابط الموقع في ملف واتساب بيزنس (الموقع فقط) وتطبيقه
const SITE_URL = 'https://www.fahemt.online';
exports.adminSetWhatsappWebsite = onCall(async (request) => {
  await requireAdmin(request);
  const ref = db.collection('settings').doc('whatsappProfile');
  const cur = (await ref.get()).data() || {};
  const auto = cur.autoApply !== false;
  const patch = { website: SITE_URL };
  // لو التطبيق التلقائي شغال، تغيير الرابط لوحده يكفي والجسر بيطبقه. لو مقفول بنطلب تطبيق صريح.
  if (!auto) patch.applyAllAt = Date.now();
  await ref.set(patch, { merge: true });
  await logAdmin(request, 'whatsapp_profile_website', null, `ضبط رابط ملف واتساب بيزنس على ${SITE_URL}${auto ? ' (تطبيق تلقائي)' : ' (تطبيق صريح)'}`);
  return { ok: true, website: SITE_URL, auto };
});
