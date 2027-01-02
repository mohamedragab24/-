'use strict';

/**
 * بوت واتساب لمنصة فهمت (WhatsApp Cloud API — Meta مباشرة).
 *
 * المسؤوليات:
 *  1) استقبال رسائل الطلبة والمفهمين من webhook ميتا (/api/whatsapp/webhook).
 *  2) الرد التلقائي على الأسئلة الشائعة (كورسات، حجز، دفع، مشاكل المحاضرات، الحساب).
 *  3) التحويل لموظف بشري: البوت يسكت في المحادثة ويوصل إشعار للأدمن.
 *  4) حفظ كل المحادثات في Firestore لتظهر في لوحة التحكم (/admin/whatsapp).
 *  5) إرسال ردود الأدمن من اللوحة داخل نافذة الـ24 ساعة.
 *
 * كل الإعدادات من متغيرات البيئة على Vercel — مفيش أي توكن مكتوب في الكود:
 *  WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_BUSINESS_ACCOUNT_ID,
 *  WHATSAPP_VERIFY_TOKEN, WHATSAPP_APP_SECRET, WHATSAPP_GRAPH_VERSION (اختياري)
 */

const crypto = require('crypto');
const smartMod = require('./whatsapp-smart');
const flowMod = require('./whatsapp-complaint-flow');
const admin = require('firebase-admin');

const CONV = 'whatsappConversations';
const SETTINGS_COLLECTION = 'settings';
const SETTINGS_DOC = 'whatsappBot';
const WINDOW_MS = 24 * 60 * 60 * 1000;

// ===== إغلاق المحادثة وتقييمها =====
// المحادثة بتتقفل من لوحة التحكم (/admin/whatsapp) مع نجوم وملاحظة.
// بعد الإغلاق البوت بيسكت، وأول رسالة جديدة من العميل بتفتح محادثة جديدة.
const CLOSED_STATUS = 'closed';
const RATING_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const RATING_ASK_TEXT = 'شكراً لتواصلك مع فهمت 🌟\nلو تحب تقيّم الخدمة، ابعت رقم من ١ لـ ٥ (٥ = ممتاز)، ولو عندك ملاحظة اكتبها بعد الرقم في نفس الرسالة.';
const RATING_THANKS_TEXT = 'وصلنا تقييمك، شكراً ليك 🙏';

const env = (k) => String(process.env[k] || '').trim();
const db = () => admin.firestore();
const now = () => admin.firestore.FieldValue.serverTimestamp();

function config() {
  return {
    phoneNumberId: env('WHATSAPP_PHONE_NUMBER_ID'),
    wabaId: env('WHATSAPP_BUSINESS_ACCOUNT_ID'),
    token: env('WHATSAPP_ACCESS_TOKEN'),
    verifyToken: env('WHATSAPP_VERIFY_TOKEN'),
    appSecret: env('WHATSAPP_APP_SECRET'),
    graphVersion: env('WHATSAPP_GRAPH_VERSION') || 'v25.0',
    botEnabled: env('WHATSAPP_BOT_ENABLED') !== '0',
    allowUnsigned: env('WHATSAPP_ALLOW_UNSIGNED') === '1',
    notifyAdminPhone: env('WHATSAPP_ADMIN_PHONE'),
  };
}

/** فحص توقيع ميتا X-Hub-Signature-256 (HMAC-SHA256 للجسم الخام) */
function verifySignature(rawBody, signatureHeader) {
  const { appSecret, allowUnsigned } = config();
  const secrets = [appSecret, process.env.WHATSAPP_APP_SECRET_2]
    .map((v) => String(v || '').trim())
    .filter(Boolean);
  if (!secrets.length) return allowUnsigned;
  if (!signatureHeader || !signatureHeader.startsWith('sha256=')) return false;
  const got = signatureHeader.slice(7);
  return secrets.some((secret) => {
    const expected = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
    if (expected.length !== got.length) return false;
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(got));
  });
}

