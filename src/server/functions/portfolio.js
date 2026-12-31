'use strict';
/**
 * SHR-39 (W-16): النسخة المعتمدة من العمل + سجل التعديلات المرفوضة.
 *
 * القاعدة:
 *   - العمل المعتمد (status = approved) بيتعرض للعام.
 *   - تعديل عمل معتمد ممنوع مباشرة: بيتحول لـ pending_approval مع الحفاظ على approvedSnapshot
 *     (النسخة المعتمدة تفضل هي الظاهرة لحد ما الإدارة تقرر).
 *   - الرفض بيسجل السبب والنسخة في portfolio/{id}/edits، والنسخة المعتمدة تفضل زي ما هي.
 * كل الكتابة هنا على السيرفر (Admin SDK).
 */
const { onCall, HttpsError } = require('./shim').https;
const { optionalId } = require('./validate-id');
const admin = require('firebase-admin');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;

const reqUid = (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  return uid;
};
async function isAdminUid(uid) {
  const p = (await db.collection('users').doc(uid).get()).data() || {};
  return p.isAdmin === true || p.role === 'admin';
}

/**
 * { id?, title, description?, link?, imageUrl?, tags? } — إنشاء/تعديل عمل.
 * لو العمل معتمد: التعديل بيتحول لطلب مراجعة (pending_approval) والنسخة المعتمدة تتحفظ.
 */
exports.savePortfolioEdit = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const id = String(d.id || '').trim();
  const fields = {
    title: String(d.title || '').slice(0, 160),
    description: String(d.description || '').slice(0, 2000),
    link: String(d.link || '').slice(0, 500),
    imageUrl: String(d.imageUrl || '').slice(0, 800),
    tags: Array.isArray(d.tags) ? d.tags.map((t) => String(t).slice(0, 40)).slice(0, 12) : [],
    updatedAtMs: Date.now(),
    updatedAt: FV.serverTimestamp(),
  };
  if (!fields.title) throw new HttpsError('invalid-argument', 'عنوان العمل مطلوب');

  if (!id) {
    const ref = db.collection('portfolio').doc();
    await ref.set({ ...fields, mufhemId: uid, status: 'draft', createdAtMs: Date.now(), createdAt: FV.serverTimestamp() });
    return { ok: true, id: ref.id, status: 'draft' };
  }

  const ref = db.collection('portfolio').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'العمل غير موجود');
  const cur = snap.data() || {};
  const admin = await isAdminUid(uid);
  if (!admin && String(cur.mufhemId || '') !== uid) throw new HttpsError('permission-denied', 'العمل مش بتاعك');

  // عمل معتمد: التعديل بيبقى طلب مراجعة، والنسخة المعتمدة تتحفظ كمرجع
  if (String(cur.status || '') === 'approved' && !admin) {
    await ref.set({ ...fields, status: 'pending_approval', pendingSinceMs: Date.now() }, { merge: true });
    await ref.collection('approvedSnapshot').doc('current').set({
      snapshot: cur, savedAtMs: Date.now(), savedAt: FV.serverTimestamp(),
    }, { merge: true });
    return { ok: true, id, status: 'pending_approval' };
  }

  await ref.set({ ...fields }, { merge: true });
  return { ok: true, id, status: String(cur.status || 'draft') };
});

/** { id, outcome: approved|rejected, reason? } — قرار الإدارة على العمل/طلب التعديل. */
exports.adminReviewPortfolio = onCall(async (request) => {
  const uid = reqUid(request);
  if (!(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'للأدمن فقط');
  const id = optionalId(request.data?.id, 'id');
  const outcome = String(request.data?.outcome || '').trim();
  const reason = String(request.data?.reason || '').trim().slice(0, 400);
  if (!['approved', 'rejected'].includes(outcome)) throw new HttpsError('invalid-argument', 'القرار approved أو rejected');
  const ref = db.collection('portfolio').doc(id);
  const cur = (await ref.get()).data();
  if (!cur) throw new HttpsError('not-found', 'العمل غير موجود');
  const now = Date.now();
  if (outcome === 'approved') {
    await ref.set({ status: 'approved', approvedAtMs: now, approvedBy: uid }, { merge: true });
    await ref.collection('approvedSnapshot').doc('current').set({ snapshot: { ...cur, status: 'approved' }, savedAtMs: now, savedAt: FV.serverTimestamp() }, { merge: true });
    return { ok: true, status: 'approved' };
  }
  if (!reason) throw new HttpsError('invalid-argument', 'سبب الرفض مطلوب');
  await ref.collection('edits').add({ reason, decidedBy: uid, decidedAtMs: now, snapshot: cur });
  // النسخة المعتمدة تفضل هي الظاهرة
  await ref.set({ status: 'rejected', rejectionReason: reason, rejectedAtMs: now }, { merge: true });
  return { ok: true, status: 'rejected' };
});
