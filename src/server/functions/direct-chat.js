'use strict';
/**
 * المحادثات المباشرة بين المستفهم والمفهم — «استفهم مني الآن».
 * البنية: direct_chats/{chatId} = { participants:[a,b], instructorId, lastMessage, lastAtMs, unread:{uid:n}, createdAt, updatedAt }
 *        direct_chats/{chatId}/messages/{msgId} = { text, senderId, createdAt, createdAtMs, readBy:[] }
 * الـchatId ثابت من الـuids الاتنين (مرتّبين) — فمحادثة واحدة بس لكل زوج، ومفيش تكرار.
 */
const { onCall, HttpsError } = require('./shim').https;
const admin = require('firebase-admin');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;

const pairId = (a, b) => [String(a), String(b)].sort().join('_');
const isParticipant = (chat, uid) => Array.isArray(chat?.participants) && chat.participants.includes(uid);

async function requireChatFor(chatId, uid) {
  const ref = db.collection('direct_chats').doc(String(chatId));
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'المحادثة مش موجودة');
  const chat = snap.data() || {};
  if (!isParticipant(chat, uid)) throw new HttpsError('permission-denied', 'المحادثة دي مش بتاعتك');
  return { ref, chat };
}

/** startDirectChat({ mufhemId }) → { ok, chatId, chat } */
exports.startDirectChat = onCall(async (request) => {
  const uid = request?.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول');
  const other = String(request.data?.mufhemId || request.data?.uid || '').trim();
  if (!other) throw new HttpsError('invalid-argument', 'معرّف المفهم مطلوب');
  if (other === uid) throw new HttpsError('invalid-argument', 'مش ممكن تفتح محادثة مع نفسك');

  const target = await db.collection('users').doc(other).get();
  if (!target.exists) throw new HttpsError('not-found', 'الحساب مش موجود');

  const chatId = pairId(uid, other);
  const ref = db.collection('direct_chats').doc(chatId);
  const snap = await ref.get();
  if (snap.exists) return { ok: true, chatId, created: false, chat: snap.data() || {} };

  const now = Date.now();
  const chat = {
    participants: [uid, other].sort(),
    instructorId: other,
    lastMessage: '',
    lastAtMs: now,
    unread: { [uid]: 0, [other]: 0 },
    createdAt: FV.serverTimestamp(),
    createdAtMs: now,
    updatedAt: FV.serverTimestamp(),
  };
  await ref.set(chat, { merge: true });
  return { ok: true, chatId, created: true, chat: { ...chat, createdAt: now, updatedAt: now } };
});

/** listDirectChats() → { ok, count, chats:[{chatId,...chat}] } */
exports.listDirectChats = onCall(async (request) => {
  const uid = request?.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول');
  const snap = await db.collection('direct_chats')
    .where('participants', 'array-contains', uid).limit(200).get();
  const chats = snap.docs.map((d) => ({ chatId: d.id, ...(d.data() || {}) }))
    .sort((a, b) => Number(b.lastAtMs || 0) - Number(a.lastAtMs || 0));
  return { ok: true, count: chats.length, chats };
});

/** directChatMessages({ chatId, limit? }) → { ok, chatId, messages } */
exports.directChatMessages = onCall(async (request) => {
  const uid = request?.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول');
  const chatId = String(request.data?.chatId || '').trim();
  if (!chatId) throw new HttpsError('invalid-argument', 'رقم المحادثة مطلوب');
  const { ref, chat } = await requireChatFor(chatId, uid);
  const limit = Math.min(200, Math.max(1, Number(request.data?.limit || 100)));
  const snap = await ref.collection('messages').orderBy('createdAtMs', 'desc').limit(limit).get();
  const messages = snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) })).reverse();
  // تعليم الرسائل كمقروءة للمستخدم الحالي
  await ref.set({ unread: { ...(chat.unread || {}), [uid]: 0 } }, { merge: true }).catch(() => {});
  return { ok: true, chatId, messages };
});

/** sendDirectMessage({ chatId, text }) → { ok, messageId } */
exports.sendDirectMessage = onCall(async (request) => {
  const uid = request?.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول');
  const chatId = String(request.data?.chatId || '').trim();
  const text = String(request.data?.text || '').trim().slice(0, 2000);
  if (!chatId) throw new HttpsError('invalid-argument', 'رقم المحادثة مطلوب');
  if (!text) throw new HttpsError('invalid-argument', 'اكتب الرسالة');
  const { ref, chat } = await requireChatFor(chatId, uid);

  const now = Date.now();
  const msgRef = ref.collection('messages').doc();
  await msgRef.set({ text, senderId: uid, createdAt: FV.serverTimestamp(), createdAtMs: now, readBy: [uid] });
  const other = (chat.participants || []).find((p) => p !== uid) || '';
  const unread = { ...(chat.unread || {}) };
  if (other) unread[other] = Number(unread[other] || 0) + 1;
  await ref.set({ lastMessage: text.slice(0, 120), lastAtMs: now, lastSenderId: uid, unread, updatedAt: FV.serverTimestamp() }, { merge: true });
  return { ok: true, messageId: msgRef.id, chatId };
});

/** directChatUnreadCount() → { ok, count } */
exports.directChatUnreadCount = onCall(async (request) => {
  const uid = request?.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول');
  const snap = await db.collection('direct_chats').where('participants', 'array-contains', uid).limit(200).get();
  let count = 0;
  for (const d of snap.docs) count += Number((d.data()?.unread || {})[uid] || 0);
  return { ok: true, count };
});
