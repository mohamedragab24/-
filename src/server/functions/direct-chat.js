'use strict';
/**
 * المحادثات المباشرة بين المستفهم والمفهم — «استفهم مني الآن».
 *
 * العقد متطابق مع كود تطبيقات أندرويد/ويندوز:
 *  - مستند direct_chats/{chatId}: participants[], studentId, studentName, teacherId, teacherName,
 *    teacherAvatar, requestTitle, lastMessage, lastSenderId, hasUnread (bool), updatedAt (Timestamp),
 *    updatedAtMs (number), unread{uid:n}
 *  - الرسائل direct_chats/{chatId}/messages: senderId, senderName, text, attachmentUrl,
 *    createdAt (نص ISO 8601 — عشان orderBy('createdAt') من التطبيقات)، createdAtMs (number)، readBy[]
 *  - chatId ثابت = الـuidين مرتّبين موصولين بـ_ (محادثة واحدة لكل زوج).
 */
const { onCall, HttpsError } = require('./shim').https;
const { optionalId } = require('./validate-id');
const admin = require('firebase-admin');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;

const pairId = (a, b) => [String(a), String(b)].sort().join('_');
const isParticipant = (chat, uid) => Array.isArray(chat?.participants) && chat.participants.includes(uid);
const isoNow = () => new Date().toISOString();
const displayName = (u) => String(u?.fullName || u?.name || u?.displayName || '');

async function requireChatFor(chatId, uid) {
  const ref = db.collection('direct_chats').doc(String(chatId));
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'المحادثة مش موجودة');
  const chat = snap.data() || {};
  if (!isParticipant(chat, uid)) throw new HttpsError('permission-denied', 'المحادثة دي مش بتاعتك');
  return { ref, chat };
}

/** startDirectChat({ teacherId | mufhemId | uid }) → { ok, chatId, title, chat } */
exports.startDirectChat = onCall(async (request) => {
  const uid = request?.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول');
  const teacherId = String(request.data?.teacherId || request.data?.mufhemId || request.data?.uid || '').trim();
  if (!teacherId) throw new HttpsError('invalid-argument', 'معرّف المفهم مطلوب');
  if (teacherId === uid) throw new HttpsError('invalid-argument', 'مش ممكن تفتح محادثة مع نفسك');

  const [meSnap, teacherSnap] = await Promise.all([
    db.collection('users').doc(uid).get(),
    db.collection('users').doc(teacherId).get(),
  ]);
  if (!teacherSnap.exists) throw new HttpsError('not-found', 'حساب المفهم مش موجود');
  const me = meSnap.data() || {};
  const teacher = teacherSnap.data() || {};

  const chatId = pairId(uid, teacherId);
  const ref = db.collection('direct_chats').doc(chatId);
  const snap = await ref.get();
  const title = `محادثة مع ${displayName(teacher) || 'المفهم'}`;
  if (snap.exists) {
    const chat = snap.data() || {};
    return { ok: true, chatId, created: false, title: chat.requestTitle || title, chat };
  }

  const nowMs = Date.now();
  const chat = {
    participants: [uid, teacherId].sort(),
    studentId: uid,
    studentName: displayName(me),
    teacherId,
    teacherName: displayName(teacher),
    teacherAvatar: String(teacher.profilePictureUrl || teacher.photoUrl || teacher.photoURL || ''),
    requestTitle: String(request.data?.requestTitle || ''),
    lastMessage: '',
    lastSenderId: '',
    hasUnread: false,
    unread: { [uid]: 0, [teacherId]: 0 },
    createdAt: isoNow(),
    createdAtMs: nowMs,
    updatedAt: FV.serverTimestamp(),
    updatedAtMs: nowMs,
  };
  await ref.set(chat, { merge: true });
  return { ok: true, chatId, created: true, title: chat.requestTitle || title, chat: { ...chat, updatedAt: nowMs } };
});

