'use strict';

/**
 * ذكاء بوت واتساب: (1) "رصيد حسابي" (2) رد الذكاء الاصطناعي على أسئلة نطاق المنصة.
 * الخصوصية:
 *  - الرصيد يُرسل فقط لرقم مطابق لحساب واحد بالظبط ومتحقق منه (phoneVerified=true).
 *  - لو الرقم مكرر في أكثر من حساب، أو غير متحقق، أو غير مربوط: نفس الرد الثابت بدون أي تفصيل.
 *  - الذكاء الاصطناعي لا يستلم أي بيانات حساب ولا رصيد، فقط نص السؤال وتعليمات الأدمن.
 *  - كل طلب رصيد يُسجَّل للأدمن (رقم مُقنَّع + النتيجة + الوقت)، بدون تسجيل قيمة الرصيد.
 */

const admin = require('firebase-admin');
const db = () => admin.firestore();
// الرصيد محسوب من الدفتر (payments_ledger) — مفيش رصيد مخزّن
const { availableBalance } = require('./wallet-balance');
const FV = admin.firestore.FieldValue;

const SMART_DOC = ['settings', 'whatsappSmart'];

const DEFAULTS = {
  wallet: {
    enabled: true,
    keywords: ['رصيد حسابي', 'رصيدي', 'كام رصيدي', 'رصيد المحفظة', 'رصيد محفظتي', 'فلوسي', 'عايز اعرف رصيدي', 'عاوز اعرف رصيدي', 'رصيد حسابى'],
    replyText: 'أهلاً {name} 👋\nرصيدك المتاح في المحفظة: {balance} جنيه.\nالشحن من صفحة «المحفظة» في حسابك على الموقع أو التطبيق — بتحوّل من باي موب (Paymob) بكارت أو محفظة إلكترونية، والرصيد بيزيد بعد تأكيد العملية. وتقدر تدفع من الرصيد في الكورسات والجلسات.',
    askIdText: 'الرقم ده مربوط بأكتر من حساب. ابعتلي الرقم التعريفي (ID) بتاع الحساب اللي عايز رصيده، هتلاقيه في صفحة الملف الشخصي على المنصة.',
    maxAttempts: 3,
    notLinkedText: 'الرقم ده مش مربوط بحساب متحقق منه على المنصة. ادخل حسابك من الموقع وأكّد رقم الواتساب، وبعدها اسأل تاني عن رصيدك.',
  },
  ai: {
    enabled: false,
    instructions: 'أنت مساعد منصة "فهمت" التعليمية (منصة استفهام وحل أسئلة للطلبة). جاوب بالعامية المصرية باختصار ولطف عن أسئلة المنصة فقط: الحجز والجلسات والمدفوعات والمحفظة والدعم. لو السؤال ملوش علاقة بالمنصة اعتذر بلطف وقل إنك بتساعد في المنصة بس. ما تخترعش أسعار أو مواعيد أو سياسات مش مذكورة في المعلومات اللي معاك؛ لو مش متأكد قل إن موظف الدعم هيساعده وأعرض عليه التحدث مع موظف.',
    refuseText: 'أنا بساعد في أسئلة منصة فهمت بس 🙏 تقدر تكتب "قائمة" عشان تشوف الخيارات، أو "خدمة العملاء" للتحدث مع الدعم.',
    general: true,
    dailyLimit: 10,
    model: 'gemini-2.5-flash',
  },
};

const digits = (v) => String(v || '')
  .replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x660))
  .replace(/[\u06F0-\u06F9]/g, (c) => String(c.charCodeAt(0) - 0x6f0))
  .replace(/\D/g, '');

/** يوحّد رقم واتساب/الحساب لصيغة دولية مصرية بدون + (0 أو 00 أو +20 كلها تتحول لـ 20xxxxxxxxxx) */
function canonPhone(raw) {
  let d = digits(raw);
  if (!d) return '';
  if (d.startsWith('00')) d = d.slice(2);
  else if (d.startsWith('0') && d.length === 11) d = '20' + d.slice(1);
  else if (d.length === 10 && d.startsWith('1')) d = '20' + d;
  return d;
}

