/**
 * WEB-16 — رسائل «اتصل بنا»: تتسجل على السيرفر وترجع رقم مرجعي للمستخدم.
 *
 * - الكتابة من السيرفر بس (supportMessages مقفولة للعميل في القواعد).
 * - بتنشئ إشعار لحساب المالك عشان يظهر في لوحة الإدارة.
 * - البريد بيتضاف بعدين لما مزوّد البريد يبقى مربوط؛ الرسالة محفوظة من غير ما تضيع.
 */
const { onCall, HttpsError } = require('./shim').https;
const admin = require('firebase-admin');
const { MASTER_UID } = require('./master-admins');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;

const clean = (v, max) => String(v || '').trim().slice(0, max);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

exports.submitSupportMessage = onCall(async (request) => {
  const d = request.data || {};
  const name = clean(d.name, 80);
  const email = clean(d.email, 120).toLowerCase();
  const subject = clean(d.subject, 120);
  const body = clean(d.body, 4000);

  if (name.length < 2) throw new HttpsError('invalid-argument', 'اكتب اسمك');
  if (!EMAIL_RE.test(email)) throw new HttpsError('invalid-argument', 'اكتب بريدًا صحيحًا');
  if (body.length < 10) throw new HttpsError('invalid-argument', 'اكتب تفاصيل الرسالة (١٠ أحرف على الأقل)');

  const now = new Date();
  const ref = await db.collection('supportMessages').add({
    name, email, subject, body,
    uid: request.auth?.uid || '',
    source: 'web_contact_form',
    status: 'new',
    createdAt: FV.serverTimestamp(),
    at: now.toISOString(),
  });

  // رقم مرجعي مقروء للمستخدم (آخر ٦ من الـid + السنة)
  const referenceNumber = `SM-${now.getFullYear()}-${ref.id.slice(-6).toUpperCase()}`;
  await ref.set({ referenceNumber }, { merge: true });

  try {
    await db.collection('users').doc(MASTER_UID).collection('notifications').add({
      title: 'رسالة جديدة من صفحة اتصل بنا',
      body: `${name} (${email}): ${subject || body.slice(0, 60)}`,
      type: 'support_message',
      referenceNumber,
      link: '/admin/support-messages',
      read: false,
      createdAt: FV.serverTimestamp(),
    });
  } catch (_) {}

  return { ok: true, referenceNumber };
});