/** listDirectChats() → { ok, count, chats:[{ id, teacherId, studentId, teacherName, studentName, teacherAvatar, requestTitle, lastMessage, lastSenderId, hasUnread, updatedAtMs, updatedAt }] } */
exports.listDirectChats = onCall(async (request) => {
  const uid = request?.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول');
  const snap = await db.collection('direct_chats')
    .where('participants', 'array-contains', uid).limit(200).get();
  const chats = snap.docs.map((d) => {
    const c = d.data() || {};
    const updatedAtMs = Number(c.updatedAtMs || (c.updatedAt?.toMillis?.() ?? 0) || 0);
    return {
      id: d.id,
      chatId: d.id,
      teacherId: String(c.teacherId || ''),
      studentId: String(c.studentId || ''),
      teacherName: String(c.teacherName || ''),
      studentName: String(c.studentName || ''),
      teacherAvatar: String(c.teacherAvatar || ''),
      requestTitle: String(c.requestTitle || ''),
      lastMessage: String(c.lastMessage || ''),
      lastSenderId: String(c.lastSenderId || ''),
      hasUnread: c.hasUnread === true && String(c.lastSenderId || '') !== uid,
      updatedAtMs,
      updatedAt: updatedAtMs,
    };
  }).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  return { ok: true, count: chats.length, chats };
});

/** directChatMessages({ chatId, limit? }) → { ok, messages:[{ id, senderId, senderName, text, attachmentUrl, createdAt, createdAtMs }] } */
exports.directChatMessages = onCall(async (request) => {
  const uid = request?.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول');
  const chatId = optionalId(request.data?.chatId, 'chatId');
  if (!chatId) throw new HttpsError('invalid-argument', 'رقم المحادثة مطلوب');
  const { ref, chat } = await requireChatFor(chatId, uid);
  const limit = Math.min(200, Math.max(1, Number(request.data?.limit || 100)));
  const snap = await ref.collection('messages').orderBy('createdAt', 'desc').limit(limit).get();
  const messages = snap.docs.map((d) => {
    const m = d.data() || {};
    const createdAtMs = Number(m.createdAtMs || 0);
    return {
      id: d.id,
      senderId: String(m.senderId || ''),
      senderName: String(m.senderName || ''),
      text: String(m.text || ''),
      attachmentUrl: String(m.attachmentUrl || ''),
      createdAt: String(m.createdAt || ''),
      createdAtMs,
    };
  }).reverse();

  // فتح المحادثة بيصفّر غير المقروء لو آخر رسالة مش من اللي فتحها
  if (chat.hasUnread === true && String(chat.lastSenderId || '') !== uid) {
    const unread = { ...(chat.unread || {}) };
    unread[uid] = 0;
    await ref.set({ hasUnread: false, unread }, { merge: true }).catch(() => {});
  }
  return { ok: true, chatId, messages };
});

/** sendDirectMessage({ chatId, text, attachmentUrl? }) → { ok, id } */
exports.sendDirectMessage = onCall(async (request) => {
  const uid = request?.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول');
  const chatId = optionalId(request.data?.chatId, 'chatId');
  const text = String(request.data?.text || '').trim().slice(0, 2000);
  const attachmentUrl = String(request.data?.attachmentUrl || '').trim().slice(0, 1000);
  if (!chatId) throw new HttpsError('invalid-argument', 'رقم المحادثة مطلوب');
  if (!text && !attachmentUrl) throw new HttpsError('invalid-argument', 'اكتب الرسالة');
  const { ref, chat } = await requireChatFor(chatId, uid);

  const me = (await db.collection('users').doc(uid).get()).data() || {};
  const nowMs = Date.now();
  const createdAt = isoNow();
  const msgRef = ref.collection('messages').doc();
  await msgRef.set({
    senderId: uid,
    senderName: displayName(me),
    text,
    attachmentUrl,
    createdAt,
    createdAtMs: nowMs,
    readBy: [uid],
  });

  const other = (chat.participants || []).find((p) => p !== uid) || '';
  const unread = { ...(chat.unread || {}) };
  if (other) unread[other] = Number(unread[other] || 0) + 1;
  await ref.set({
    lastMessage: (text || 'مرفق').slice(0, 120),
    lastSenderId: uid,
    hasUnread: true,
    unread,
    updatedAt: FV.serverTimestamp(),
    updatedAtMs: nowMs,
  }, { merge: true });
  return { ok: true, id: msgRef.id, chatId };
});

/** directChatUnreadCount() → { ok, count } */
exports.directChatUnreadCount = onCall(async (request) => {
  const uid = request?.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول');
  const snap = await db.collection('direct_chats').where('participants', 'array-contains', uid).limit(200).get();
  let count = 0;
  for (const d of snap.docs) {
    const c = d.data() || {};
    if (c.hasUnread === true && String(c.lastSenderId || '') !== uid) count += 1;
  }
  return { ok: true, count };
});