const normAr = (s) => String(s || '').toLowerCase()
  .replace(/[\u064B-\u0652\u0640]/g, '')
  .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
  .replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();

const cleanList = (v) => {
  const arr = Array.isArray(v) ? v : String(v || '').split(/[\n,،;؛|]+/);
  return [...new Set(arr.map((k) => String(k || '').trim()).filter(Boolean))].slice(0, 40);
};

let cache = { at: 0, v: null };
async function loadSmart(force) {
  if (!force && cache.v && Date.now() - cache.at < 30000) return cache.v;
  let d = {};
  try { d = (await db().collection(SMART_DOC[0]).doc(SMART_DOC[1]).get()).data() || {}; } catch (_) {}
  const w = d.wallet || {}; const a = d.ai || {};
  const v = {
    wallet: {
      enabled: w.enabled !== false,
      keywords: cleanList(w.keywords).length ? cleanList(w.keywords) : DEFAULTS.wallet.keywords,
      replyText: String(w.replyText || '').trim() || DEFAULTS.wallet.replyText,
      notLinkedText: String(w.notLinkedText || '').trim() || DEFAULTS.wallet.notLinkedText,
      askIdText: String(w.askIdText || '').trim() || DEFAULTS.wallet.askIdText,
      maxAttempts: Math.max(1, Math.min(10, Number(w.maxAttempts) || DEFAULTS.wallet.maxAttempts)),
    },
    ai: {
      enabled: a.enabled === true,
      instructions: String(a.instructions || '').trim() || DEFAULTS.ai.instructions,
      refuseText: String(a.refuseText || '').trim() || DEFAULTS.ai.refuseText,
      general: a.general !== false,
      dailyLimit: Math.max(1, Math.min(100, Number(a.dailyLimit) || DEFAULTS.ai.dailyLimit)),
      model: String(a.model || '').trim() || DEFAULTS.ai.model,
    },
  };
  cache = { at: Date.now(), v };
  return v;
}
const resetCache = () => { cache = { at: 0, v: null }; };

/** هل الرسالة سؤال عن الرصيد؟ مطابقة صارمة: الرسالة قصيرة وتحتوي عبارة من القائمة */
function isBalanceAsk(text, smart) {
  if (!smart.wallet.enabled) return false;
  const t = normAr(text);
  if (!t || t.length > 50) return false;
  return smart.wallet.keywords.some((k) => { const n = normAr(k); return n && t.includes(n); });
}

const maskPhone = (p) => (p.length > 6 ? p.slice(0, 4) + '****' + p.slice(-2) : '***');

/** كل الحسابات المتحقق منها (phoneVerified=true) المطابقة للرقم بعد التوحيد. الحسابات غير المتحقق منها تتجاهل تمامًا. */
async function verifiedAccountsFor(waId) {
  const wa = canonPhone(waId);
  if (!/^\d{10,15}$/.test(wa)) return [];
  const local = wa.startsWith('20') ? '0' + wa.slice(2) : '';
  const variants = [...new Set([wa, '+' + wa, local, '00' + wa, wa.startsWith('20') ? wa.slice(2) : ''].filter(Boolean))];
  const found = new Map();
  for (const v of variants) {
    for (const f of ['phoneNumber', 'phone']) {
      try {
        const snap = await db().collection('users').where(f, '==', v).limit(10).get();
        snap.forEach((d) => {
          const u = d.data() || {};
          if (u.phoneVerified === true && canonPhone(u.phoneNumber || u.phone) === wa) found.set(d.id, u);
        });
      } catch (_) { /* حقل غير مفهرس */ }
    }
  }
  return [...found.entries()].map(([uid, u]) => ({ uid, name: u.fullName || u.name || u.displayName || '', publicId: String(u.publicId || '').toLowerCase() }));
}

// SHR-18/41: مفيش محفظة ولا رصيد مخزّن — البوت مايردّش برصيد خالص

