'use strict';
/**
 * تذاكر الدعم الفني — الدوال اللي التطبيق بينادي عليها.
 * كانت مش موجودة على السيرفر خالص، فشاشة الشكاوى في التطبيق كانت بتقع (404 من api/fn).
 *
 * الشكل:
 *   supportTickets/{ticketId} { userId, subject, status: open|pending|closed, createdAtMs,
 *                               updatedAtMs, lastMessage, lastMessageAtMs, lastSender,
 *                               unreadForUser, unreadForAdmin }
 *   supportTickets/{ticketId}/messages/{msgId} { senderId, from: user|admin, text, createdAtMs }
 */
const { onCall, HttpsError } = require('./shim').https;
const admin = require('firebase-admin');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;
const MAX_TEXT = 4000;

const isAdminCaller = async (request) => {
  const uid = request?.auth?.uid;
  if (!uid) return false;
  const me = (await db.collection('users').doc(uid).get()).data() || {};
  return request.auth.token?.admin === true || me.isAdmin === true || me.role === 'admin';
};

const ticketRow = (d) => {
  const v = d.data() || {};
  return {
    id: d.id,
    ticketId: d.id,
    subject: String(v.subject || ''),
    status: String(v.status || 'open'),
    createdAtMs: Number(v.createdAtMs || 0),
    updatedAtMs: Number(v.updatedAtMs || v.createdAtMs || 0),
    lastMessage: String(v.lastMessage || ''),
    lastMessageAtMs: Number(v.lastMessageAtMs || 0),
    lastSender: String(v.lastSender || ''),
    unreadForUser: Number(v.unreadForUser || 0),
    // شريط التقييم في التطبيق بيقرا rating من التذكرة — من غيره بيفضل ظاهر بعد التقييم
    rating: Number(v.rating || 0) || null,
    ratingComment: String(v.ratingComment || ''),
    ratedAtMs: Number(v.ratedAtMs || 0) || null,
  };
};

/** {} — تذاكر المستخدم الحالي (الأحدث الأول). بيرجّع نفس القايمة تحت أكتر من اسم مفتاح. */
exports.supportMyTickets = onCall(async (request) => {
  const uid = request?.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول');
  const snap = await db.collection('supportTickets').where('userId', '==', uid).limit(100).get();
  const tickets = snap.docs.map(ticketRow).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  return { ok: true, count: tickets.length, tickets, rows: tickets, items: tickets, list: tickets };
});

/** { ticketId } — رسائل التذكرة (صاحبها أو الأدمن). */
exports.supportTicketMessages = onCall(async (request) => {
  const uid = request?.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول');
  const ticketId = String(request.data?.ticketId || request.data?.id || '').trim();
  if (!ticketId) throw new HttpsError('invalid-argument', 'ticketId مطلوب');
  const tRef = db.collection('supportTickets').doc(ticketId);
  const tSnap = await tRef.get();
  if (!tSnap.exists) throw new HttpsError('not-found', 'التذكرة غير موجودة');
  const callerIsAdmin = await isAdminCaller(request);
  if (!callerIsAdmin && String((tSnap.data() || {}).userId || '') !== uid) throw new HttpsError('permission-denied', 'التذكرة مش بتاعتك');
  const msgs = await tRef.collection('messages').orderBy('createdAtMs', 'asc').limit(500).get();
  const messages = msgs.docs.map((d) => {
    const m = d.data() || {};
    return { id: d.id, messageId: d.id, from: String(m.from || 'user'), senderId: String(m.senderId || ''), text: String(m.text || ''), createdAtMs: Number(m.createdAtMs || 0) };
  });
  if (!callerIsAdmin && Number((tSnap.data() || {}).unreadForUser || 0) > 0) {
    await tRef.set({ unreadForUser: 0 }, { merge: true }).catch(() => {});
  }
  return { ok: true, ticketId, count: messages.length, messages, rows: messages };
});

/** { ticketId?, subject?, text } — يبعت رسالة (وبيفتح تذكرة لو مفيش). */
exports.supportSendMessage = onCall(async (request) => {
  const uid = request?.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول');
  const text = String(request.data?.text || request.data?.message || '').trim();
  if (!text) throw new HttpsError('invalid-argument', 'اكتب رسالتك');
  if (text.length > MAX_TEXT) throw new HttpsError('invalid-argument', 'الرسالة طويلة أوي');
  const callerIsAdmin = await isAdminCaller(request);
  const now = Date.now();
  let ticketId = String(request.data?.ticketId || request.data?.id || '').trim();
  let tRef;
  if (ticketId) {
    tRef = db.collection('supportTickets').doc(ticketId);
    const snap = await tRef.get();
    if (!snap.exists) throw new HttpsError('not-found', 'التذكرة غير موجودة');
    if (!callerIsAdmin && String((snap.data() || {}).userId || '') !== uid) throw new HttpsError('permission-denied', 'التذكرة مش بتاعتك');
  } else {
    const subject = String(request.data?.subject || text).slice(0, 160);
    tRef = db.collection('supportTickets').doc();
    ticketId = tRef.id;
    await tRef.set({
      userId: uid, subject, status: 'open', createdAtMs: now, updatedAtMs: now,
      lastMessage: text.slice(0, 200), lastMessageAtMs: now, lastSender: callerIsAdmin ? 'admin' : 'user',
      unreadForUser: 0, unreadForAdmin: callerIsAdmin ? 0 : 1, createdAt: FV.serverTimestamp(),
    }, { merge: true });
  }
  const msgRef = tRef.collection('messages').doc();
  await msgRef.set({ senderId: uid, from: callerIsAdmin ? 'admin' : 'user', text, createdAtMs: now, createdAt: FV.serverTimestamp() });
  await tRef.set({
    updatedAtMs: now,
    lastMessage: text.slice(0, 200),
    lastMessageAtMs: now,
    lastSender: callerIsAdmin ? 'admin' : 'user',
    status: callerIsAdmin ? 'pending' : 'open',
    ...(callerIsAdmin ? { unreadForUser: FV.increment(1), unreadForAdmin: 0 } : { unreadForAdmin: FV.increment(1) }),
  }, { merge: true });
  return { ok: true, ticketId, messageId: msgRef.id, createdAtMs: now };
});