async function graph(path, method, body) {
  const { token, graphVersion } = config();
  if (!token) throw new Error('WHATSAPP_ACCESS_TOKEN غير مضبوط على السيرفر');
  const res = await fetch(`https://graph.facebook.com/${graphVersion}/${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = json?.error?.message || `Graph API ${res.status}`;
    const err = new Error(msg);
    err.graph = json?.error || null;
    err.status = res.status;
    throw err;
  }
  return json;
}

/** إرسال أي رسالة عبر Cloud API */
async function send(payload) {
  const { phoneNumberId } = config();
  if (!phoneNumberId) throw new Error('WHATSAPP_PHONE_NUMBER_ID غير مضبوط على السيرفر');
  return graph(`${phoneNumberId}/messages`, 'POST', { messaging_product: 'whatsapp', ...payload });
}

const sendText = (to, body) => send({ to, type: 'text', text: { preview_url: false, body: String(body).slice(0, 4096) } });

/** قائمة تفاعلية (أقصى 10 صفوف، عنوان الصف 24 حرف، الوصف 72 حرف) */
const sendList = (to, { header, body, footer, button, rows }) =>
  send({
    to,
    type: 'interactive',
    interactive: {
      type: 'list',
      ...(header ? { header: { type: 'text', text: String(header).slice(0, 60) } } : {}),
      body: { text: String(body).slice(0, 1024) },
      ...(footer ? { footer: { text: String(footer).slice(0, 60) } } : {}),
      action: {
        button: String(button || 'اختر').slice(0, 20),
        sections: [{ title: 'الأقسام', rows: rows.slice(0, 10) }],
      },
    },
  });

/** أزرار سريعة (أقصى 3 أزرار، عنوان الزر 20 حرف) */
const sendButtons = (to, { body, footer, buttons }) =>
  send({
    to,
    type: 'interactive',
    interactive: {
      type: 'button',
      body: { text: String(body).slice(0, 1024) },
      ...(footer ? { footer: { text: String(footer).slice(0, 60) } } : {}),
      action: { buttons: buttons.slice(0, 3).map((b) => ({ type: 'reply', reply: { id: b.id, title: String(b.title).slice(0, 20) } })) },
    },
  });

async function markRead(messageId) {
  try {
    await send({ status: 'read', message_id: messageId });
  } catch (e) {
    // علامة القراءة تجميلية؛ لا نُفشل المعالجة بسببها
    console.warn('whatsapp markRead failed', e?.message);
  }
}

/** طبقة النقل: إما إرسال حقيقي عبر Cloud API، أو تجميع الردود لمسار الواتساب غير الرسمي (bridge) */
const cloudIO = {
  text: (to, body) => sendText(to, body),
  list: (to, payload) => sendList(to, payload),
  buttons: (to, payload) => sendButtons(to, payload),
  image: (to, url, caption) => sendText(to, [caption, url].filter(Boolean).join('\n')),
  markRead: (id) => markRead(id),
};

function collectorIO() {
  const out = [];
  return {
    out,
    async text(to, body) { out.push({ type: 'text', body }); },
    async list(to, payload) { out.push({ type: 'list', ...payload }); },
    async buttons(to, payload) { out.push({ type: 'buttons', ...payload }); },
    async image(to, url, caption) { out.push({ type: 'image', url, caption: String(caption || '') }); },
    async markRead() {},
  };
}

/** أرقام واتساب تأتي بصيغة دولية بدون + مثل 201012345678 */
function normalizePhone(value) {
  const digits = String(value || '').replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) return digits.slice(2);
  return digits;
}

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';

/** ينضّف ملاحظة التقييم من الفواصل والمسافات الزايدة */
function cleanNote(value) {
  const note = String(value || '').replace(/\s+/g, ' ').replace(/^[-–—:،,؛;.\s]+/, '').trim();
  return note.length > 1 ? note.slice(0, 300) : '';
}

/** يحوّل الأرقام العربية الهندية (٠١٢) لأرقام إنجليزية (012) */
function toLatinDigits(value) {
  return String(value || '').replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)));
}

/** شكل النجوم للتقييم: 4 => ★★★★☆ */
function starsLabel(stars) {
  const n = Math.max(0, Math.min(5, Math.round(Number(stars) || 0)));
  return `${'★'.repeat(n)}${'☆'.repeat(5 - n)}`;
}

/** معرّف جلسة/محادثة جديدة لنفس رقم العميل */
function newSessionId() {
  return `s_${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
}

/**
 * قراءة تقييم من رسالة العميل: نجوم ١..٥ + ملاحظة اختيارية.
 * يرجّع { stars, note } أو null لو الرسالة مش تقييم.
 * بيتنادى بس بعد ما نطلب التقييم، عشان «٥» في رسالة عادية تفضل رسالة عادية.
 */
function parseRating(value) {
  const raw = String(value || '').trim();
  if (!raw || raw.length > 240) return null;
  const text = toLatinDigits(raw);

  // نجوم إيموجي: ⭐⭐⭐⭐
  const emoji = (text.match(/[⭐🌟✨]/g) || []).length;
  if (emoji >= 1 && emoji <= 5 && !/[1-5]/.test(text)) {
    return { stars: emoji, note: cleanNote(text.replace(/[⭐🌟✨]/g, ' ')) };
  }

  // 5/5 أو 5 من 5 أو 4/5
  const frac = text.match(/([1-5])\s*(?:\/|من)\s*5(?!\d)/);
  if (frac) {
    const note = cleanNote(text.replace(frac[0], ' '));
    return { stars: Number(frac[1]), note };
  }

  // رقم في أول الرسالة: «5» أو «5 نجوم» أو «5 - الخدمة حلوة»
  const single = text.match(/^\s*([1-5])(?!\d)\s*(?:نجوم|نجمه|نجمة|نجمتين|stars?)?\s*[-–:،,]?\s*([\s\S]*)$/i);
  if (single) {
    const rest = String(single[2] || '').trim();
    // كلام كتير بعد الرقم = رسالة جديدة مش تقييم
    if (rest.length > 120) return null;
    return { stars: Number(single[1]), note: cleanNote(rest) };
  }
  return null;
}

const DEFAULT_TEXT = {
  welcome: 'أهلاً بيك في فهمت 👋\nاختار من القائمة أو اكتب سؤالك.',
  courses: 'الكورسات وأسعارها هنا: https://fahemt.online/courses\nاكتب اسم الكورس لو عايز كورس معين.',
  booking: 'لحجز محاضرة: سجّل دخول، اختار «إنشاء استفهام»، حدّد المادة والوقت والميزانية، وأول مُفَهِّم يقبل تبدأ معاه.',
  payment: 'اشحن المحفظة من «المحفظة» بفودافون كاش أو إنستاباي أو تحويل بنكي وارفع الإيصال.\nلو حصل خصم مرتين أو الدفع معلّق اكتب «خدمة العملاء».',
  session: 'لو الصوت أو الصورة واقفين اطلع وادخل تاني وتأكد من إذن الميكروفون والكاميرا.\nلو المشكلة مستمرة اكتب «خدمة العملاء».',
  account: 'الدخول بنفس البريد أو الموبايل المسجّل. نسيت كلمة السر؟ اختار «نسيت كلمة المرور» من صفحة الدخول.\nغير كده اكتب «خدمة العملاء».',
  fallback: 'ما فهمتش سؤالك. اختار من القائمة أو اكتب «خدمة العملاء».',
  handoff: 'تمام، حوّلت محادثتك لخدمة العملاء ✅ هيردوا عليك هنا في أقرب وقت.',
  afterHours: 'استلمت رسالتك، وفريق الدعم هيرد عليك في مواعيد العمل (٩ صباحاً - ١٠ مساءً).',
  nonText: 'استلمت الملف ✅ اكتب سؤالك في رسالة أو «خدمة العملاء».',
};

const MENU_ROWS = [
  { id: 'courses', title: 'الكورسات والأسعار', description: 'الكورسات المتاحة وطريقة الشراء' },
  { id: 'booking', title: 'حجز محاضرة', description: 'محاضرة فردية مع مُفَهِّم خطوة بخطوة' },
  { id: 'payment', title: 'الدفع والمحفظة', description: 'الشحن، الإيصال، والخصم المعلّق' },
  { id: 'session', title: 'مشكلة في محاضرة', description: 'الصوت، الصورة، أو التسجيل' },
  { id: 'account', title: 'حسابي', description: 'الدخول، كلمة السر، البيانات' },
  { id: 'human', title: 'خدمة العملاء', description: 'تحويل المحادثة لفريق الدعم' },
];

const INTENTS = [
  { id: 'human', words: ['خدمة العملاء', 'خدمه العملاء', 'خدمة عملاء', 'موظف', 'بشري', 'حد يرد', 'دعم', 'مسؤول'] },
  { id: 'payment', words: ['دفع', 'فلوس', 'محفظ', 'رصيد', 'فودافون', 'انستاباي', 'إنستاباي', 'تحويل', 'استرداد', 'ريفند', 'خصم', 'إيصال', 'ايصال'] },
  { id: 'courses', words: ['كورس', 'كورسات', 'دورة', 'دورات', 'سعر', 'اسعار', 'أسعار', 'بكام', 'كام', 'اشتري', 'شراء', 'اشترك'] },
  { id: 'booking', words: ['حجز', 'احجز', 'محاضرة', 'محاضرات', 'ميعاد', 'موعد', 'مفهم', 'مُفهم', 'استفهام', 'طلب'] },
  { id: 'session', words: ['صوت', 'فيديو', 'ميك', 'مايك', 'كاميرا', 'شاشة', 'تسجيل', 'مش شغال', 'واقف', 'تقطيع', 'داخل'] },
  { id: 'account', words: ['حساب', 'دخول', 'باسورد', 'كلمة السر', 'كلمة المرور', 'ايميل', 'إيميل', 'بريد', 'توثيق', 'موبايل', 'رقم'] },
];

function detectIntent(text) {
  const t = String(text || '').toLowerCase().trim();
  if (!t) return null;
  for (const intent of INTENTS) {
    if (intent.words.some((w) => t.includes(w))) return intent.id;
  }
  return null;
}

const cleanKeywords = (v) => {
  const arr = Array.isArray(v) ? v : String(v || '').split(/[\n,،;؛|]+/);
  return [...new Set(arr.map((k) => String(k || '').trim().toLowerCase()).filter(Boolean))].slice(0, 60);
};

/** النسخة الجديدة: botItems (عناصر كل واحد له عنوان وكلمات مفتاحية وظهور في القائمة) + handoff. لو مش موجودة بنشتغل بالقديم. */
function parseBotItems(data) {
  if (!Array.isArray(data.botItems)) return { botItems: null };
  const items = data.botItems
    .filter((m) => m && m.id && m.enabled !== false)
    .map((m) => ({
      id: String(m.id),
      title: String(m.title || '').trim(),
      description: String(m.description || '').trim(),
      showInMenu: m.showInMenu === true,
      keywords: cleanKeywords(m.keywords),
      messages: (() => { try { return JSON.parse(JSON.stringify(m.messages == null ? [] : m.messages).split('«موظف»').join('«خدمة العملاء»').split('\\"موظف\\"').join('\\"خدمة العملاء\\"')); } catch (_) { return m.messages; } })(),
    }));
  const h = data.handoff && typeof data.handoff === 'object' ? data.handoff : {};
  return {
    botItems: items,
    handoff: {
      enabled: h.enabled !== false,
      showInMenu: h.showInMenu !== false,
      title: String(!h.title || h.title === 'التحدث مع موظف' ? 'خدمة العملاء' : h.title).trim(),
      description: String(h.description || 'تحويل المحادثة لفريق الدعم').trim(),
    },
  };
}

async function loadBotSettings() {
  try {
    const snap = await db().collection(SETTINGS_COLLECTION).doc(SETTINGS_DOC).get();
    const data = snap.exists ? snap.data() || {} : {};
    return {
      enabled: data.enabled !== false,
      texts: Object.fromEntries(Object.entries({ ...DEFAULT_TEXT, ...Object.fromEntries(Object.entries(data.texts || {}).filter(([, v]) => typeof v === 'string' && v.trim())) }).map(([k, v]) => [k, String(v).split('«موظف»').join('«خدمة العملاء»')])),
      extraFaqs: Array.isArray(data.faqs)
        ? data.faqs.filter((f) => f && f.question && (stepsOf(f).length > 0 || faqAnswers(f).length > 0))
        : [],
      menuItems: Array.isArray(data.menuItems)
        ? data.menuItems.filter((m) => m && m.id && m.title && m.enabled !== false).slice(0, 10)
        : [],
      handoffKeywords: [...new Set([...(Array.isArray(data.handoffKeywords) ? data.handoffKeywords : []), ...BUILTIN_HANDOFF])],
      knowledge: await loadKnowledge(),
      businessHours: data.businessHours || '٩ صباحاً - ١٠ مساءً',
      ...parseBotItems(data),
    };
  } catch (e) {
    console.warn('whatsapp settings load failed', e?.message);
    return { enabled: true, texts: DEFAULT_TEXT, extraFaqs: [], menuItems: [], handoffKeywords: [], businessHours: '٩ صباحاً - ١٠ مساءً' };
  }
}

/** يبحث عن صاحب الرقم في users (phoneNumber أو phone) */
async function findPlatformUser(waId) {
  const variants = new Set([waId]);
  const local = waId.startsWith('20') ? `0${waId.slice(2)}` : '';
  if (local) variants.add(local);
  for (const v of variants) {
    for (const field of ['phoneNumber', 'phone']) {
      try {
        const snap = await db().collection('users').where(field, '==', v).limit(1).get();
        if (!snap.empty) {
          const doc = snap.docs[0];
          const u = doc.data() || {};
          return { uid: doc.id, name: u.fullName || u.name || u.displayName || '', role: u.role || (u.isAdmin ? 'admin' : '') };
        }
      } catch (e) {
        /* حقل غير مفهرس: نتجاهل ونكمل */
      }
    }
  }
  return null;
}

async function getConversation(waId) {
  const ref = db().collection(CONV).doc(waId);
  const snap = await ref.get();
  return { ref, snap, data: snap.exists ? snap.data() || {} : null };
}

async function upsertConversation(waId, patch) {
  const ref = db().collection(CONV).doc(waId);
  await ref.set({ waId, phone: waId, updatedAt: now(), ...patch }, { merge: true });
  return ref;
}

async function logMessage(waId, id, message) {
  const ref = db().collection(CONV).doc(waId).collection('messages').doc(id);
  if (message.direction === 'in') {
    try {
      await ref.create({ ...message, createdAt: now() });
      return true;
    } catch (e) {
      if (String(e?.code) === '6' || /already exists/i.test(String(e?.message))) return false;
      throw e;
    }
  }
  await ref.set({ ...message, createdAt: now() }, { merge: true });
  return true;
}

async function notifyAdminsHandoff({ waId, name, lastText, userUid }) {
  try {
    await db().collection('adminLogs').add({
      action: 'whatsapp_handoff',
      targetUserId: userUid || null,
      targetUserName: name || waId,
      details: `طلب التحدث مع موظف على واتساب (${waId}): ${String(lastText || '').slice(0, 160)}`,
      timestamp: now(),
    });
  } catch (e) {
    console.warn('whatsapp handoff notify failed', e?.message);
  }
}


const BUILTIN_HANDOFF = ['خدمة العملاء', 'خدمه العملاء', 'خدمة عملاء', 'موظف'];
const COMPLAINT_WORDS = ['شكوى', 'شكوي', 'اشتكي', 'أشتكي', 'اشتكى', 'بلاغ', 'ابلغ', 'أبلغ', 'عاوز اشتكي', 'تظلم'];
const COMPLAINT_WAIT_MS = 30 * 60 * 1000;

const normWords = (t) => String(t || '').toLowerCase().replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
  .replace(/[^\u0621-\u064Aa-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !['ازاي', 'عاوز', 'عايز', 'انا', 'هو', 'هي', 'مين', 'ايه', 'علي', 'عن', 'من', 'في', 'ده', 'دي', 'لو', 'كده', 'ممكن', 'اللي'].includes(w));

let knowCache = { at: 0, v: [] };
/** قاعدة معرفة البوت: whatsappKnowledge (سؤال/جواب يديرها الأدمن) */
async function loadKnowledge() {
  if (Date.now() - knowCache.at < 60000) return knowCache.v;
  let v = [];
  try {
    const snap = await db().collection('whatsappKnowledge').where('enabled', '==', true).limit(200).get();
    v = snap.docs.map((d) => ({ id: d.id, question: String(d.data().question || '').trim(), answer: String(d.data().answer || '').trim(), keywords: cleanKeywords(d.data().keywords) })).filter((k) => k.question && k.answer);
  } catch (e) { console.warn('knowledge load failed', e?.message); }
  knowCache = { at: Date.now(), v };
  return v;
}

function matchKnowledge(text, list) {
  const q = new Set(normWords(text));
  if (!q.size) return null;
  let best = null; let bestScore = 0;
  for (const k of list || []) {
    const t = String(text || '').toLowerCase();
    let score = 0;
    for (const kw of k.keywords || []) if (kw && t.includes(kw)) score += 2;
    const kw = new Set(normWords(k.question + ' ' + (k.keywords || []).join(' ')));
    let common = 0; q.forEach((w) => { if (kw.has(w)) common += 1; });
    score += common;
    const need = Math.min(2, q.size);
    if (common >= need && score > bestScore) { bestScore = score; best = k; }
    else if (score >= 2 && (k.keywords || []).some((x) => x && t.includes(x)) && score > bestScore) { bestScore = score; best = k; }
  }
  return best;
}

/** 5-7 أسئلة مشابهة من داخل المنصة (قاعدة المعرفة + عناصر البوت) */
function suggestionsFor(text, settings, excludeId) {
  const pool = [];
  for (const k of settings.knowledge || []) pool.push({ id: 'k:' + k.id, label: k.question, words: new Set(normWords(k.question + ' ' + k.keywords.join(' '))) });
  for (const i of settings.botItems || []) if (i.title) pool.push({ id: 'i:' + i.id, label: i.title, words: new Set(normWords(i.title + ' ' + (i.keywords || []).join(' '))) });
  const q = new Set(normWords(text));
  const scored = pool.filter((p) => p.id !== excludeId && p.label).map((p) => { let c = 0; q.forEach((w) => { if (p.words.has(w)) c += 1; }); return { p, c }; });
  scored.sort((a, b) => b.c - a.c);
  const out = scored.slice(0, 7).map((x) => x.p.label);
  const uniq = [...new Set(out)];
  if (uniq.length < 3) return '';
  return 'اسأل كمان:\n' + uniq.slice(0, 5).map((x) => '• ' + x).join('\n');
}

async function sendPlain(io, waId, body, intent, extra = {}) {
  await io.text(waId, body);
  await upsertConversation(waId, { lastOutboundAt: now(), lastMessage: body, lastMessageAt: now(), lastIntent: intent, unread: 0, ...extra });
  await logMessage(waId, `out_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`, { direction: 'out', type: 'text', text: body, by: 'bot', status: 'sent', intent });
}

const complaintType = (t) => {
  const x = normWords(t).join(' ');
  if (/جروب|مجموع|جروبات/.test(x)) return 'groups';
  if (/كورس|دور|اشتراك/.test(x)) return 'courses';
  if (/محاضر|مفهم|جلسه|استفهام|تسجيل|مدرس/.test(x)) return 'lectures';
  if (/دفع|فلوس|رصيد|محفظ|استرداد|خصم/.test(x)) return 'payments';
  if (/تطبيق|موقع|مشكله|عطل/.test(x)) return 'technical';
  return 'general';
};

/** شكوى واتساب: تتسجل في whatsappComplaints برقم مرجعي وبتتربط بالحساب لو الرقم موثّق */
async function saveComplaint({ waId, name, text }) {
  let accs = [];
  try { accs = await smartMod.verifiedAccountsFor(waId); } catch (_) {}
  const linked = accs.length === 1 ? accs[0] : null;
  const ref = 'C' + String(Date.now()).slice(-7) + crypto.randomBytes(1).toString('hex').toUpperCase();
  await db().collection('whatsappComplaints').doc(ref).set({
    ref, phone: waId, contactName: name || '', text: String(text || '').slice(0, 2000), type: complaintType(text),
    userUid: linked ? linked.uid : null, userName: linked ? linked.name : '', verified: Boolean(linked), multipleAccounts: accs.length > 1,
    status: 'new', createdAt: now(), createdAtMs: Date.now(),
  });
  try {
    await db().collection('adminLogs').add({ action: 'whatsapp_complaint', targetUserId: linked ? linked.uid : null, targetUserName: name || waId, details: `شكوى جديدة على واتساب (${ref}): ${String(text || '').slice(0, 120)}`, timestamp: now() });
  } catch (_) {}
  return ref;
}

/** صفوف القائمة: اللي ظبطه الأدمن، أو الافتراضي */
function menuRowsOf(settings) {
  if (settings && Array.isArray(settings.botItems)) {
    const rows = settings.botItems
      .filter((m) => m.showInMenu && m.title)
      .map((m) => ({ id: m.id, title: m.title.slice(0, 24), description: m.description.slice(0, 72) }));
    const h = settings.handoff || {};
    if (h.enabled !== false && h.showInMenu !== false) rows.push({ id: 'human', title: String(!h.title || h.title === 'التحدث مع موظف' ? 'خدمة العملاء' : h.title).slice(0, 24), description: String(h.description || '').slice(0, 72) });
    return rows.slice(0, 10);
  }
  const items = settings && Array.isArray(settings.menuItems) ? settings.menuItems : [];
  if (!items.length) return MENU_ROWS;
  return items.map((m) => ({
    id: String(m.id),
    title: String(m.title).slice(0, 24),
    description: String(m.description || '').slice(0, 72),
  }));
}

/** يبعت رد البوت نص أو صورة بكابشن */
async function sendBotReply(io, waId, body, imageUrl) {
  if (imageUrl && typeof io.image === 'function') return io.image(waId, imageUrl, body);
  return io.text(waId, body);
}

function menuPayload(texts, name, rows) {
  const hello = name ? `أهلاً ${name} 👋` : 'أهلاً بيك 👋';
  return {
    header: 'فهمت — المساعد الآلي',
    body: `${hello}\n${texts.welcome.replace(/^أهلاً بيك في فهمت 👋\n?/, '')}`.slice(0, 1024),
    footer: 'اكتب «خدمة العملاء» في أي وقت للتحويل للدعم',
    button: 'اختار',
    rows: rows && rows.length ? rows : MENU_ROWS,
  };
}

/** ردود السؤال: answers[] الجديدة أو answer القديم */
function faqAnswers(faq) {
  if (!faq) return [];
  const list = Array.isArray(faq.answers) ? faq.answers : faq.answer ? [faq.answer] : [];
  return list.map((a) => String(a || '').trim()).filter(Boolean);
}

const pickOne = (arr) => arr[Math.floor(Math.random() * arr.length)];

/** أقصى عدد رسايل بتتبعت ورا بعض لخيار/سؤال واحد (حماية من الحظر) */
const MAX_STEPS = 8;

/** سلسلة الردود messages[] = [{ text, imageUrl }] — كل عنصر رسالة منفصلة بالترتيب */
function stepsOf(entry) {
  const list = entry && Array.isArray(entry.messages) ? entry.messages : [];
  return list
    .map((s) => ({
      text: String((s && s.text) || '').trim(),
      imageUrl: /^https?:\/\//.test(String((s && s.imageUrl) || '')) ? String(s.imageUrl) : '',
    }))
    .filter((s) => s.text || s.imageUrl)
    .slice(0, MAX_STEPS);
}

/** ردود السؤال: messages[] الجديدة، أو الشكل القديم (answers[] اختيار عشوائي + صورة واحدة) */
function faqSteps(faq) {
  const s = stepsOf(faq);
  if (s.length) return s;
  const answers = faqAnswers(faq);
  return answers.length ? [{ text: pickOne(answers), imageUrl: faq.imageUrl || '' }] : [];
}

/** يبعت الردود ورا بعض (الجسر بيحط فاصل قصير بينهم) ويسجّل كل رسالة */
async function sendSteps(io, waId, steps, extra = {}) {
  for (const step of steps) {
    await sendBotReply(io, waId, step.text, step.imageUrl);
    await logMessage(waId, `out_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`, {
      direction: 'out', type: step.imageUrl ? 'image' : 'text', text: step.text, imageUrl: step.imageUrl || '', by: 'bot', status: 'sent', ...extra,
    });
  }
  const last = steps[steps.length - 1] || {};
  await upsertConversation(waId, {
    lastOutboundAt: now(), lastMessage: last.text || '[صورة]', lastMessageAt: now(), unread: 0,
    ...(extra.intent ? { lastIntent: extra.intent } : {}),
  });
}

/**
 * يختار أقرب سؤال أضافه الأدمن بالكلمات المفتاحية.
 * الكلمات أقل من 3 حروف يتم تجاهلها (في، من، على...) عشان المطابقة متبقاش عشوائية.
 */
function matchFaq(text, faqs) {
  const t = ` ${String(text || '').toLowerCase()} `;
  let best = null;
  let bestScore = 0;
  for (const faq of faqs || []) {
    const steps = faqSteps(faq);
    if (!steps.length) continue;
    const answers = steps.map((s) => s.text).filter(Boolean);
    const q = String(faq.question || '').toLowerCase().trim();
    if (!q) continue;
    const words = q.split(/[\s,،\/\|]+/).map((w) => w.trim()).filter((w) => w.length >= 3);
    let score = 0;
    if (t.includes(q)) score += 5;
    for (const w of words) if (t.includes(w)) score += 1;
    if (score > bestScore) {
      bestScore = score;
      best = { faq, answers, steps };
    }
  }
  return bestScore >= 1 ? best : null;
}

/** مطابقة عناصر البوت الجديدة: أطول كلمة/جملة مفتاحية موجودة في الرسالة تكسب */
function matchItem(text, items) {
  const t = String(text || '').toLowerCase();
  let best = null;
  let bestScore = 0;
  for (const item of items || []) {
    const steps = stepsOf(item);
    if (!steps.length) continue;
    for (const k of item.keywords || []) {
      if (k && t.includes(k) && k.length > bestScore) { bestScore = k.length; best = { item, steps }; }
    }
  }
  return best;
}

async function replyFor({ intent, texts, extraFaqs }) {
  if (!intent) return { kind: 'text', body: texts.fallback };
  const faq = extraFaqs.find((f) => String(f.id || '') === intent);
  if (faq) {
    const answers = faqAnswers(faq);
    if (answers.length) return { kind: 'text', body: pickOne(answers) };
  }
  return { kind: 'text', body: texts[intent] || texts.fallback };
}

/** يبني ويرسل رد البوت. يرجّع { intent, handoff } */
async function runBot({ waId, text, name, settings, conversation, io = cloudIO, force = false }) {
  const texts = settings.texts;
  const lower = String(text || '').toLowerCase();
  const v2 = Array.isArray(settings.botItems);
  const extraHandoff = settings.handoffKeywords.some((k) => k && lower.includes(String(k).toLowerCase()));
  const handoffOn = !v2 || (settings.handoff || {}).enabled !== false;
  const intent = force ? 'human' : v2 ? (extraHandoff && handoffOn ? 'human' : null) : (extraHandoff ? 'human' : detectIntent(text));

  if (intent === 'human') {
    await io.text(waId, texts.handoff);
    await upsertConversation(waId, {
      status: 'human',
      botEnabled: false,
      handoff: true,
      handoffAt: now(),
      lastOutboundAt: now(),
      lastMessage: texts.handoff,
      lastMessageAt: now(),
      unread: 1,
    });
    await logMessage(waId, `out_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`, {
      direction: 'out', type: 'text', text: texts.handoff, by: 'bot', status: 'sent',
    });
    await notifyAdminsHandoff({ waId, name, lastText: text, userUid: conversation?.userUid });
    return { intent: 'human', handoff: true };
  }

  if (v2) {
    const hit = matchItem(text, settings.botItems);
    if (hit) {
      await sendSteps(io, waId, hit.steps, { intent: 'faq', faqId: hit.item.id });
      try { const sg = suggestionsFor(text, settings, 'i:' + hit.item.id); if (sg) await sendPlain(io, waId, sg, 'suggest'); } catch (e) { console.warn('suggest failed', e?.message); }
      return { intent: 'faq', faqId: hit.item.id, handoff: false };
    }
    const kn = matchKnowledge(text, settings.knowledge);
    if (kn) {
      await sendPlain(io, waId, kn.answer.slice(0, 1500), 'knowledge');
      try { const sg = suggestionsFor(text, settings, 'k:' + kn.id); if (sg) await sendPlain(io, waId, sg, 'suggest'); } catch (e) { console.warn('suggest failed', e?.message); }
      return { intent: 'knowledge', handoff: false };
    }
    if (/^(مشكله|مشكلة|مشاكل|عندي مشكله|عندي مشكلة|في مشكله|في مشكلة|مساعده|مساعدة|help)[\s؟?!.]*$/i.test(String(text || '').trim())) {
      await sendPlain(io, waId, 'مشكلتك في إيه؟ اكتب كلمة واحدة: محاضرة، دفع، أو حساب.', 'clarify');
      return { intent: 'clarify', handoff: false };
    }
    let fbText = texts.fallback; let fbIntent = 'fallback';
    try {
      const smart = await smartMod.loadSmart();
      const ai = await smartMod.aiReply({ text, settings, smart, waId });
      if (ai) { fbText = ai; fbIntent = 'ai'; }
    } catch (e) { console.warn('ai reply failed', e?.message); }
    await io.text(waId, fbText);
    await upsertConversation(waId, { lastOutboundAt: now(), lastMessage: fbText, lastMessageAt: now(), lastIntent: fbIntent, unread: 0 });
    await logMessage(waId, `out_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`, {
      direction: 'out', type: 'text', text: fbText, by: 'bot', status: 'sent', intent: fbIntent,
    });
    if (fbIntent !== 'ai') { try { const sg = suggestionsFor(text, settings, ''); if (sg) await sendPlain(io, waId, sg, 'suggest'); } catch (e) { console.warn('suggest failed', e?.message); } }
    return { intent: fbIntent, handoff: false };
  }

  // أسئلة الأدمن لها الأولوية على الردود الجاهزة
  const faqMatch = matchFaq(text, settings.extraFaqs);
  if (faqMatch) {
    await sendSteps(io, waId, faqMatch.steps, { intent: 'faq', faqId: faqMatch.faq.id || null });
    return { intent: 'faq', faqId: faqMatch.faq.id || null, handoff: false };
  }

  const reply = await replyFor({ intent, texts, extraFaqs: settings.extraFaqs });
  await io.text(waId, reply.body);
  await upsertConversation(waId, {
    lastOutboundAt: now(),
    lastMessage: reply.body,
    lastMessageAt: now(),
    lastIntent: intent || 'fallback',
    unread: 0,
  });
  await logMessage(waId, `out_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`, {
    direction: 'out', type: 'text', text: reply.body, by: 'bot', status: 'sent', intent: intent || 'fallback',
  });
  return { intent: intent || 'fallback', handoff: false };
}

/** الرد على اختيار من القائمة */
async function runMenuChoice({ waId, choiceId, settings, conversation, name, io = cloudIO }) {
  if (choiceId === 'human') return runBot({ waId, text: 'موظف', name, settings, conversation, io, force: true });
  if (choiceId === 'menu') {
    await io.list(waId, menuPayload(settings.texts, name, menuRowsOf(settings)));
    await upsertConversation(waId, { lastOutboundAt: now(), lastMessage: 'القائمة الرئيسية', lastMessageAt: now() });
    return { intent: 'menu' };
  }
  if (Array.isArray(settings.botItems)) {
    const it = settings.botItems.find((m) => String(m.id) === String(choiceId));
    const st = it ? stepsOf(it) : [];
    if (st.length) { await sendSteps(io, waId, st, { intent: choiceId }); return { intent: choiceId }; }
    await io.text(waId, settings.texts.fallback);
    return { intent: 'fallback' };
  }
  const customItem = (settings.menuItems || []).find((m) => String(m.id) === String(choiceId)
    && (stepsOf(m).length || String(m.answer || '').trim() || m.imageUrl));
  let steps;
  if (customItem) {
    steps = stepsOf(customItem);
    if (!steps.length) steps = [{ text: String(customItem.answer || '').trim() || String(customItem.title), imageUrl: customItem.imageUrl || '' }];
  } else {
    const faq = (settings.extraFaqs || []).find((f) => String(f.id || '') === String(choiceId));
    const faqS = faq ? faqSteps(faq) : [];
    if (faqS.length) steps = faqS;
    else {
      const reply = await replyFor({ intent: choiceId, texts: settings.texts, extraFaqs: settings.extraFaqs });
      steps = [{ text: reply.body, imageUrl: '' }];
    }
  }
  await sendSteps(io, waId, steps, { intent: choiceId });
  return { intent: choiceId };
}

/** يحوّل رسالة واتساب الواردة إلى نص/اختيار */
function extractInbound(m) {
  if (!m) return null;
  if (m.type === 'text') return { kind: 'text', text: m.text?.body || '' };
  if (m.type === 'interactive') {
    const list = m.interactive?.list_reply;
    const btn = m.interactive?.button_reply;
    if (list) return { kind: 'choice', choiceId: list.id, text: list.title || '' };
    if (btn) return { kind: 'choice', choiceId: btn.id, text: btn.title || '' };
  }
  if (m.type === 'button') return { kind: 'choice', choiceId: m.button?.payload || '', text: m.button?.text || '' };
  if (m.type === 'reaction') return { kind: 'skip' };
  const label = m.type === 'image' ? '[صورة]' : m.type === 'audio' ? '[رسالة صوتية]' : m.type === 'document' ? `[ملف: ${m.document?.filename || ''}]` : m.type === 'location' ? '[موقع]' : `[${m.type}]`;
  return { kind: 'other', text: label };
}


// ===== توثيق الرقم برسالة واردة: المستخدم يبعت «كود التحقق» والبوت يرد بالكود في نفس المحادثة =====
const INBOUND_OTP_TRIGGER = /^كود\s*التحقق[.!؟?]*$/;
const inboundOtpFallbackRate = new Map(); // رقم -> آخر رد "مفيش طلب" (تصفير عند كل إعادة نشر، مقبول)

async function replyInboundOtp({ waId, io }) {
  let d = null;
  let ref = null;
  try {
    ref = db().collection('whatsappOtps').doc(waId);
    const snap = await ref.get();
    d = snap.exists ? snap.data() : null;
  } catch (e) {
    console.error('inbound otp lookup failed', e);
    return;
  }
  const expMs = d && d.expiresAt && typeof d.expiresAt.toMillis === 'function' ? d.expiresAt.toMillis() : 0;
  if (d && d.channel === 'inbound' && d.plain && expMs > Date.now()) {
    const replies = Number(d.inboundReplies || 0);
    if (replies < 3) {
      await ref.set({ inboundReplies: replies + 1, lastInboundReplyAt: now() }, { merge: true }).catch(() => {});
      await io.text(waId, `كود التحقق بتاعك: ${d.plain}\nصالح 5 دقايق. ارجع للمنصة واكتبه في خانة التوثيق.`);
    } else {
      await io.text(waId, 'كودك اتبعت في المحادثة دي قبل كده. لو مش لاقيه، اطلب كود جديد من صفحة التوثيق في المنصة.');
    }
    return;
  }
  // مفيش طلب شغال للرقم ده: رد إرشادي واحد كل دقيقتين بحد أقصى
  const last = inboundOtpFallbackRate.get(waId) || 0;
  if (Date.now() - last >= 2 * 60 * 1000) {
    inboundOtpFallbackRate.set(waId, Date.now());
    if (inboundOtpFallbackRate.size > 500) inboundOtpFallbackRate.delete(inboundOtpFallbackRate.keys().next().value);
    await io.text(waId, 'مفيش طلب كود توثيق شغال للرقم ده. افتح المنصة واطلب التوثيق الأول، وبعدين ابعت «كود التحقق» هنا.');
  }
}

/**
 * رسالة واردة من خدمة الربط (whatsapp-web.js) — نفس منطق البوت لكن بدون Cloud API:
 * يرجّع الردود في المصفوفة replies عشان الخدمة تبعتهم من جلستها.
 */
async function handleBridgeMessage({ from, name, text, messageId, type, choiceId }) {
  const waId = normalizePhone(from);
  if (!waId) return { ok: false, error: 'no_sender', replies: [] };

  // طلب كود التوثيق من نفس المحادثة: أولوية على أي منطق بوت تاني (شغال حتى لو المحادثة محوّلة للدعم)
  if (!choiceId && (!type || type === 'text') && INBOUND_OTP_TRIGGER.test(String(text || '').trim())) {
    const otpIo = collectorIO();
    await replyInboundOtp({ waId, io: otpIo });
    return { ok: true, inboundOtp: true, replies: otpIo.out };
  }

  const id = String(messageId || `web_${waId}_${Date.now()}`);
  let m;
  if (choiceId) {
    m = { from: waId, id, type: 'interactive', interactive: { list_reply: { id: String(choiceId), title: String(text || '') } } };
  } else if (type && type !== 'text') {
    m = { from: waId, id, type: String(type) };
  } else {
    m = { from: waId, id, type: 'text', text: { body: String(text || '') } };
  }

  const io = collectorIO();
  const result = await handleMessage({
    m,
    contactName: name || '',
    metadata: { phone_number_id: 'bridge', display_phone_number: '' },
    io,
    channel: 'web',
  });
  return { ok: true, ...result, replies: io.out };
}

/** المعالجة الكاملة لرسالة واحدة واردة */
async function handleMessage({ m, contactName, metadata, io = cloudIO, channel = 'cloud' }) {
  const waId = normalizePhone(m.from);
  if (!waId) return { skipped: 'no_sender' };

  const inbound = extractInbound(m);
  if (!inbound || inbound.kind === 'skip') return { skipped: 'reaction' };

  const { data: conversation } = await getConversation(waId);
  const platformUser = conversation?.userUid ? { uid: conversation.userUid, name: conversation.userName, role: conversation.userRole } : await findPlatformUser(waId);

  const created = await logMessage(waId, String(m.id), {
    direction: 'in',
    type: m.type || 'text',
    text: inbound.text || '',
    waMessageId: String(m.id),
    from: waId,
    status: 'received',
    meta: { phoneNumberId: metadata?.phone_number_id || '', displayPhone: metadata?.display_phone_number || '' },
  });
  if (!created) return { skipped: 'duplicate' };

  // المحادثة مقفولة من لوحة التحكم؟
  const wasClosed = Boolean(conversation && conversation.status === CLOSED_STATUS);

  // بعد الإغلاق: لو طلبنا تقييم من العميل، أول رسالة ممكن تكون التقييم نفسه — بنسجّله
  // ونرجّع شكر، والمحادثة تفضل مقفولة. أي رسالة تانية معناها إن العميل رجع يتكلم:
  // بنفتح محادثة جديدة بدل ما نرمي رسالته أو نسكت.
  if (wasClosed && inbound.kind === 'text') {
    const askedAt = Number(conversation.awaitRatingAt || 0);
    const awaitingRating = askedAt > 0 && Date.now() - askedAt < RATING_WINDOW_MS;
    const parsed = awaitingRating ? parseRating(inbound.text) : null;
    if (parsed) {
      const rating = {
        stars: parsed.stars,
        note: parsed.note,
        by: 'customer',
        byName: contactName || conversation.name || '',
        byUid: platformUser?.uid || conversation.userUid || null,
        atMs: Date.now(),
      };
      await upsertConversation(waId, {
        waId,
        phone: waId,
        rating,
        customerRating: rating,
        ratings: admin.firestore.FieldValue.arrayUnion(rating),
        awaitRatingAt: 0,
        lastInboundAt: now(),
        lastMessage: inbound.text || '',
        lastMessageAt: now(),
        unread: 0,
      });
      try {
        await io.text(waId, RATING_THANKS_TEXT);
        await logMessage(waId, `out_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`, {
          direction: 'out', type: 'text', text: RATING_THANKS_TEXT, by: 'bot', status: 'sent', intent: 'rating_thanks',
        });
      } catch (e) { console.warn('rating thanks failed', e?.message); }
      return { stored: true, intent: 'rating_captured', stars: parsed.stars };
    }
  }

  // رسالة جديدة بعد الإغلاق = محادثة جديدة (جلسة جديدة بنفس رقم العميل)
  const reopened = wasClosed;
  const fresh = !conversation || reopened;

  // الرسالة محتاجة موظف؟ (المحادثة محوّلة أو البوت مقفول فيها) — المحادثة المقفولة بتتفتح من جديد فوق
  const humanMode = Boolean(conversation && !reopened && (conversation.status === 'human' || conversation.botEnabled === false || conversation.handoff === true));

  await upsertConversation(waId, {
    waId,
    phone: waId,
    name: contactName || conversation?.name || '',
    ...(platformUser?.uid ? { userUid: platformUser.uid, userName: platformUser.name || '', userRole: platformUser.role || '' } : {}),
    lastInboundAt: now(),
    lastMessage: inbound.text || '',
    lastMessageAt: now(),
    ...(conversation ? {} : {
      createdAt: now(),
      status: 'bot',
      botEnabled: true,
      handoff: false,
      sessionId: newSessionId(),
      sessionStartedAt: now(),
      sessionStartedAtMs: Date.now(),
      sessionsCount: 1,
    }),
    ...(reopened ? {
      status: 'bot',
      botEnabled: true,
      handoff: false,
      closedAt: null,
      closedAtMs: 0,
      closedBy: '',
      closedByUid: null,
      awaitRatingAt: 0,
      sessionId: newSessionId(),
      sessionStartedAt: now(),
      sessionStartedAtMs: Date.now(),
      sessionsCount: admin.firestore.FieldValue.increment(1),
    } : {}),
    channel,
    // عدّاد غير المقروء للأدمن: بيزيد بس في المحادثات اللي محتاجة تدخل بشري
    unread: humanMode ? admin.firestore.FieldValue.increment(1) : 0,
  });

  if (reopened) {
    const closedMs = Number(conversation.closedAtMs || 0);
    const when = closedMs ? new Date(closedMs).toLocaleString('ar-EG', { timeZone: 'Africa/Cairo' }) : '';
    const prevStars = Number(conversation.rating?.stars || 0);
    const line = `محادثة جديدة بعد إغلاق سابقة${when ? ` (${when})` : ''}${prevStars ? ` — التقييم السابق ${starsLabel(prevStars)}` : ''}`;
    try {
      await logMessage(waId, `sys_${Date.now()}`, { direction: 'out', type: 'system', text: line, by: 'system', status: 'sent' });
    } catch (e) { console.warn('reopen log failed', e?.message); }
  }

  await io.markRead(String(m.id));

  // المحادثة محوّلة لموظف أو البوت مقفول: نسجل الرسالة فقط والأدمن يرد
  if (humanMode) {
    return { stored: true, humanMode: true };
  }

  const settings = await loadBotSettings();
  if (!settings.enabled || !config().botEnabled) return { stored: true, botOff: true };

  if (inbound.kind === 'other') {
    await io.text(waId, settings.texts.nonText);
    await upsertConversation(waId, { lastOutboundAt: now(), lastMessage: settings.texts.nonText, lastMessageAt: now() });
    return { stored: true, intent: 'nonText' };
  }

  // شكوى موجّهة للحسابات الموثّقة (أسئلة حسب النوع + ربط بجلسة). مفيش أي إجراء تلقائي: الأدمن البشري هو اللي يعتمد أو يرجّع.
  if (inbound.kind === 'text') {
    const fl = conversation?.complaintFlow;
    const flowActive = Boolean(fl && fl.at && Date.now() - Number(fl.at) < COMPLAINT_WAIT_MS);
    const tlc = String(inbound.text || '').toLowerCase();
    const wantsC2 = COMPLAINT_WORDS.some((w) => tlc.includes(w));
    if (flowActive || wantsC2) {
      try {
        let linkedAcc = null;
        const accs = await smartMod.verifiedAccountsFor(waId);
        if (accs.length === 1) linkedAcc = accs[0];
        if (linkedAcc) {
          const r = await flowMod.turn({ waId, name: platformUser?.name || contactName || '', text: inbound.text, flow: flowActive ? fl : null, linked: linkedAcc, start: wantsC2 });
          if (r) {
            if (r.handoff) {
              await upsertConversation(waId, { complaintFlow: null });
              return { stored: true, ...(await runBot({ waId, text: 'خدمة العملاء', name: platformUser?.name || contactName, settings, conversation, io, force: true })) };
            }
            await sendPlain(io, waId, r.reply, 'complaint_flow', { complaintFlow: r.flow });
            return { stored: true, intent: 'complaint_flow' };
          }
        }
      } catch (e) { console.warn('complaint flow v2 failed', e?.message); }
    }
  }

  // شكاوى واتساب: كلمة شكوى -> نطلب التفاصيل -> الرسالة اللي بعدها تتسجل
  if (inbound.kind === 'text') {
    const tl = String(inbound.text || '').toLowerCase();
    const waitMs = Number(conversation?.awaitComplaintAt || 0);
    const awaitingC = waitMs && Date.now() - waitMs < COMPLAINT_WAIT_MS;
    const cancel = /^(الغاء|إلغاء|الغي|إلغي|cancel)$/i.test(tl.trim());
    const wantsC = COMPLAINT_WORDS.some((w) => tl.includes(w));
    try {
      if (awaitingC && cancel) {
        await sendPlain(io, waId, 'تمام، لغيت الشكوى. لو احتجت أي حاجة اكتب سؤالك أو «خدمة العملاء».', 'complaint_cancel', { awaitComplaintAt: 0 });
        return { stored: true, intent: 'complaint_cancel' };
      }
      if (awaitingC && !wantsC || awaitingC && tl.trim().length > 25) {
        const ref = await saveComplaint({ waId, name: platformUser?.name || contactName || '', text: inbound.text });
        await sendPlain(io, waId, `استلمنا شكوتك ✅\nرقم الشكوى: ${ref}\nفريق الإدارة هيراجعها ويتخذ اللازم، واحتفظ بالرقم للمتابعة.`, 'complaint_saved', { awaitComplaintAt: 0 });
        return { stored: true, intent: 'complaint_saved' };
      }
      if (wantsC && !awaitingC) {
        if (tl.trim().length > 40) {
          const ref = await saveComplaint({ waId, name: platformUser?.name || contactName || '', text: inbound.text });
          await sendPlain(io, waId, `استلمنا شكوتك ✅\nرقم الشكوى: ${ref}\nفريق الإدارة هيراجعها ويتخذ اللازم، واحتفظ بالرقم للمتابعة.`, 'complaint_saved', { awaitComplaintAt: 0 });
          return { stored: true, intent: 'complaint_saved' };
        }
        await sendPlain(io, waId, 'آسفين لأي إزعاج 🙏 اكتب شكوتك في رسالة واحدة بالتفاصيل (اسم المُفَهِّم أو الكورس أو الجروب، وإيه اللي حصل وإمتى). ولو غيرت رأيك اكتب «إلغاء».', 'complaint_ask', { awaitComplaintAt: Date.now() });
        return { stored: true, intent: 'complaint_ask' };
      }
    } catch (e) { console.warn('complaint flow failed', e?.message); }
  }

  // "رصيد حسابي": رد ثابت من السيرفر بعد مطابقة الرقم المتحقق (انظر whatsapp-smart.js)، بدون ذكاء اصطناعي
  if (inbound.kind === 'text') {
    let smart = null;
    try { smart = await smartMod.loadSmart(); } catch (_) {}
    const awaitMs = Number(conversation?.awaitBalanceIdAt || 0);
    const awaiting = smart && smart.wallet.enabled && awaitMs && Date.now() - awaitMs < 10 * 60 * 1000;
    const idReply = awaiting && !smartMod.isBalanceAsk(inbound.text, smart) && smartMod.looksLikeId(inbound.text);
    if (smart && (idReply || smartMod.isBalanceAsk(inbound.text, smart))) {
      let body = smart.wallet.notLinkedText; let awaitNext = 0;
      try {
        if (idReply) { const r = await smartMod.balanceByIdReply(waId, inbound.text, smart); body = r.text; awaitNext = r.done ? 0 : awaitMs; }
        else { const r = await smartMod.balanceReply(waId, smart); body = r.text; awaitNext = r.awaitId ? Date.now() : 0; }
      } catch (e) { console.warn('balance reply failed', e?.message); }
      await io.text(waId, body);
      await upsertConversation(waId, { lastOutboundAt: now(), lastMessage: 'رد الرصيد', lastMessageAt: now(), lastIntent: 'balance', unread: 0, awaitBalanceIdAt: awaitNext });
      await logMessage(waId, `out_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`, { direction: 'out', type: 'text', text: 'رد الرصيد (مخفي)', by: 'bot', status: 'sent', intent: 'balance' });
      return { stored: true, intent: 'balance' };
    }
  }

  // أول رسالة في المحادثة: نعرض القائمة
  const isFirst = fresh;
  const hasMatch = Array.isArray(settings.botItems)
    ? Boolean(matchItem(inbound.text, settings.botItems)) || (settings.handoff?.enabled !== false && settings.handoffKeywords.some((k) => k && String(inbound.text || '').toLowerCase().includes(String(k).toLowerCase())))
    : Boolean(detectIntent(inbound.text));
  if (isFirst && inbound.kind === 'text' && !hasMatch) {
    const name = platformUser?.name || contactName || '';
    await io.list(waId, menuPayload(settings.texts, name, menuRowsOf(settings)));
    await upsertConversation(waId, { lastOutboundAt: now(), lastMessage: 'القائمة الرئيسية', lastMessageAt: now() });
    return { stored: true, intent: 'menu' };
  }

  if (inbound.kind === 'choice' && inbound.choiceId) {
    return { stored: true, ...(await runMenuChoice({ waId, choiceId: inbound.choiceId, settings, conversation, name: platformUser?.name || contactName, io })) };
  }

  return { stored: true, ...(await runBot({ waId, text: inbound.text, name: platformUser?.name || contactName, settings, conversation, io })) };
}

/** معالجة حالة تسليم/قراءة رسالة صادرة */
async function handleStatus(s) {
  try {
    const waId = normalizePhone(s.recipient_id);
    if (!waId || !s.id) return;
    const ref = db().collection(CONV).doc(waId).collection('messages').doc(String(s.id));
    const snap = await ref.get();
    if (!snap.exists) return;
    await ref.set({ status: String(s.status || ''), statusUpdatedAt: now(), ...(s.errors ? { errors: s.errors } : {}) }, { merge: true });
  } catch (e) {
    console.warn('whatsapp status update failed', e?.message);
  }
}

/** نقطة الدخول من الـ webhook */
async function handleWebhook(body) {
  const results = [];
  const entries = Array.isArray(body?.entry) ? body.entry : [];
  for (const entry of entries) {
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const change of changes) {
      const value = change?.value || {};
      const contactName = value?.contacts?.[0]?.profile?.name || '';
      const messages = Array.isArray(value?.messages) ? value.messages : [];
      const statuses = Array.isArray(value?.statuses) ? value.statuses : [];
      for (const s of statuses) {
        await handleStatus(s);
      }
      for (const m of messages) {
        try {
          results.push(await handleMessage({ m, contactName, metadata: value.metadata }));
        } catch (e) {
          console.error('whatsapp message handling failed', e?.message, e?.graph || '');
          results.push({ error: String(e?.message || e) });
        }
      }
    }
  }
  return { handled: results.length, results };
}

/** رد الأدمن من لوحة التحكم (داخل نافذة 24 ساعة) */
async function sendAdminReply({ waId, text, imageUrl, actor }) {
  const phone = normalizePhone(waId);
  const img = typeof imageUrl === 'string' && /^https?:\/\//.test(imageUrl) ? imageUrl : '';
  if (!phone || (!String(text || '').trim() && !img)) {
    const e = new Error('رقم أو نص غير صالح');
    e.code = 'invalid-argument';
    throw e;
  }
  const { data: conversation } = await getConversation(phone);
  if (!conversation) {
    const e = new Error('المحادثة غير موجودة');
    e.code = 'not-found';
    throw e;
  }
  const body = String(text || '').slice(0, 4096);

  // محادثات الواتساب غير الرسمي (bridge): الإرسال من الخدمة نفسها عبر outbox
  if (conversation.channel === 'web') {
    const outRef = db().collection('whatsappOutbox').doc();
    await outRef.set({
      waId: phone,
      text: body,
      imageUrl: img,
      by: actor?.fullName || actor?.email || actor?.uid || '',
      actorUid: actor?.uid || null,
      status: 'pending',
      channel: 'web',
      createdAt: now(),
    });
    await logMessage(phone, `out_${outRef.id}`, {
      direction: 'out', type: img ? 'image' : 'text', text: body, imageUrl: img, by: 'human',
      actorUid: actor?.uid || null, actorName: actor?.fullName || actor?.email || '', status: 'queued',
    });
    await upsertConversation(phone, {
      status: 'human', botEnabled: false, handoff: true,
      lastOutboundAt: now(), lastMessage: body, lastMessageAt: now(), unread: 0,
      lastHumanReplyBy: actor?.fullName || actor?.email || actor?.uid || '',
    });
    return { ok: true, queued: true, outboxId: outRef.id };
  }

  const lastInbound = conversation.lastInboundAt?.toDate ? conversation.lastInboundAt.toDate().getTime() : 0;
  if (lastInbound && Date.now() - lastInbound > WINDOW_MS) {
    const e = new Error('window_closed');
    e.code = 'failed-precondition';
    throw e;
  }

  const res = await sendText(phone, img ? [body, img].filter(Boolean).join('\n') : body);
  const waMessageId = res?.messages?.[0]?.id || `out_${Date.now()}`;

  await logMessage(phone, String(waMessageId), {
    direction: 'out', type: 'text', text: body, by: 'human',
    actorUid: actor?.uid || null, actorName: actor?.fullName || actor?.email || '', status: 'sent',
  });
  await upsertConversation(phone, {
    status: 'human', botEnabled: false, handoff: true,
    lastOutboundAt: now(), lastMessage: body, lastMessageAt: now(), unread: 0,
    lastHumanReplyBy: actor?.fullName || actor?.email || actor?.uid || '',
  });
  try {
    await db().collection('adminLogs').add({
      action: 'whatsapp_reply',
      targetUserName: conversation.name || phone,
      details: `رد واتساب على ${phone}: ${body.slice(0, 120)}`,
      adminUid: actor?.uid || null,
      timestamp: now(),
    });
  } catch (e) { /* السجل اختياري */ }
  return { ok: true, waMessageId };
}

/** إرسال نص للعميل على قناته (Cloud API أو طابور الواتساب غير الرسمي) */
async function sendToCustomer(conversation, phone, body) {
  if (conversation?.channel === 'web') {
    const outRef = db().collection('whatsappOutbox').doc();
    await outRef.set({
      waId: phone,
      text: body,
      imageUrl: '',
      by: 'system',
      actorUid: null,
      status: 'pending',
      channel: 'web',
      createdAt: now(),
    });
    return { queued: true, outboxId: outRef.id };
  }
  return sendText(phone, body);
}

/**
 * إغلاق محادثة من لوحة التحكم + تسجيل تقييمها (نجوم وملاحظة).
 * close=false يضيف/يحدّث التقييم بس من غير ما يغيّر حالة المحادثة.
 * askCustomer=true يبعت للعميل طلب تقييم، وردّه بعدها بيتسجل كتقييم عميل.
 * أول رسالة جديدة بعد الإغلاق بتفتح محادثة جديدة (شوف handleMessage).
 */
async function closeConversation({ waId, stars, note, actor, askCustomer = false, close = true }) {
  const phone = normalizePhone(waId);
  if (!phone) {
    const e = new Error('رقم غير صالح');
    e.code = 'invalid-argument';
    throw e;
  }
  const { data: conversation } = await getConversation(phone);
  if (!conversation) {
    const e = new Error('المحادثة غير موجودة');
    e.code = 'not-found';
    throw e;
  }

  const rawStars = Number(stars);
  const starsNum = Number.isFinite(rawStars) ? Math.max(0, Math.min(5, Math.round(rawStars))) : 0;
  const noteText = String(note || '').trim().slice(0, 500);
  const actorName = String(actor?.fullName || actor?.email || actor?.uid || '').slice(0, 120);
  const atMs = Date.now();
  const rating = (starsNum > 0 || noteText) ? {
    stars: starsNum,
    note: noteText,
    by: 'admin',
    byName: actorName,
    byUid: actor?.uid || null,
    atMs,
  } : null;

  const patch = {
    ...(close ? {
      status: CLOSED_STATUS,
      botEnabled: false,
      handoff: false,
      unread: 0,
      closedAt: now(),
      closedAtMs: atMs,
      closedBy: actorName,
      closedByUid: actor?.uid || null,
      awaitRatingAt: askCustomer ? atMs : 0,
    } : {}),
    ...(rating ? { rating, ratings: admin.firestore.FieldValue.arrayUnion(rating) } : {}),
  };
  await upsertConversation(phone, patch);

  if (close) {
    const line = rating
      ? `تم إغلاق المحادثة — تقييم الموظف: ${starsLabel(rating.stars)}${rating.note ? ` (${rating.note})` : ''}`
      : 'تم إغلاق المحادثة';
    try {
      await logMessage(phone, `sys_${atMs}`, { direction: 'out', type: 'system', text: line, by: 'system', status: 'sent' });
    } catch (e) { console.warn('close log failed', e?.message); }
  }

  let asked = false;
  let askError = '';
  if (close && askCustomer) {
    try {
      await sendToCustomer(conversation, phone, RATING_ASK_TEXT);
      asked = true;
      await logMessage(phone, `out_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`, {
        direction: 'out', type: 'text', text: RATING_ASK_TEXT, by: 'bot', status: 'sent', intent: 'rating_ask',
      });
      await upsertConversation(phone, { lastOutboundAt: now(), lastMessage: RATING_ASK_TEXT, lastMessageAt: now() });
    } catch (e) {
      askError = String(e?.message || e).slice(0, 200);
      console.warn('rating ask failed', askError);
    }
  }

  try {
    await db().collection('adminLogs').add({
      action: close ? 'whatsapp_close' : 'whatsapp_rating',
      targetUserName: conversation.name || phone,
      details: `${close ? 'إغلاق' : 'تقييم'} محادثة واتساب ${phone}${rating ? ` — ${rating.stars}/5` : ''}${rating?.note ? ` — ${rating.note.slice(0, 120)}` : ''}`,
      adminUid: actor?.uid || null,
      timestamp: now(),
    });
  } catch (e) { /* السجل اختياري */ }

  return { ok: true, closed: Boolean(close), rating, asked, askError };
}

/** حالة الإعداد (تظهر في صفحة /api/whatsapp/setup) */
async function setupStatus() {
  const cfg = config();
  const out = {
    env: {
      WHATSAPP_ACCESS_TOKEN: Boolean(cfg.token),
      WHATSAPP_PHONE_NUMBER_ID: Boolean(cfg.phoneNumberId),
      WHATSAPP_BUSINESS_ACCOUNT_ID: Boolean(cfg.wabaId),
      WHATSAPP_VERIFY_TOKEN: Boolean(cfg.verifyToken),
      WHATSAPP_APP_SECRET: Boolean(cfg.appSecret),
    },
    graphVersion: cfg.graphVersion,
    botEnabled: cfg.botEnabled,
  };
  if (cfg.token && cfg.phoneNumberId) {
    try {
      const info = await graph(`${cfg.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating,code_verification_status`, 'GET');
      out.phone = info;
    } catch (e) { out.phone = { error: e.message }; }
  }
  if (cfg.token && cfg.wabaId) {
    try {
      const subs = await graph(`${cfg.wabaId}/subscribed_apps`, 'GET');
      out.subscribedApps = subs;
    } catch (e) { out.subscribedApps = { error: e.message }; }
  }
  return out;
}

/** اشتراك تطبيق ميتا في الـ WABA (الخطوة اللي الناس بتنساها) */
async function subscribeApp() {
  const { wabaId } = config();
  if (!wabaId) throw new Error('WHATSAPP_BUSINESS_ACCOUNT_ID غير مضبوط');
  return graph(`${wabaId}/subscribed_apps`, 'POST', {});
}

module.exports = {
  verifySignature,
  handleWebhook,
  handleBridgeMessage,
  sendAdminReply,
  closeConversation,
  parseRating,
  starsLabel,
  setupStatus,
  subscribeApp,
  sendText,
  sendList,
  config,
  normalizePhone,
  matchFaq,
  stepsOf,
  faqSteps,
  DEFAULT_TEXT,
  MENU_ROWS,
};