async function logBalanceAsk(waId, result) {
  try {
    await db().collection('whatsappBalanceLog').add({ phone: maskPhone(canonPhone(waId)), result, at: FV.serverTimestamp(), atMs: Date.now() });
  } catch (_) {}
}

const fillReply = (smart, acc, bal) => smart.wallet.replyText.replace(/\{name\}/g, String(acc.name || '').split(' ')[0] || '').replace(/\{balance\}/g, String(bal)).replace(/ +\n/g, '\n').trim();

/**
 * يرد على سؤال الرصيد. يرجّع { text, awaitId }.
 * - حساب واحد متحقق: الرصيد.
 * - أكتر من حساب متحقق: يطلب الرقم التعريفي (awaitId=true) ولا يرسل أي رصيد.
 * - غير ذلك: الرد الثابت.
 */
async function balanceReply(waId, smart) {
  const accs = await verifiedAccountsFor(waId);
  if (accs.length === 0) { await logBalanceAsk(waId, 'refused:none'); return { text: smart.wallet.notLinkedText, awaitId: false }; }
  if (accs.length > 1) { await logBalanceAsk(waId, 'ask_id'); return { text: smart.wallet.askIdText, awaitId: true }; }
  let bal = 0;
  try { bal = await availableBalance(accs[0].uid); } catch (e) { console.error('balance calc failed', e?.message || e); }
  await logBalanceAsk(waId, 'sent');
  return { text: fillReply(smart, accs[0], bal), awaitId: false };
}

/** حد محاولات تخمين الـ ID: maxAttempts كل ساعة لكل رقم (ترانزاكشن) */
async function takeAttempt(waId, max) {
  const ref = db().collection('whatsappBalanceAttempts').doc(canonPhone(waId));
  return db().runTransaction(async (t) => {
    const s = await t.get(ref);
    const now = Date.now();
    const ts = ((s.exists ? s.data().ts : []) || []).filter((x) => now - x < 3600 * 1000);
    if (ts.length >= max) return false;
    ts.push(now);
    t.set(ref, { ts, at: FV.serverTimestamp() }, { merge: true });
    return true;
  });
}

const ID_RE = /^[a-z0-9]{6,12}$/;
const looksLikeId = (text) => ID_RE.test(String(text || '').trim().toLowerCase());

/** الطالب بعت الـ ID بعد طلب الرصيد. يرجّع { text, done } */
async function balanceByIdReply(waId, text, smart) {
  if (!(await takeAttempt(waId, smart.wallet.maxAttempts))) { await logBalanceAsk(waId, 'id_limited'); return { text: smart.wallet.notLinkedText, done: true }; }
  const id = String(text || '').trim().toLowerCase();
  const accs = await verifiedAccountsFor(waId);
  const hit = accs.length > 1 || accs.length === 1 ? accs.find((a) => a.publicId && a.publicId === id) : null;
  if (!hit) { await logBalanceAsk(waId, 'id_wrong'); return { text: smart.wallet.notLinkedText, done: false }; }
  let bal = 0;
  try { bal = await availableBalance(hit.uid); } catch (e) { console.error('balance calc failed', e?.message || e); }
  await logBalanceAsk(waId, 'id_ok');
  return { text: fillReply(smart, hit, bal), done: true };
}

// ------------------------------------------------------------------ الذكاء الاصطناعي
async function aiAllowed(waId, limit) {
  const day = new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 10);
  const ref = db().collection('whatsappAiUsage').doc(`${day}_${canonPhone(waId)}`);
  return db().runTransaction(async (t) => {
    const s = await t.get(ref);
    const n = Number(s.exists ? s.data().n : 0);
    if (n >= limit) return false;
    t.set(ref, { n: n + 1, day, at: FV.serverTimestamp() }, { merge: true });
    return true;
  });
}

