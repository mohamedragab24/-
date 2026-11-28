'use strict';

/**
 * حملات واتساب الإعلانية (أدمن فقط).
 * الفكرة: السيرفر يبني قائمة المستلمين (whatsappCampaigns/{id}/recipients)، والجسر (bridge) هو اللي
 * بيرسل واحد واحد بتأخير عشوائي وحد يومي وإيقاف تلقائي عند تكرار الأخطاء.
 * الحملة لا تبدأ إلا بعد إرسال تجربة لرقم الأدمن نفسه.
 */

const admin = require('firebase-admin');
const { onCall, HttpsError } = require('./shim').https;

const db = () => admin.firestore();
const MAX_RECIPIENTS = 2000;
const MAX_RAW_CHARS = 400000;

const toAsciiDigits = (v) => String(v || '').replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x660)).replace(/[\u06F0-\u06F9]/g, (c) => String(c.charCodeAt(0) - 0x6F0));

/**
 * يضبط رقم واحد على صيغة دولية بدون +.
 * القواعد: يشيل المسافات والرموز، 00 = +، الصفر الأول = رقم محلي ويتبدل بكود الدولة الافتراضي،
 * الرقم المصري من غير صفر (10 أرقام تبدأ بـ 1) يتكمل بـ 20. الأرقام المصرية لازم تكون موبايل (10/11/12/15).
 */
function normalizeNumber(raw, defaultCc) {
  const cc = String(defaultCc || '20').replace(/\D/g, '') || '20';
  raw = toAsciiDigits(raw);
  let plus = raw.trim().startsWith('+');
  let d = raw.replace(/\D/g, '');
  if (!d) return { error: 'فاضي' };
  if (d.startsWith('00')) { d = d.slice(2); plus = true; }
  if (!plus) {
    if (d.startsWith('0')) d = cc + d.replace(/^0+/, '');
    else if (cc === '20' && d.length === 10 && d.startsWith('1')) d = '20' + d;
  }
  if (d.startsWith('200') && d.length === 13) d = '20' + d.slice(3); // +2001208015262 → 201208015262
  if (d.length < 10) return { error: 'قصير أوي' };
  if (d.length > 15) return { error: 'طويل أوي' };
  if (d.startsWith('20') && !/^20(10|11|12|15)\d{8}$/.test(d)) return { error: 'رقم مصري غير صالح (لازم موبايل 010/011/012/015)' };
  return { wa: d };
}

/**
 * يحلل نص الأرقام الملصوق. الفواصل: سطر جديد , ، ; ؛ | tab /
 * جوه الجزء الواحد الأرقام ممكن تكون متفرقة بمسافات (رقم واحد) أو أكتر من رقم في سطر.
 * التجميع: نلزق الأجزاء لحد ما يطلع رقم صالح، و + أو 00 بتبدأ رقم جديد. اللي مش واضح بيروح للمرفوض مع السبب (مفيش حاجة بتضيع).
 */
function parseNumbers(text, defaultCc) {
  const valid = new Map();
  const rejected = [];
  let duplicates = 0;
  let found = 0;
  const flushOk = (raw, r) => {
    found++;
    if (valid.has(r.wa)) { duplicates++; return; }
    valid.set(r.wa, { waId: r.wa, name: '', uid: null });
  };
  const flushBad = (raw, reason) => { found++; rejected.push({ raw: String(raw).slice(0, 40), reason }); };
  const src = toAsciiDigits(String(text || '').slice(0, MAX_RAW_CHARS)).replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\u00a0\ufeff]/g, ' ');
  for (const piece of src.split(/[\r\n,\u060c;\u061b|\t\/]+/)) {
    const toks = piece.split(/\s+/).map((t) => t.replace(/[^\d+()\-.]/g, '')).filter((t) => /\d/.test(t));
    const emitOne = (raw) => { const r = normalizeNumber(raw, defaultCc); if (r.error) flushBad(raw, r.error); else flushOk(raw, r); };
    let cur = []; // توكنات الرقم الحالي
    const flushCur = () => { if (cur.length) { emitOne(cur.join(' ')); cur = []; } };
    for (let i = 0; i < toks.length; i++) {
      const tok = toks[i];
      const startsNew = tok.startsWith('+') || tok.replace(/\D/g, '').startsWith('00');
      if (startsNew || (cur.length && !/^[+0]/.test(cur[0]))) flushCur();
      cur.push(tok);
      const joined = cur.join(' ');
      const r = normalizeNumber(joined, defaultCc);
      if (!r.error) { flushOk(joined, r); cur = []; continue; }
      if (r.error === 'طويل أوي' && cur.length > 1) {
        // لزقنا أكتر من اللازم: أول توكن لوحده، ونرجع نعالج الباقي
        const first = cur[0];
        i -= cur.length - 1; cur = [];
        emitOne(first);
      }
    }
    flushCur();
  }
  return { list: [...valid.values()], rejected, duplicates, found };
}

