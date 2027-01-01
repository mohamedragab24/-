/**
 * شات الدعم داخل التطبيقات: بوت الأسئلة + التحويل لتذكرة + تقييم التذكرة.
 * المصدر: api-contract-6. البوت بيعيد استخدام whatsapp-smart الموجود (مفيش بوت جديد).
 */
const { onCall, HttpsError } = require('./shim').https;
const admin = require('firebase-admin');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;
const nowMs = () => Date.now();
const str = (v) => String(v === undefined || v === null ? '' : v);
const pick = (d, keys) => { for (const k of keys) { if (d && d[k] !== undefined && d[k] !== null && d[k] !== '') return d[k]; } return undefined; };
const reqUid = (request) => { const uid = request?.auth?.uid; if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً'); return uid; };

const HANDOFF_TITLE = 'عرض تحويل لخدمة العملاء';

/** يبني خطوات/اقتراحات من معرفة البوت (settings.knowledge / botItems). */
function menuFromSmart(smart) {
  const items = Array.isArray(smart?.botItems) ? smart.botItems : [];
  const suggestions = items.map((i) => str(i.title)).filter(Boolean).slice(0, 5);
  return { items, suggestions };
}

function matchKnowledge(text, smart) {
  const list = Array.isArray(smart?.knowledge) ? smart.knowledge : [];
  const q = str(text).toLowerCase();
  let best = null; let bestScore = 0;
  for (const k of list) {
    const keys = [k.title, ...(Array.isArray(k.keywords) ? k.keywords : [])].map((x) => str(x).toLowerCase()).filter(Boolean);
    let score = 0;
    for (const key of keys) { if (key && q.includes(key)) score += key.length; }
    if (score > bestScore) { bestScore = score; best = k; }
  }
  return best;
}

/** سؤال للبوت. data: { text } */
exports.supportBotAsk = onCall(async (request) => {
  const uid = reqUid(request);
  const text = str(pick(request.data || {}, ['text', 'message', 'q'])).trim();
  if (!text) throw new HttpsError('invalid-argument', 'اكتب سؤالك');
  if (text.length > 500) throw new HttpsError('invalid-argument', 'السؤال أطول من ٥٠٠ حرف');
  const smart = await require('./whatsapp-smart').loadSmart().catch(() => null);
  const { items, suggestions } = menuFromSmart(smart);

  // ١) سؤال رصيد
  try {
    const isBalance = require('./whatsapp-smart').isBalanceAsk(text);
    if (isBalance) {
      const bal = await require('./whatsapp-smart').balanceByIdReply(uid).catch(() => null);
      if (bal) return { ok: true, code: 'answered', kind: 'balance', answer: str(bal.text || bal), steps: [], suggestions, source: 'balance', account: { balance: Number(bal.balance || 0) } };
    }
  } catch (e) { console.error('balance reply failed', e?.message || e); }

  // ٢) معرفة البوت
  const hit = matchKnowledge(text, smart);
  if (hit) {
    const answer = str(hit.answer || hit.text || hit.reply || '');
    const steps = Array.isArray(hit.steps)
      ? hit.steps.map((s) => ({ text: str(s.text || s), imageUrl: str(s.imageUrl || s.image || '') })).slice(0, 10)
      : (Array.isArray(hit.messages) ? hit.messages.map((m) => ({ text: str(m.text || m), imageUrl: str(m.imageUrl || '') })).slice(0, 10) : []);
    if (answer || steps.length) {
      return { ok: true, code: 'answered', kind: 'knowledge', answer: answer || steps.map((s) => s.text).join('\n'), steps, suggestions, source: 'knowledge' };
    }
  }

  // ٣) الذكاء الاصطناعي (بنفس حد الاستخدام اليومي، بمفتاح المستخدم)
  try {
    const ai = await require('./whatsapp-smart').aiReply({ text, settings: smart?.settings || {}, smart, waId: uid }).catch(() => null);
    if (ai && (ai.text || ai.reply)) {
      return { ok: true, code: 'answered', kind: 'ai', answer: str(ai.text || ai.reply), steps: [], suggestions, source: 'ai' };
    }
  } catch (e) { console.error('ai reply failed', e?.message || e); }

  // ٤) مفيش إجابة → عرض تحويل لخدمة العملاء
  return {
    ok: true, code: 'unknown_offer_handoff', kind: 'menu', answer: 'مش لاقي إجابة واضحة لسؤالك. تحب أحوّلك لخدمة العملاء؟',
    steps: [], suggestions, handoffTitle: HANDOFF_TITLE, source: 'menu',
  };
});

/** تحويل المحادثة لتذكرة دعم. data: { text, reason } */
exports.supportBotHandoff = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const text = str(pick(d, ['text', 'message'])).trim();
  const reason = str(pick(d, ['reason']) || 'user_requested');
  if (!text) throw new HttpsError('invalid-argument', 'اكتب رسالتك');
  if (!['user_requested', 'bot_offered'].includes(reason)) throw new HttpsError('invalid-argument', 'سبب التحويل غير معروف');
  const me = (await db.collection('users').doc(uid).get()).data() || {};
  // لو فيه تذكرة مفتوحة، نضيف عليها
  const openQ = await db.collection('supportTickets').where('userId', '==', uid).limit(20).get();
  const openDoc = openQ.docs.find((x) => ['open', 'pending', 'in_progress'].includes(str((x.data() || {}).status)));
  let ticketId = '';
  const at = nowMs();
  if (openDoc) {
    ticketId = openDoc.id;
    await openDoc.ref.set({ lastMessage: text.slice(0, 300), lastMessageAtMs: at, updatedAtMs: at, lastSender: 'user', unreadForAdmin: FV.increment(1) }, { merge: true });
  } else {
    const ref = db.collection('supportTickets').doc();
    ticketId = ref.id;
    await ref.set({
      userId: uid, subject: text.slice(0, 80), status: 'open', channel: 'app',
      createdAtMs: at, updatedAtMs: at, lastMessage: text.slice(0, 300), lastMessageAtMs: at,
      lastSender: 'user', unreadForAdmin: 1, userName: str(me.name || me.fullName || ''), handoffReason: reason,
    }, { merge: true });
  }
  await db.collection('supportTickets').doc(ticketId).collection('messages').add({
    senderId: uid, from: 'user', text: text.slice(0, 2000), createdAtMs: at, createdAt: FV.serverTimestamp(),
  });
  return { ok: true, ticketId, status: 'open' };
});

/** تقييم تذكرة مقفولة. data: { ticketId, stars, comment? } */
exports.supportRateTicket = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const ticketId = str(pick(d, ['ticketId', 'id'])).trim();
  if (!ticketId) throw new HttpsError('invalid-argument', 'معرّف التذكرة مطلوب');
  const stars = Math.round(Number(pick(d, ['stars', 'rating'])) || 0);
  if (!(stars >= 1 && stars <= 5)) throw new HttpsError('invalid-argument', 'التقييم من ١ إلى ٥ نجوم');
  const ref = db.collection('supportTickets').doc(ticketId);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'التذكرة غير موجودة');
  const t = snap.data() || {};
  if (str(t.userId) !== uid) throw new HttpsError('permission-denied', 'التقييم لصاحب التذكرة فقط');
  if (Number(t.rating || 0) > 0) throw new HttpsError('failed-precondition', 'التذكرة اتقيّمت قبل كده');
  const at = nowMs();
  await ref.set({
    rating: stars, ratingComment: str(pick(d, ['comment', 'note'])).slice(0, 500), ratedAtMs: at, ratedBy: uid, updatedAtMs: at,
  }, { merge: true });
  return { ok: true, stars, ratedAtMs: at };
});