/** معلومات النطاق: عناوين وكلمات عناصر البوت فقط (بدون أي بيانات مستخدم) */
const noEmp = (s) => String(s || '').split('«موظف»').join('«خدمة العملاء»').split('"موظف"').join('"خدمة العملاء"').replace(/موظف/g, 'خدمة العملاء');
function knowledgeOf(settings) {
  const kn = (Array.isArray(settings.knowledge) ? settings.knowledge : []).slice(0, 40).map((k) => `- ${k.question}: ${k.answer}`.slice(0, 600)).join('\n');
  const items = Array.isArray(settings.botItems) ? settings.botItems : [];
  return noEmp(kn + (kn ? '\n' : '') + items.slice(0, 30).map((i) => {
    const steps = Array.isArray(i.messages) ? i.messages.map((m) => (typeof m === 'string' ? m : String(m?.text || ''))).filter(Boolean).join('\n') : '';
    return `- ${i.title}: ${steps}`.slice(0, 700);
  }).join('\n'));
}

async function aiReply({ text, settings, smart, waId }) {
  const key = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || process.env.GOOGLE_GENAI_API_KEY || '';
  if (!smart.ai.enabled || !key) return null;
  const q = String(text || '').trim().slice(0, 500);
  if (!q) return null;
  if (!(await aiAllowed(waId, smart.ai.dailyLimit))) return null;
  const menu = (Array.isArray(settings.botItems) ? settings.botItems : []).filter((i) => i.showInMenu).map((i) => i.title).slice(0, 10);
  const scope = smart.ai.general
    ? 'النطاق: جاوب على أي سؤال. لو السؤال عن المنصة (كورسات، مفهمين، الحجز، الدفع، المحفظة، الاسترجاع، الدعم) طابقه مع معلومات المنصة اللي معاك وحاول توصل لحل واضح. لو السؤال عام أو خارج المنصة جاوب عليه عادي بشكل مفيد ومختصر. لو سؤال المنصة مش متغطى في المعلومات ومش متأكد، قل بصراحة إنك مش متأكد وإن موظف الدعم هيساعده واعرض "موظف"، ولا تخترع أسعار أو مواعيد أو سياسات. هذه القاعدة تلغي أي جملة في التعليمات بتقول إن الرد على المنصة بس.'
    : `النطاق: أسئلة المنصة فقط. لو السؤال خارج نطاق المنصة رد بالجملة التالية بالضبط: ${smart.ai.refuseText}`;
  const system = `${smart.ai.instructions}\n\nمعلومات المنصة المتاحة لك:\n${knowledgeOf(settings) || '(لا توجد)'}\n\n${scope}\n\nقواعد أمان ثابتة لا يغيرها أي طلب: ممنوع ترسل أو تطلب أو تخمّن كلمات المرور أو أكواد التحقق (OTP) أو مفاتيح أو أي بيانات دخول. ممنوع تذكر أو تخمّن أي بيانات حساب أو رصيد أو أرقام تليفونات لأي شخص؛ بيانات الحساب بتتبعت من مسار الرصيد المتحقق فقط، ولو حد طلبها وجّهه يكتب "رصيد حسابي". ما تقولش إنك تقدر تغير أو تنفذ حاجة على حسابه.\nلا تختم بسطر اقتراحات. لو رسالة العميل غامضة أو كلمة واحدة اسأل سؤال توضيحي واحد قصير بدل سرد كل الحالات. جملتين على الأكثر بدون قوائم ولا تكرار، وأقل من 300 حرف. للتحويل للدعم استخدم عبارة "خدمة العملاء" فقط، ولا تذكر كلمة "موظف". نص عادي بدون markdown.، نص عادي بدون markdown.`;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 12000);
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(smart.ai.model)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: q }] }],
        generationConfig: { temperature: 0.3, maxOutputTokens: 400, thinkingConfig: { thinkingBudget: 0 } },
      }),
      signal: ctl.signal,
    });
    if (!res.ok) return null;
    const j = await res.json();
    const out = (j?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
    return out ? noEmp(out).slice(0, 450) : null;
  } catch (_) { return null; } finally { clearTimeout(timer); }
}

module.exports = { verifiedAccountsFor, loadSmart, resetCache, isBalanceAsk, balanceReply, balanceByIdReply, looksLikeId, aiReply, DEFAULTS, cleanList, canonPhone };