const AUDIENCES = { mufhem: ['mufhem'], mustafhem: ['mustafhem'], all: ['mufhem', 'mustafhem'] };
const OPT_OUT_LINE = 'لإيقاف الرسائل الدعائية ارسل: إيقاف';

async function requireAdmin(request) {
  const uid = request?.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول كأدمن');
  const me = (await db().collection('users').doc(uid).get()).data() || {};
  const isAdmin = request?.auth?.token?.admin === true || me.isAdmin === true || me.role === 'admin';
  if (!isAdmin) throw new HttpsError('permission-denied', 'الأدمن فقط');
  return { uid, me };
}

function waNumber(v) {
  return require('./whatsapp-otp').toWaNumber(toAsciiDigits(v));
}

/** يبني قائمة مستلمين فريدة من المستخدمين حسب الشريحة */
async function collectAudience(audience, verifiedOnly) {
  const roles = AUDIENCES[audience];
  if (!roles) throw new HttpsError('invalid-argument', 'الشريحة غير معروفة');
  const out = new Map();
  let withoutPhone = 0;
  let invalid = 0;
  for (const role of roles) {
    const snap = await db().collection('users').where('role', '==', role).get();
    for (const d of snap.docs) {
      const u = d.data() || {};
      if (u.status && u.status !== 'active') continue;
      if (verifiedOnly && u.phoneVerified !== true) continue;
      const raw = u.phoneNumber || u.phone || '';
      if (!raw) { withoutPhone++; continue; }
      const wa = waNumber(raw);
      if (!wa || wa.length < 11 || wa.length > 15) { invalid++; continue; }
      if (!out.has(wa)) out.set(wa, { waId: wa, name: String(u.firstName || u.fullName || '').split(' ')[0] || '', uid: d.id });
    }
  }
  return { list: [...out.values()], withoutPhone, invalid };
}

function buildMessage(text, link) {
  const parts = [String(text || '').trim()];
  if (link) parts.push(String(link).trim());
  parts.push(OPT_OUT_LINE);
  return parts.filter(Boolean).join('\n\n');
}

/** يقبل اللينك بدون https:// ويضيفه. بيرجع '' لو غلط. */
function cleanUrl(u) {
  let s = String(u || '').trim().replace(/\s+/g, '');
  if (!s) return '';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) { /* فيه بروتوكول */ } else if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[^/]+\.[a-z]{2,}(:\d+)?(\/|$)/i.test(s)) { return ''; } else s = 'https://' + s.replace(/^\/\//, '');
  try {
    const x = new URL(s);
    if (x.protocol !== 'https:' && x.protocol !== 'http:') return '';
    if (!x.hostname.includes('.') && x.hostname !== 'localhost') return '';
    return x.toString();
  } catch (_) {
    return '';
  }
}

module.exports.previewCampaignAudience = onCall(async (request) => {
  await requireAdmin(request);
  const d = request.data || {};
  if (String(d.audience) === 'custom') {
    const { list, rejected, duplicates, found: found0 } = parseNumbers(d.numbersText, d.defaultCc);
    const optSnap = await db().collection('whatsappOptOut').get();
    const opt = new Set(optSnap.docs.map((x) => x.id));
    const ok = list.filter((r) => !opt.has(r.waId));
    return {
      count: ok.length, total: list.length, optedOut: list.length - ok.length,
      withoutPhone: 0, invalid: rejected.length, duplicates,
      found: found0, rejected: rejected.slice(0, 200), sample: ok.slice(0, 5).map((r) => r.waId.replace(/\d{4}$/, '****')),
      optedOutList: list.filter((r) => opt.has(r.waId)).slice(0, 40).map((r) => r.waId),
    };
  }
  const { list, withoutPhone, invalid } = await collectAudience(String(d.audience || 'all'), d.verifiedOnly === true);
  const optSnap = await db().collection('whatsappOptOut').get();
  const opt = new Set(optSnap.docs.map((x) => x.id));
  const afterOptOut = list.filter((r) => !opt.has(r.waId)).length;
  return { count: afterOptOut, total: list.length, optedOut: list.length - afterOptOut, withoutPhone, invalid };
});

/** يشيل أرقام من قائمة الإيقاف (قرار الأدمن، لو الشخص طلب يرجع يستقبل أو ده رقم تجربة) */
module.exports.removeFromWhatsappOptOut = onCall(async (request) => {
  await requireAdmin(request);
  const ids = (Array.isArray(request.data?.waIds) ? request.data.waIds : []).map((x) => String(x || '').replace(/\D/g, '')).filter((x) => x.length >= 10 && x.length <= 15).slice(0, 40);
  if (!ids.length) throw new HttpsError('invalid-argument', 'مفيش أرقام');
  for (const id of ids) await db().collection('whatsappOptOut').doc(id).delete();
  return { ok: true, removed: ids.length };
});

/** قوائم مستلمي الحملة: اتبعتلهم / فشلوا (بالسبب) / لسه / اتخطوا (أدمن فقط) */
module.exports.listCampaignRecipients = onCall(async (request) => {
  await requireAdmin(request);
  const id = String(request.data?.id || '');
  if (!id) throw new HttpsError('invalid-argument', 'الحملة غير محددة');
  const snap = await db().collection('whatsappCampaigns').doc(id).collection('recipients').limit(MAX_RECIPIENTS + 50).get();
  const out = { sent: [], failed: [], pending: [], skipped: [] };
  for (const d of snap.docs) {
    const r = d.data() || {};
    const at = r.sentAt && typeof r.sentAt.toMillis === 'function' ? r.sentAt.toMillis() : null;
    const row = { waId: String(r.waId || d.id), name: String(r.name || ''), reason: String(r.error || ''), at };
    (out[r.status === 'sent' ? 'sent' : r.status === 'failed' ? 'failed' : r.status === 'skipped' ? 'skipped' : 'pending']).push(row);
  }
  return out;
});

module.exports.createWhatsappCampaign = onCall(async (request) => {
  const { uid } = await requireAdmin(request);
  const d = request.data || {};
  const name = String(d.name || '').trim().slice(0, 80);
  const text = String(d.text || '').trim().slice(0, 900);
  const link = cleanUrl(d.link);
  const imageUrl = cleanUrl(d.imageUrl);
  if (d.imageUrl && !imageUrl) throw new HttpsError('invalid-argument', 'رابط الصورة غير صحيح، ارفع الصورة من الزر.');
  if (!name) throw new HttpsError('invalid-argument', 'اكتب اسم للحملة');
  if (!text) throw new HttpsError('invalid-argument', 'اكتب نص الرسالة');
  if (d.link && !link) throw new HttpsError('invalid-argument', 'اللينك غير صحيح. اكتبه زي: fahemt.online أو https://fahemt.online/course');
  const audience = String(d.audience || 'all');
  const parsed = audience === 'custom' ? parseNumbers(d.numbersText, d.defaultCc) : { rejected: [] };
  const { list } = audience === 'custom'
    ? parsed
    : await collectAudience(audience, d.verifiedOnly === true);
  const optSnap = await db().collection('whatsappOptOut').get();
  const opt = new Set(optSnap.docs.map((x) => x.id));
  const recipients = list.filter((r) => !opt.has(r.waId));
  if (!recipients.length) {
    if (audience === 'custom') {
      if (!list.length) throw new HttpsError('failed-precondition', `مفيش أرقام صالحة (${parsed.rejected.length} مرفوض). اكتب الرقم بكود الدولة أو اضغط «+ إضافة رقم».`);
      throw new HttpsError('failed-precondition', `كل الأرقام (${list.length}) في قائمة الإيقاف (كتبوا «إيقاف» قبل كده)، فمش هتتبعتلهم. تقدر تشيلهم من القائمة من زرار «إزالة من قائمة الإيقاف» بعد «احسب عدد المستلمين».`);
    }
    throw new HttpsError('failed-precondition', 'مفيش مستلمين في الشريحة دي');
  }
  if (recipients.length > MAX_RECIPIENTS) throw new HttpsError('failed-precondition', `الحد الأقصى ${MAX_RECIPIENTS} مستلم في الحملة الواحدة`);

  const dailyCap = Math.min(300, Math.max(10, Number(d.dailyCap) || 100));
  const ref = db().collection('whatsappCampaigns').doc();
  await ref.set({
    name, audience, verifiedOnly: d.verifiedOnly === true, text, link, imageUrl,
    message: buildMessage(text, link),
    status: 'draft', total: recipients.length, sent: 0, failed: 0, skipped: 0,
    dailyCap, batchSize: 10,
    testSentAt: null,
    createdBy: uid, createdAt: admin.firestore.FieldValue.serverTimestamp(),
  });
  for (let i = 0; i < recipients.length; i += 400) {
    const batch = db().batch();
    for (const r of recipients.slice(i, i + 400)) {
      batch.set(ref.collection('recipients').doc(r.waId), { waId: r.waId, name: r.name, uid: r.uid, status: 'pending' });
    }
    await batch.commit();
  }
  return { ok: true, id: ref.id, total: recipients.length };
});

/** إرسال تجربة (نفس الرسالة بالضبط) لرقم الأدمن */
module.exports.testWhatsappCampaign = onCall(async (request) => {
  await requireAdmin(request);
  const d = request.data || {};
  const phone = waNumber(toAsciiDigits(d.phone).replace(/^\+?200(?=1[0125]\d{8}$)/, '20'));
  if (!phone || phone.length < 11) throw new HttpsError('invalid-argument', 'اكتب رقمك بشكل صحيح');
  const ref = db().collection('whatsappCampaigns').doc(String(d.id || 'x'));
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'الحملة غير موجودة');
  const c = snap.data() || {};
  const ru = await restrictedUntilMs();
  if (ru) return { ok: false, status: 'restricted', error: 'restricted', restrictedUntil: ru };
  const out = db().collection('whatsappOutbox').doc();
  await out.set({
    waId: phone, text: `${c.message}${String(c.message || '').includes('إلغاء') ? '' : '\n\nلإيقاف الرسائل ارسل "إلغاء"'}\n\n(تجربة)`, imageUrl: c.imageUrl || '',
    kind: 'campaign-test', campaignId: ref.id, status: 'pending', channel: 'web',
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  });
  let status = 'pending', error = '';
  for (let i = 0; i < 18; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const o = (await out.get()).data() || {};
    status = o.status || 'pending'; error = o.error || '';
    if (status === 'sent' || status === 'failed') break;
  }
  if (status === 'sent') await ref.set({ testSentAt: admin.firestore.FieldValue.serverTimestamp(), testPhone: phone }, { merge: true });
  else await ref.set({ testPhone: phone, testSentAt: admin.firestore.FieldValue.delete() }, { merge: true });
  return { ok: status === 'sent', status, error, outboxId: out.id };
});

module.exports.setWhatsappCampaignStatus = onCall(async (request) => {
  await requireAdmin(request);
  const d = request.data || {};
  const action = String(d.action || '');
  const ref = db().collection('whatsappCampaigns').doc(String(d.id || 'x'));
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'الحملة غير موجودة');
  const c = snap.data() || {};
  if (action === 'start') {
    if (await restrictedUntilMs()) throw new HttpsError('failed-precondition', 'رقم البوت مقيّد من واتساب دلوقتي. مينفعش نبدأ حملة (رسايل لمحادثات جديدة) لحد ما القيد ينتهي.');
    if (!c.testSentAt) throw new HttpsError('failed-precondition', 'ابعت تجربة لرقمك الأول وتأكد إنها وصلت.');
    if (!['draft', 'paused'].includes(c.status)) throw new HttpsError('failed-precondition', 'الحملة مش في حالة تسمح بالبدء');
    const running = await db().collection('whatsappCampaigns').where('status', '==', 'running').limit(1).get();
    if (!running.empty && running.docs[0].id !== ref.id) throw new HttpsError('failed-precondition', 'فيه حملة تانية شغالة دلوقتي. اوقفها أو استنى تخلص.');
    await ref.set({ status: 'running', startedAt: admin.firestore.FieldValue.serverTimestamp(), pausedReason: null }, { merge: true });
  } else if (action === 'pause') {
    await ref.set({ status: 'paused', pausedReason: 'manual' }, { merge: true });
  } else if (action === 'stop') {
    await ref.set({ status: 'stopped', stoppedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
  } else {
    throw new HttpsError('invalid-argument', 'إجراء غير معروف');
  }
  return { ok: true };
});

/** تعديل حملة (مسودة / موقوفة مؤقتًا / متوقفة): الاسم والنص واللينك والصورة والحد اليومي. أي تعديل يلغي التجربة السابقة. */
module.exports.updateWhatsappCampaign = onCall(async (request) => {
  await requireAdmin(request);
  const d = request.data || {};
  const ref = db().collection('whatsappCampaigns').doc(String(d.id || 'x'));
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'الحملة غير موجودة');
  const c = snap.data() || {};
  if (!['draft', 'paused', 'stopped'].includes(c.status)) throw new HttpsError('failed-precondition', 'مينفعش تعدّل حملة شغالة أو خلصت. أوقفها الأول.');
  const name = String(d.name ?? c.name).trim().slice(0, 80);
  const text = String(d.text ?? c.text).trim().slice(0, 900);
  const link = d.link === undefined ? (c.link || '') : cleanUrl(d.link);
  const imageUrl = d.imageUrl === undefined ? (c.imageUrl || '') : cleanUrl(d.imageUrl);
  if (!name) throw new HttpsError('invalid-argument', 'اكتب اسم للحملة');
  if (!text) throw new HttpsError('invalid-argument', 'اكتب نص الرسالة');
  if (d.link && !link) throw new HttpsError('invalid-argument', 'اللينك غير صحيح. اكتبه زي: fahemt.online أو https://fahemt.online/course');
  if (d.imageUrl && !imageUrl) throw new HttpsError('invalid-argument', 'رابط الصورة غير صحيح');
  const dailyCap = Math.min(300, Math.max(10, Number(d.dailyCap ?? c.dailyCap) || 100));
  await ref.set({ name, text, link, imageUrl, dailyCap, message: buildMessage(text, link), testSentAt: null, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
  return { ok: true };
});

/** حذف حملة (غير الشغالة) مع قائمة مستلميها */
module.exports.deleteWhatsappCampaign = onCall(async (request) => {
  await requireAdmin(request);
  const ref = db().collection('whatsappCampaigns').doc(String(request.data?.id || 'x'));
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'الحملة غير موجودة');
  if (snap.data().status === 'running') throw new HttpsError('failed-precondition', 'الحملة شغالة. اوقفها الأول وبعدين احذفها.');
  const refs = await ref.collection('recipients').listDocuments();
  for (let i = 0; i < refs.length; i += 400) { const b = db().batch(); refs.slice(i, i + 400).forEach((r) => b.delete(r)); await b.commit(); }
  await ref.delete();
  return { ok: true };
});

const MAX_BRIDGE_SLOTS = 3; // أقصى عدد أرقام متصلة معًا (نفس MAX_SLOTS في البريدج) بسبب ذاكرة Hostless Free
const slotField = (id) => (id === 'main' ? 'untilMs' : 'untilMs_' + id);

async function extraSlotDocs() {
  const snap = await db().collection('bridgeSlots').get();
  return snap.docs.filter((d) => d.id !== 'main' && d.id !== 'config').map((d) => ({ id: d.id, cfg: d.data() || {} }));
}

module.exports.getBridgeStatus = onCall(async (request) => {
  await requireAdmin(request);
  const t = (v) => (v && v.toMillis ? v.toMillis() : 0);
  const read = async (id) => {
    const d = ((await db().doc('bridgeStatus/' + id).get()).data()) || {};
    const at = t(d.at);
    const pa = t(d.pairingAt);
    return {
      id, started: id === 'main' ? true : d.started === true, up: d.ready === true && Date.now() - at < 90000, ready: d.ready === true,
      seenAgoSec: at ? Math.round((Date.now() - at) / 1000) : null,
      pairingCode: d.pairingCode && !d.ready && Date.now() - pa < 150000 ? String(d.pairingCode) : '',
      pairingAgeSec: pa ? Math.round((Date.now() - pa) / 1000) : null,
      codeStatus: d.codeStatus || null, phone: d.pairPhone || '', state: d.state || '', error: d.error || '', sendEnabled: d.sendEnabled === true, lastCloseCode: d.lastCloseCode || 0, lastCloseAgoSec: t(d.lastCloseAt) ? Math.round((Date.now() - t(d.lastCloseAt)) / 1000) : null,
    };
  };
  const extras = await extraSlotDocs();
  const ids = ['main', ...extras.map((e) => e.id)];
  const rsDoc = ((await db().doc('bridgeStatus/restriction').get()).data()) || {};
  const mainCfg = ((await db().doc('bridgeSlots/main').get()).data()) || {};
  const pc = ((await db().doc('bridgeSlots/config').get()).data()) || {};
  const day = new Date().toISOString().slice(0, 10);
  const stat = ((await db().doc('whatsappCampaignStats/' + day).get()).data()) || {};
  const now = Date.now();
  const slots = {};
  for (const id of ids) {
    const sl = await read(id);
    const cfg = id === 'main' ? mainCfg : (extras.find((e) => e.id === id) || {}).cfg || {};
    const f = slotField(id);
    const until = Number(rsDoc[f] || 0);
    sl.restrictedUntil = until > now ? until : 0;
    sl.restrictedAuto = rsDoc[f + 'Auto'] === true;
    sl.restrictedReason = rsDoc[f + 'Reason'] || '';
    sl.dailyCap = cfg.dailyCap !== undefined ? Number(cfg.dailyCap) : (id === 'main' ? 100 : 20);
    sl.sentToday = Number(stat['sent_' + id] || 0);
    sl.paused = cfg.paused === true;
    sl.requestAt = Number(cfg.requestAt || 0);
    sl.nowMs = now;
    if (id !== 'main') { sl.configuredPhone = cfg.phone || ''; sl.sendEnabledCfg = cfg.sendEnabled === true; sl.started = !!cfg.phone && sl.started; }
    slots[id] = sl;
  }
  const main = slots.main;
  const restrictedUntil = await restrictedUntilMs();
  return { restrictedUntil, up: main.up, pairingCode: main.pairingCode, pairingAgeSec: main.pairingAgeSec, seenAgoSec: main.seenAgoSec, phone: main.phone, slots, order: ids, maxSlots: MAX_BRIDGE_SLOTS, primary: pc.primary && slots[pc.primary] ? pc.primary : 'main' };
});

module.exports.setBridgeSlot = onCall(async (request) => {
  await requireAdmin(request);
  const d = request.data || {};
  const act = String(d.action || '');
  const slot = String(d.slot || 'backup');
  if (!/^[a-z0-9]{2,16}$/.test(slot) || slot === 'config') throw new HttpsError('invalid-argument', 'رقم خانة غير صالح');
  const refOf = (id) => db().doc('bridgeSlots/' + id);
  if (act === 'add') {
    let n = toAsciiDigits(d.phone).replace(/[^\d]/g, '').replace(/^00/, '');
    if (n.length < 10 || n.length > 15) throw new HttpsError('invalid-argument', 'اكتب الرقم بالصيغة الدولية بدون + (مثال 2012XXXXXXXX)');
    const mainPhone = String(((await db().doc('bridgeStatus/main').get()).data() || {}).pairPhone || '');
    if (mainPhone && mainPhone === n) throw new HttpsError('invalid-argument', 'ده رقم البوت الأساسي نفسه');
    const extras = await extraSlotDocs();
    if (extras.some((e) => e.cfg.phone === n && e.cfg.enabled !== false)) throw new HttpsError('invalid-argument', 'الرقم ده مضاف بالفعل');
    if (extras.filter((e) => e.cfg.phone && e.cfg.enabled !== false).length + 1 >= MAX_BRIDGE_SLOTS) throw new HttpsError('failed-precondition', `وصلت للحد الأقصى (${MAX_BRIDGE_SLOTS} أرقام متصلة معًا) بسبب ذاكرة الاستضافة المجانية. احذف رقم أو رقّي الاستضافة.`);
    const id = extras.some((e) => e.id === 'backup') ? 'n' + Date.now().toString(36).slice(-6) : 'backup';
    await refOf(id).set({ phone: n, enabled: true, sendEnabled: false, paused: false, requestAt: Date.now(), addedAt: admin.firestore.FieldValue.serverTimestamp() });
    return { ok: true, id };
  } else if (act === 'remove') {
    if (slot === 'main') throw new HttpsError('invalid-argument', 'الرقم الأساسي مش بيتشال من هنا');
    await refOf(slot).delete();
    const pc = ((await db().doc('bridgeSlots/config').get()).data()) || {};
    if (pc.primary === slot) await db().doc('bridgeSlots/config').set({ primary: 'main' }, { merge: true });
  } else if (act === 'code') {
    await refOf(slot).set({ requestAt: Date.now() }, { merge: true });
  } else if (act === 'send') {
    await refOf(slot).set({ sendEnabled: d.value === true }, { merge: true });
  } else if (act === 'pause') {
    await refOf(slot).set({ paused: d.value === true }, { merge: true });
  } else if (act === 'cap') {
    const v = Math.max(0, Math.min(1000, Math.round(Number(d.value) || 0)));
    await refOf(slot === 'backup' || slot === 'main' || /^[a-z0-9]{2,16}$/.test(slot) ? slot : 'main').set({ dailyCap: v }, { merge: true });
  } else if (act === 'primary') {
    await db().doc('bridgeSlots/config').set({ primary: /^[a-z0-9]{2,16}$/.test(String(d.value || '')) ? String(d.value) : 'main' }, { merge: true });
  } else {
    throw new HttpsError('invalid-argument', 'إجراء غير معروف');
  }
  return { ok: true };
});

async function slotRestrictions() {
  try {
    const d = (await db().doc('bridgeStatus/restriction').get()).data() || {};
    const now = Date.now();
    const out = {};
    for (const k of Object.keys(d)) {
      if (/(Auto|Reason)$/.test(k)) continue;
      const m = /^untilMs(?:_(.+))?$/.exec(k);
      if (m) out[m[1] || 'main'] = Number(d[k]) > now ? Number(d[k]) : 0;
    }
    return out;
  } catch (_) { return {}; }
}

/** 0 لو فيه رقم مفعّل مش مقيّد وبيرسل. غير كده وقت انتهاء أقرب قيد (كل الأرقام المرسِلة مقيّدة). */
async function restrictedUntilMs() {
  const r = await slotRestrictions();
  const mainCfg = ((await db().doc('bridgeSlots/main').get()).data()) || {};
  const times = [];
  if (mainCfg.paused !== true) times.push(r.main || 0);
  for (const e of await extraSlotDocs()) {
    if (e.cfg.phone && e.cfg.enabled !== false && e.cfg.sendEnabled === true && e.cfg.paused !== true) times.push(r[e.id] || 0);
  }
  if (!times.length || times.some((t) => !t)) return 0;
  return Math.min(...times);
}

module.exports.setBridgeRestriction = onCall(async (request) => {
  await requireAdmin(request);
  const d = request.data || {};
  const hours = Math.max(0, Math.min(72, Number(d.hours || 0)));
  const slot = String(d.slot || 'main');
  if (!/^[a-z0-9]{2,16}$/.test(slot)) throw new HttpsError('invalid-argument', 'رقم خانة غير صالح');
  const f = slotField(slot);
  await db().doc('bridgeStatus/restriction').set({ [f]: hours ? Date.now() + hours * 3600 * 1000 : 0, [f + 'Auto']: false, [f + 'Reason']: '', setAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
  return { ok: true, hours };
});

module.exports.listWhatsappOptOut = onCall(async (request) => {
  await requireAdmin(request);
  const snap = await db().collection('whatsappOptOut').orderBy('at', 'desc').limit(300).get();
  return { items: snap.docs.map((d) => ({ id: d.id, atMs: d.data().at && d.data().at.toMillis ? d.data().at.toMillis() : 0 })) };
});

// ------------------------------------------------------------------ إعدادات "رصيد حسابي" والذكاء الاصطناعي (أدمن)
module.exports.getWhatsappSmart = onCall(async (request) => {
  await requireAdmin(request);
  const smart = require('./whatsapp-smart');
  smart.resetCache();
  const cur = await smart.loadSmart(true);
  const logSnap = await db().collection('whatsappBalanceLog').orderBy('atMs', 'desc').limit(40).get();
  return { settings: cur, aiKeyPresent: !!(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || process.env.GOOGLE_GENAI_API_KEY), log: logSnap.docs.map((d) => { const x = d.data() || {}; return { phone: x.phone || '', result: x.result || '', atMs: x.atMs || 0 }; }) };
});

module.exports.setWhatsappSmart = onCall(async (request) => {
  await requireAdmin(request);
  const smart = require('./whatsapp-smart');
  const s = request.data?.settings || {};
  const w = s.wallet || {}; const a = s.ai || {};
  const str = (v, n) => String(v || '').trim().slice(0, n);
  const out = {
    wallet: { enabled: w.enabled !== false, keywords: smart.cleanList(w.keywords), replyText: str(w.replyText, 400), notLinkedText: str(w.notLinkedText, 400), askIdText: str(w.askIdText, 400), maxAttempts: Math.max(1, Math.min(10, Number(w.maxAttempts) || 3)) },
    ai: { enabled: a.enabled === true, instructions: str(a.instructions, 2000), refuseText: str(a.refuseText, 400), general: a.general !== false, dailyLimit: Math.max(1, Math.min(100, Number(a.dailyLimit) || 10)), model: str(a.model, 60) || 'gemini-2.5-flash' },
    updatedAt: Date.now(),
  };
  if (out.wallet.replyText && !out.wallet.replyText.includes('{balance}')) throw new HttpsError('invalid-argument', 'نص رد الرصيد لازم يحتوي {balance}');
  await db().collection('settings').doc('whatsappSmart').set(out, { merge: false });
  smart.resetCache();
  return { ok: true };
});

// ------------------------------------------------------------------ ملف واتساب الموحّد لكل الأرقام (أدمن). التطبيق الفعلي يتم في الجسر.
module.exports.getWhatsappProfile = onCall(async (request) => {
  await requireAdmin(request);
  const d = (await db().collection('settings').doc('whatsappProfile').get()).data() || {};
  const slots = {};
  const pids = ['main', ...(await extraSlotDocs()).map((e) => e.id)];
  for (const id of pids) {
    const x = (await db().collection('bridgeStatus').doc(id).get()).data() || {};
    slots[id] = { ready: x.ready === true, profile: x.profile || null };
  }
  return { profile: { displayName: d.displayName || '', imageUrl: d.imageUrl || '', about: d.about || '', description: d.description || '', website: d.website || '', address: d.address || '', email: d.email || '', autoApply: d.autoApply !== false, applyAllAt: d.applyAllAt || 0 }, slots };
});

module.exports.setWhatsappProfile = onCall(async (request) => {
  await requireAdmin(request);
  const p = request.data?.profile || {};
  const str = (v, n) => String(v || '').trim().slice(0, n);
  const imageUrl = str(p.imageUrl, 500);
  if (imageUrl && !/^https:\/\//.test(imageUrl)) throw new HttpsError('invalid-argument', 'رابط الصورة لازم يبدأ بـ https');
  const website = str(p.website, 256);
  if (website && !/^https?:\/\//.test(website)) throw new HttpsError('invalid-argument', 'رابط الموقع لازم يبدأ بـ http أو https');
  const out = { displayName: str(p.displayName, 25), imageUrl, about: str(p.about, 139), description: str(p.description, 512), website, address: str(p.address, 256), email: str(p.email, 128), autoApply: p.autoApply !== false, updatedAt: Date.now() };
  if (request.data?.applyAll === true) out.applyAllAt = Date.now();
  await db().collection('settings').doc('whatsappProfile').set(out, { merge: true });
  return { ok: true, applyAll: out.applyAllAt || 0 };
});
