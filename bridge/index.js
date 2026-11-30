'use strict';

/**
 * جسر واتساب غير رسمي (Baileys) لبوت فهمت.
 *
 * ليه Baileys مش whatsapp-web.js؟
 *   whatsapp-web.js بيشغّل كروميوم كامل (500 ميجا رام+) — مش بيدخل في استضافة مجانية 256 ميجا.
 *   Baileys بيتكلم مع واتساب WebSocket مباشرة من غير أي متصفح، ووزنه في التشغيل حوالي 110 ميجا.
 *   نفس الفكرة: جهاز مرتبط على رقم مخصص، وبيستخدم نفس منطق البوت على Vercel.
 *
 * طريقة الشغل:
 *   رسالة واردة → POST {PLATFORM_URL}/api/whatsapp/bridge (هيدر x-bridge-secret) → ردود → إرسال من هنا.
 *   ردود الأدمن من اللوحة → Firestore (whatsappOutbox) → هنا يبعتها ويعلّمها sent.
 *   الجلسة على القرص + نسخة احتياطية في Firestore (bridgeAuth/whatsapp) لو القرص اتمسح.
 *
 * تحذير: الطريقة دي غير رسمية ومخالفة لشروط واتساب، والرقم ممكن يتحظر في أي وقت.
 *
 * متغيرات البيئة:
 *   PLATFORM_URL              https://www.fahemt.online
 *   BRIDGE_SECRET             نفس القيمة اللي على Vercel
 *   FIREBASE_SERVICE_ACCOUNT  محتوى ملف الخدمة كـ JSON في سطر واحد
 *   AUTH_DIR                  مجلد الجلسة (افتراضي ./auth)
 *   PAIR_PHONE                رقم البوت بالصيغة الدولية بدون + (مثال 201203867635) — ربط بكود
 *   PORT                      بورت فحص الصحة (افتراضي 8080)
 *   BRIDGE_ALLOW_GROUPS       1 = يرد في الجروبات كمان (افتراضي 0)
 *   BRIDGE_PREFIX             اختياري: بادئة لازم تكون في أول الرسالة في الجروبات
 *   AUTH_BACKUP               off = اقفل النسخة الاحتياطية (افتراضي on)
 */

const fs = require('fs');
const path = require('path');
const http = require('http');
const admin = require('firebase-admin');
const pino = require('pino');
const qrcode = require('qrcode-terminal');
// Baileys v7 ESM فقط: بنحمّله بـ import() ديناميكي قبل التشغيل
let makeWASocket, useMultiFileAuthState, makeCacheableSignalKeyStore, fetchLatestBaileysVersion, DisconnectReason;
async function loadBaileys() {
  const b = await import('@whiskeysockets/baileys');
  makeWASocket = b.default || b.makeWASocket;
  ({ useMultiFileAuthState, makeCacheableSignalKeyStore, fetchLatestBaileysVersion, DisconnectReason } = b);
}
const map = require('./lib/map');

const PLATFORM_URL = (process.env.PLATFORM_URL || 'https://www.fahemt.online').replace(/\/+$/, '');
const BRIDGE_SECRET = String(process.env.BRIDGE_SECRET || '').trim();
const AUTH_DIR = process.env.AUTH_DIR || path.join(__dirname, 'auth');
const PORT = Number(process.env.PORT || 8080);
const ALLOW_GROUPS = String(process.env.BRIDGE_ALLOW_GROUPS || '0') === '1';
const PREFIX = String(process.env.BRIDGE_PREFIX || '').trim();
const restrictedUntil = { main: 0, backup: 0 };
const profileCfg = { loaded: false, autoApply: true, imageUrl: '', about: '', description: '', website: '', address: '', email: '', applyAllAt: 0, displayName: '' };
const isRestricted = (id) => Number(restrictedUntil[id] || 0) > Date.now();
const slotCaps = { main: 100, backup: 20 };
const MAX_SLOTS = Math.max(1, Number(process.env.MAX_SLOTS || 3)); // أقصى عدد أرقام متصلة في نفس الوقت (ذاكرة Hostless Free)
const slotReady = {};
const slotCfg = { primary: 'main', paused: {}, extra: {} }; // extra[id] = { phone, enabled, sendEnabled, requestAt }  (backup وأي رقم إضافي)
const restrictField = (id) => (id === 'main' ? 'untilMs' : 'untilMs_' + id);
const ENV_PAIR_PHONE = String(process.env.PAIR_PHONE || '').replace(/[^\d]/g, '');
const AUTH_BACKUP = String(process.env.AUTH_BACKUP || 'on') !== 'off';

const OUTBOX_MAX_AGE_MS = 15 * 60 * 1000;
const OTP_MAX_AGE_MS = 60 * 1000; // الكود القديم ما يتبعتش

const log = (...args) => console.log(new Date().toISOString(), ...args);
const digitsOf = (v) => String(v || '').replace(/[^\d]/g, '').replace(/^00/, '');
const logger = pino({ level: process.env.LOG_LEVEL || 'silent' });

// ===== Firebase =====
let db = null;
try {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (raw) {
    const sa = JSON.parse(raw);
    if (!admin.apps.length) admin.initializeApp({ credential: admin.credential.cert(sa), projectId: sa.project_id });
    db = admin.firestore();
    log('firebase: ok');
  } else {
    log('firebase: FIREBASE_SERVICE_ACCOUNT غير موجود — ردود الأدمن من اللوحة مش هتشتغل');
  }
} catch (e) {
  log('firebase init failed:', e.message);
}

function createSlot(CFG) {
  const log = (...a) => console.log(new Date().toISOString(), `[${CFG.id}]`, ...a);
  let pairPhone = digitsOf(CFG.pairPhone);
  let started = false;
  let sendEnabled = CFG.id === 'main';
  let lastPairAt = 0;
  let failStamps = [];
  async function autoRestrict(reason) {
    const until = Date.now() + 5 * 3600 * 1000;
    const f = restrictField(CFG.id);
    restrictedUntil[CFG.id] = until;
    log('auto-restrict:', reason);
    if (db) { try { await db.collection('bridgeStatus').doc('restriction').set({ [f]: until, [f + 'Auto']: true, [f + 'Reason']: String(reason).slice(0, 120) }, { merge: true }); } catch (_) {} }
  }
  function noteSendFail(err) {
    if (!/rate-overlimit|429|463|forbidden|403|restrict|not-authorized|401/i.test(String(err))) return;
    const now = Date.now();
    failStamps = failStamps.filter((t) => now - t < 600000);
    failStamps.push(now);
    if (failStamps.length >= 3 && !isRestricted(CFG.id)) autoRestrict('3 send failures: ' + String(err).slice(0, 60));
  }
  let pairStamps = [];
  let pairDeny = { reason: '', waitSec: 0 };
  let forceNext = false;
  function pairAllowed(force) {
    const now = Date.now();
    pairStamps = pairStamps.filter((t) => now - t < 3600000);
    const gap = force ? 15000 : restrictedUntil[CFG.id] > now ? 300000 : CFG.manual ? 60000 : 150000;
    if (pairStamps.length >= 4) { pairDeny = { reason: 'rate_hour', waitSec: Math.ceil((3600000 - (now - pairStamps[0])) / 1000) }; return false; }
    if (now - lastPairAt < gap) { pairDeny = { reason: 'gap', waitSec: Math.ceil((gap - (now - lastPairAt)) / 1000) }; return false; }
    lastPairAt = now; pairStamps.push(now); return true;
  }
  async function pubCode(reason, extra) {
    if (!db) return;
    try {
      const rq = (slotCfg.extra[CFG.id] || {}).requestAt || 0;
      await db.collection('bridgeStatus').doc(CFG.id).set({ codeStatus: { reason, atMs: Date.now(), requestAt: Number(rq), ...(extra || {}) } }, { merge: true });
    } catch (_) {}
  }
  const canSendSlot = (id) => !slotCfg.paused[id] && (id === 'main' || (slotCfg.extra[id] || {}).sendEnabled === true);
  const canSend = () => canSendSlot(CFG.id);
  function activeSlot(newChat) {
    const order = [slotCfg.primary, ...Object.keys(slots).filter((i) => i !== slotCfg.primary)];
    return order.find((id) => slotReady[id] && canSendSlot(id) && !(newChat && isRestricted(id))) || null;
  }
  async function shouldHandle(data) {
    if (!ready || !canSend()) return false;
    let want = String(data.slot || '');
    const k = String(data.kind || '');
    if (!want && k !== 'otp' && !k.startsWith('campaign') && data.waId && db) {
      try { want = String(((await db.collection('whatsappConversations').doc(String(data.waId)).get()).data() || {}).slot || ''); } catch (_) {}
    }
    const newChat = k.startsWith('campaign');
    if (want && slotReady[want] && canSendSlot(want) && !(newChat && isRestricted(want))) return want === CFG.id;
    return activeSlot(newChat) === CFG.id;
  }
// ===== حد إرسال عام (حماية الرقم من الحظر) =====
// كل الرسائل الصادرة بتعدي من هنا: OTP له أولوية، والحملات بتستنى لو فيه OTP مستني.
const LIMITS = {
  otp: { perMin: Number(process.env.LIM_OTP_MIN || 10), perHour: Number(process.env.LIM_OTP_HOUR || 150), gap: 1500 },
  admin: { perMin: Number(process.env.LIM_ADMIN_MIN || 15), perHour: Number(process.env.LIM_ADMIN_HOUR || 300), gap: 2500 },
  campaign: { perMin: Number(process.env.LIM_CAMP_MIN || 4), perHour: Number(process.env.LIM_CAMP_HOUR || 60), gap: 6000 },
};
const sentTimes = [];
let lastSendAt = 0;
let otpWaiting = 0;
async function acquireSlot(kind) {
  const lim = LIMITS[kind] || LIMITS.admin;
  if (kind === 'otp') otpWaiting++;
  try {
    for (;;) {
      const now = Date.now();
      while (sentTimes.length && now - sentTimes[0] > 3600000) sentTimes.shift();
      const lastMin = sentTimes.filter((t) => now - t < 60000).length;
      const blockedByOtp = kind === 'campaign' && otpWaiting > 0;
      if (!blockedByOtp && lastMin < lim.perMin && sentTimes.length < lim.perHour && now - lastSendAt >= lim.gap) {
        lastSendAt = now;
        sentTimes.push(now);
        return;
      }
      await new Promise((r) => setTimeout(r, 1000 + Math.floor(Math.random() * 1500)));
    }
  } finally {
    if (kind === 'otp') otpWaiting--;
  }
}

// ===== نسخة احتياطية للجلسة (لو القرص اتمسح) =====
const authBackupRef = () => (db ? db.collection('bridgeAuth').doc(CFG.authDoc) : null);

async function restoreAuth() {
  if (!db || !AUTH_BACKUP) return false;
  const dirHasFiles = fs.existsSync(CFG.authDir) && fs.readdirSync(CFG.authDir).some((f) => f.endsWith('.json'));
  if (dirHasFiles) return false; // الجلسة على القرص أحدث — منستعدهاش
  try {
    const snap = await authBackupRef().get();
    if (!snap.exists) return false;
    const files = snap.data()?.files || {};
    const names = Object.keys(files);
    if (!names.length) return false;
    fs.mkdirSync(CFG.authDir, { recursive: true });
    for (const name of names) {
      fs.writeFileSync(path.join(CFG.authDir, name), Buffer.from(String(files[name]), 'base64'), { mode: 0o600 });
    }
    log('auth restored from firestore:', names.length, 'ملف');
    return true;
  } catch (e) {
    log('auth restore failed:', e.message);
    return false;
  }
}

let backupTimer = null;
let backupBusy = false;

function scheduleAuthBackup(reason) {
  if (!db || !AUTH_BACKUP) return;
  if (backupTimer) return;
  backupTimer = setTimeout(async () => {
    backupTimer = null;
    if (backupBusy) return;
    backupBusy = true;
    try {
      const files = fs.existsSync(CFG.authDir) ? fs.readdirSync(CFG.authDir).filter((f) => f.endsWith('.json')) : [];
      const out = {};
      let total = 0;
      for (const name of files) {
        const buf = fs.readFileSync(path.join(CFG.authDir, name));
        total += buf.length;
        if (total > 700 * 1024) break; // حد مستند Firestore 1 ميجا
        out[name] = buf.toString('base64');
      }
      if (!Object.keys(out).length) return;
      await authBackupRef().set({ files: out, count: Object.keys(out).length, updatedAt: admin.firestore.FieldValue.serverTimestamp(), reason: reason || '' });
      log('auth backup ok:', Object.keys(out).length, 'ملف');
    } catch (e) {
      log('auth backup failed:', e.message);
    } finally {
      backupBusy = false;
    }
  }, 20000);
}

// ===== حالة الاتصال =====
const otpAckStatus = new Map(); // id -> أعلى حالة ack وصلت (3 = وصلت للجهاز)
let sock = null;
let ready = false;
let connecting = false;
let reconnectTimer = null;
const lastMenu = new Map();
const lidJids = new Map(); // waId (رقم LID) -> jid الأصلي، عشان الرد من اللوحة يروح للمعرّف الصح

async function start() {
  if (connecting || !started) return;
  connecting = true;
  try {
    const { state, saveCreds } = await useMultiFileAuthState(CFG.authDir);

    let version;
    try {
      ({ version } = await fetchLatestBaileysVersion());
    } catch (_) {
      version = undefined;
    }

    sock = makeWASocket({
      auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, logger) },
      logger,
      version,
      browser: ['Ubuntu', 'Chrome', '22.04.4'],
      syncFullHistory: false,
      markOnlineOnConnect: false,
      generateHighQualityLinkPreview: false,
    });

    sock.ev.on('creds.update', async () => {
      await saveCreds();
      scheduleAuthBackup('creds.update');
    });

    // الربط بكود بدل QR (أسهل بكتير على سيرفر)
    if (pairPhone && state.creds.registered && forceNext) { forceNext = false; await pubCode('registered'); }
    if (pairPhone && !state.creds.registered) {
      const thisSock = sock;
      const askCode = async () => {
        if (thisSock !== sock || ready || state.creds.registered) return;
        const fz = forceNext;
        if (!pairAllowed(fz)) { if (fz) { await pubCode(pairDeny.reason, { waitSec: pairDeny.waitSec }); } return; }
        forceNext = false;
        try {
          const code = await thisSock.requestPairingCode(pairPhone);
          await pubCode('ok');
          log('=== كود الربط:', code, '=== من موبايل رقم البوت: الإعدادات → الأجهزة المرتبطة → الربط برقم الهاتف');
          if (db) { try { await db.collection('bridgeStatus').doc(CFG.id).set({ pairingCode: code, pairingAt: admin.firestore.FieldValue.serverTimestamp(), pairPhone: pairPhone, ready: false, at: admin.firestore.FieldValue.serverTimestamp() }, { merge: true }); } catch (e) { log('pairing publish failed:', e.message); } }
        } catch (e) {
          log('pairing code failed:', e.message);
          await pubCode('failed', { error: String(e.message || e).slice(0, 120) });
        }
      };
      setTimeout(askCode, 3000);
      const pairTimer = setInterval(() => {
        if (thisSock !== sock || ready || state.creds.registered) { clearInterval(pairTimer); return; }
        askCode();
      }, 90000);
    }

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr && pairPhone && !state.creds.registered && pairAllowed()) {
        try {
          const code = await sock.requestPairingCode(pairPhone);
          log('=== كود الربط:', code, '=== من موبايل رقم البوت: الإعدادات → الأجهزة المرتبطة → الربط برقم الهاتف');
          if (db) { try { await db.collection('bridgeStatus').doc(CFG.id).set({ pairingCode: code, pairingAt: admin.firestore.FieldValue.serverTimestamp(), pairPhone: pairPhone, ready: false, at: admin.firestore.FieldValue.serverTimestamp() }, { merge: true }); } catch (e) { log('pairing publish failed:', e.message); } }
        } catch (e) { log('pairing code (qr) failed:', e.message); }
      }
      if (qr && !pairPhone) {
        log('=== امسح الكود من واتساب: الأجهزة المرتبطة → ربط جهاز ===');
        qrcode.generate(qr, { small: true });
      }

      if (connection === 'open') {
        ready = true; slotReady[CFG.id] = true;
        connecting = false;
        try { fs.unlinkSync(path.join(__dirname, 'pair-code.txt')); } catch (_) {}
        log('ready — البوت متصل. الرقم:', sock?.user?.id || '؟');
        scheduleAuthBackup('connected');
        sweepOutbox();
        setTimeout(() => { applyProfile(false).catch((e) => log('profile apply failed:', e.message)); }, 25000);
      }

      if (connection === 'close') {
        ready = false; slotReady[CFG.id] = false;
        connecting = false;
        if (!started) return;
        const code = lastDisconnect?.error?.output?.statusCode;
        if (db && code && code !== 408) db.collection('bridgeStatus').doc(CFG.id).set({ lastCloseCode: Number(code), lastCloseAt: admin.firestore.FieldValue.serverTimestamp(), ...(code === 403 ? { state: 'banned' } : {}) }, { merge: true }).catch(() => {});
        if (code === 403) { log('واتساب رجّع 403 (منع/حظر محتمل). مش هعيد المحاولة تلقائيًا.'); return; }
        const loggedOut = code === DisconnectReason.loggedOut;
        log('connection closed:', code || '؟', loggedOut ? '(اتعمل logout — محتاج ربط جديد)' : '— إعادة اتصال بعد 10 ثواني');
        if (CFG.manual && !state.creds.registered) {
          try { for (const f of fs.existsSync(CFG.authDir) ? fs.readdirSync(CFG.authDir) : []) fs.rmSync(path.join(CFG.authDir, f), { recursive: true, force: true }); } catch (_) {}
          log('الرقم لسه مش مربوط. مستني طلب كود جديد من اللوحة (مفيش إعادة محاولة تلقائية).');
          if (db) db.collection('bridgeStatus').doc(CFG.id).set({ state: 'idle', pairingCode: admin.firestore.FieldValue.delete(), at: admin.firestore.FieldValue.serverTimestamp() }, { merge: true }).catch(() => {});
          return;
        }
        if (loggedOut) {
          log('الجلسة اتلغت. بمسح الجلسة القديمة (القرص + النسخة الاحتياطية) وبدء ربط جديد.');
          try {
            for (const f of fs.existsSync(CFG.authDir) ? fs.readdirSync(CFG.authDir) : []) fs.rmSync(path.join(CFG.authDir, f), { recursive: true, force: true });
          } catch (e) { log('wipe failed:', e.message); }
          if (backupTimer) { clearTimeout(backupTimer); backupTimer = null; }
          if (db && AUTH_BACKUP) { try { await authBackupRef().delete(); } catch (e) { log('backup delete failed:', e.message); } }
          if (reconnectTimer) clearTimeout(reconnectTimer);
          reconnectTimer = setTimeout(() => { reconnectTimer = null; start().catch((e) => log('restart failed:', e.message)); }, 5000);
          return;
        }
        if (reconnectTimer) clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(() => { reconnectTimer = null; start().catch((e) => log('restart failed:', e.message)); }, 10000);
      }
    });

    // تتبع حالة التسليم للرسايل الصادرة (1=pending 2=server 3=delivered 4=read)
    sock.ev.on('message-receipt.update', (list) => {
      for (const r of list || []) {
        log('receipt', String(r?.key?.id || '').slice(0, 8), 'to', String(r?.key?.remoteJid || '').replace(/^(\d{6})\d+/, '$1***'), JSON.stringify({ d: !!r?.receipt?.receiptTimestamp, r: !!r?.receipt?.readTimestamp, p: !!r?.receipt?.playedTimestamp }));
      }
    });
    sock.ev.on('messages.update', (updates) => {
      for (const u of updates || []) {
        if (u?.key?.fromMe && u?.update?.status !== undefined) {
          { const k = String(u.key.id || ''); if (k) { otpAckStatus.set(k, Number(u.update.status) === 0 && Number(otpAckStatus.get(k) || 0) < 3 ? 0 : Math.max(Number(otpAckStatus.get(k) || 0), Number(u.update.status) || 0)); if (otpAckStatus.size > 500) otpAckStatus.delete(otpAckStatus.keys().next().value); } }
          log('ack', String(u.key.id || '').slice(0, 8), 'status', u.update.status, 'to', String(u.key.remoteJid || '').replace(/(\d{4})@/, '****@').slice(-24));
        }
      }
    });
    sock.ev.on('messages.upsert', async (event) => {
      if (event.type !== 'notify') return;
      for (const m of event.messages || []) {
        try {
          await handleIncoming(m);
        } catch (e) {
          log('message handling failed:', e.message);
        }
      }
    });
  } catch (e) {
    connecting = false;
    log('start failed:', e.message);
    if (!reconnectTimer) reconnectTimer = setTimeout(() => { reconnectTimer = null; start().catch(() => {}); }, 15000);
  }
}

async function handleIncoming(m) {
  if (!canSend()) return;
  if (!m?.key) return;
  if (m.key.fromMe) return;
  const jid = String(m.key.remoteJid || '');
  if (!jid || jid === 'status@broadcast') return;
  if (jid.endsWith('@g.us') && !ALLOW_GROUPS) return;
  if (jid.endsWith('@broadcast') || jid.endsWith('@newsletter')) return;
  if (map.isEmpty(m)) return;

  let text = map.extractText(m);
  if (PREFIX && jid.endsWith('@g.us')) {
    if (!text.trim().startsWith(PREFIX)) return;
    text = text.trim().slice(PREFIX.length).trim();
  }

  let waId = map.waIdFromJid(jid);
  if (jid.endsWith('@lid')) {
    // واتساب بيبعت أحيانا معرّف LID بدل الرقم؛ نجيب الرقم الحقيقي
    let pn = m.key.senderPn || m.key.remoteJidAlt || m.key.participantPn || '';
    if (!pn) {
      try { pn = (await sock.signalRepository?.lidMapping?.getPNForLID?.(jid)) || ''; } catch (_) {}
    }
    if (!pn) { log('lid بدون رقم، مفاتيح الرسالة:', Object.keys(m.key).join(',')); lidJids.set(waId, jid); }
    else waId = map.waIdFromJid(String(pn));
  }
  if (!waId) return;

  const name = m.pushName || '';
  const type = map.mediaTypeOf(m);
  const choiceId = map.choiceIdOf(m) || map.choiceFromText(text, lastMenu.get(waId));

  if (OPTOUT_RE.test(normOpt(text)) && db) {
    try {
      await db.collection('whatsappOptOut').doc(waId).set({ waId, at: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
      await sock.sendMessage(jid, { text: 'تمام، وقفنا الرسائل الدعائية على رقمك. لو احتجت أي مساعدة ابعتلنا هنا.' });
      log('optout ->', waId);
    } catch (e) { log('optout failed:', e.message); }
    return;
  }

  const res = await fetch(`${PLATFORM_URL}/api/whatsapp/bridge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-bridge-secret': BRIDGE_SECRET },
    body: JSON.stringify({ from: waId, name, text, messageId: m.key.id || '', type, choiceId }),
    signal: AbortSignal.timeout(45000),
  });

  if (!res.ok) {
    log('bridge HTTP', res.status, await res.text().catch(() => ''));
    return;
  }

  if (db) db.collection('whatsappConversations').doc(waId).set({ slot: CFG.id }, { merge: true }).catch(() => {});
  const data = await res.json();
  const messages = map.repliesToMessages(data?.replies).slice(0, 10);
  let firstItem = true;
  for (const item of messages) {
    if (!firstItem) await sleep(900 + Math.floor(Math.random() * 900)); // فاصل قصير بين رسايل نفس الرد
    firstItem = false;
    if (item.rows?.length) lastMenu.set(waId, item.rows);
    if (item.imageUrl && (await imageOk(item.imageUrl))) {
      await sock.sendMessage(jid, { image: { url: item.imageUrl }, caption: String(item.text || '').slice(0, 1000) });
    } else {
      await sock.sendMessage(jid, { text: item.text || item.imageUrl });
    }
  }
  try { await sock.readMessages([m.key]); } catch (_) {}
  log(`in ${waId} -> ${messages.length} رد`);
}

// ===== ردود الأدمن من اللوحة (outbox) =====
const claimed = new Set();

// يحدد الـ jid الصح للرد: LID محفوظ من رسالة واردة، أو رقم حقيقي موجود على واتساب، أو LID بالشكل (14+ رقم)
async function resolveJid(waId) {
  if (lidJids.has(waId)) return lidJids.get(waId);
  try {
    const found = await sock.onWhatsApp(waId);
    if (found && found[0]?.exists) return found[0].jid || map.jidFromWaId(waId);
  } catch (_) {}
  if (waId.length >= 14) return `${waId}@lid`;
  return null;
}

async function processOutbox(ref, data) {
  const id = ref.id;
  if (claimed.has(id)) return;
  if (!(await shouldHandle(data))) return;
  if (claimed.has(id)) return;
  claimed.add(id);
  const waId = String(data.waId || '');
  const isOtp = data.kind === 'otp';
  const skipLog = isOtp || String(data.kind || '').startsWith('campaign');
  const msgRef = !skipLog && waId && db ? db.collection('whatsappConversations').doc(waId).collection('messages').doc(`out_${id}`) : null;
  try {
    const age = data.createdAt?.toDate ? Date.now() - data.createdAt.toDate().getTime() : 0;
    if (age > (isOtp ? OTP_MAX_AGE_MS : OUTBOX_MAX_AGE_MS)) {
      if (isOtp) { await ref.set({ status: 'failed', error: 'expired', text: '[expired]', sentAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true }); log('otp expired ->', waId); return; }
      await ref.set({ status: 'failed', error: 'expired', sentAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
      if (msgRef) await msgRef.set({ status: 'failed' }, { merge: true }).catch(() => {});
      log('outbox expired ->', waId);
      return;
    }

    if (String(data.kind || '').startsWith('campaign') && isRestricted(CFG.id)) {
      await ref.set({ status: 'failed', error: 'restricted', sentAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
      log('outbox blocked (account restricted) ->', String(waId).slice(0, 4) + '***');
      return;
    }

    const gotIt = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists || snap.data().status !== 'pending') return false;
      tx.set(ref, { status: 'sending' }, { merge: true });
      return true;
    });
    if (!gotIt) return;

    if (isOtp) {
      // تأكد إن الرقم عليه واتساب قبل الإرسال (الإرسال لأرقام مش مسجلة بيرفع خطر الحظر)
      // فحص الوجود مش حاسم: خطأ أو رد فاضي أو exists:false = محاولة إرسال مباشرة واحدة + انتظار ack
      let found = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try { found = await sock.onWhatsApp(waId); } catch (e) { found = null; log('otp onWhatsApp error:', String(e.message || e).slice(0, 80)); }
        if (Array.isArray(found) && found[0]?.exists === true) break;
        if (attempt === 0) await new Promise((r) => setTimeout(r, 1000));
      }
      let directSend = false;
      if (!(Array.isArray(found) && found[0]?.exists === true)) {
        if (!ready) {
          await ref.set({ status: 'failed', error: 'bridge_not_ready', text: '[otp]', sentAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
          log('otp check negative and socket not ready ->', waId);
          return;
        }
        directSend = true;
        found = [{ jid: map.jidFromWaId(waId), exists: true }];
        log('otp check negative/inconclusive, one direct attempt ->', waId);
      }
      await new Promise((r) => setTimeout(r, 800 + Math.floor(Math.random() * 1200)));
      // الأفضل نبعت على LID لو معروف (مستخدمين كتير محادثتهم مع البوت على LID مش على الرقم)
      const pnJid = found[0].jid || map.jidFromWaId(waId);
      let lidJid = found[0].lid ? String(found[0].lid) : '';
      if (!lidJid) {
        try { lidJid = (await sock.signalRepository?.lidMapping?.getLIDForPN?.(pnJid)) || ''; } catch (_) {}
      }
      if (lidJid && !lidJid.includes('@')) lidJid += '@lid';
      const targetJid = lidJid || pnJid;
      const ackDeadline = Date.now() + 10000;
      async function sendOtpAndWait(jid, waitMs) {
        await acquireSlot('otp');
        let sent;
        try { sent = await sock.sendMessage(jid, { text: String(data.text || '') }); }
        catch (e) { log('otp send rejected:', String(e.message || e).slice(0, 80)); return { delivered: false, rejected: true }; }
        const sid = String(sent?.key?.id || '');
        log('otp jid', jid.replace(/^(\d{6})\d+/, '$1***'), jid.endsWith('@lid') ? '(lid)' : '(pn)', 'id', sid.slice(0, 8));
        const until = Math.min(ackDeadline, Date.now() + waitMs);
        while (sid && Date.now() < until) {
          if (otpAckStatus.has(sid)) {
            const status = otpAckStatus.get(sid);
            if (status >= 3) { otpAckStatus.delete(sid); return { delivered: true }; }
            if (status === 0) { otpAckStatus.delete(sid); return { delivered: false, rejected: true }; }
          }
          await new Promise((r) => setTimeout(r, 200));
        }
        otpAckStatus.delete(sid);
        return { delivered: false, rejected: false };
      }
      let result = await sendOtpAndWait(targetJid, 8000);
      // Fallback once only after an explicit LID rejection, not an uncertain timeout.
      if (!result.delivered && result.rejected && lidJid && pnJid !== targetJid && Date.now() < ackDeadline) {
        log('otp lid rejected, one pn fallback ->', waId);
        result = await sendOtpAndWait(pnJid, 8000);
      }
      if (!result.delivered) {
        await ref.set({ status: 'failed', error: 'not_delivered', text: '[otp]', sentAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
        log('otp delivery not confirmed ->', waId, result.rejected ? '(rejected)' : '(timeout)');
        return;
      }
      await ref.set({ status: 'sent', text: '[otp]', sentAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
      log('otp sent ->', waId, '(delivery ack confirmed)');
      return;
    }
    const target = await resolveJid(waId);
    if (!target) {
      await ref.set({ status: 'failed', error: 'not_on_whatsapp', sentAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
      if (msgRef) await msgRef.set({ status: 'failed' }, { merge: true }).catch(() => {});
      log('outbox failed (no valid jid) ->', waId);
      return;
    }
    await acquireSlot(String(data.kind || '').startsWith('campaign') ? 'campaign' : 'admin');
    const imgUrl = typeof data.imageUrl === 'string' && /^https?:\/\//.test(data.imageUrl) ? data.imageUrl : '';
    if (imgUrl && !(await imageOk(imgUrl))) throw new Error('image_too_large_or_unreachable');
    const sentOut = await sock.sendMessage(target, imgUrl ? { image: { url: imgUrl }, caption: String(data.text || '').slice(0, 1000) } : { text: String(data.text || '') });
    log('outbox jid', String(target).replace(/^(\d{6})\d+/, '$1***'), 'id', String(sentOut?.key?.id || '').slice(0, 8));
    await ref.set({ status: 'sent', sentAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
    if (msgRef) await msgRef.set({ status: 'sent' }, { merge: true }).catch(() => {});
    log('outbox sent ->', waId);
  } catch (e) {
    const err = String(e.message || e).slice(0, 200);
    if (String(data.kind || '').startsWith('campaign')) noteSendFail(err);
    await ref.set({ status: 'failed', error: err, ...(isOtp ? { text: '[otp]' } : {}), sentAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true }).catch(() => {});
    if (msgRef) await msgRef.set({ status: 'failed' }, { merge: true }).catch(() => {});
    log('outbox failed ->', waId, err);
  } finally {
    setTimeout(() => claimed.delete(id), 60000);
  }
}

async function sweepOutbox() {
  if (!db) return;
  try {
    const snap = await db.collection('whatsappOutbox').where('status', '==', 'pending').limit(50).get();
    for (const doc of snap.docs) await processOutbox(doc.ref, doc.data());
  } catch (e) {
    log('outbox sweep failed:', e.message);
  }
}

let watching = false;
function watchOutbox() {
  if (!db || watching) return;
  watching = true;
  db.collection('whatsappOutbox')
    .where('status', '==', 'pending')
    .onSnapshot(
      (snap) => {
        snap.docChanges().forEach((change) => {
          if (change.type !== 'added' && change.type !== 'modified') return;
          const data = change.doc.data() || {};
          if (data.status !== 'pending' || !ready) return;
          processOutbox(change.doc.ref, data);
        });
      },
      (err) => log('outbox watcher error:', err.message)
    );
  log('outbox watcher: ok');
}


// ===== حملات واتساب الإعلانية =====
const OPTOUT_RE = /^(ايقاف|ايقاف الرسائل|ايقاف الاشتراك|الغاء|الغاء الرسائل|الغاء الاشتراك|stop|unsubscribe|cancel subscription)$/i;
const normOpt = (t) => String(t || '').replace(/[\u064B-\u065F\u0670\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/["'«»“”.!؟?،,]/g, '').replace(/\s+/g, ' ').trim();
const OPTOUT_FOOTER = '\n\nلإيقاف الرسائل ارسل "إلغاء"';
const IMAGE_MAX_BYTES = 1.5 * 1024 * 1024;

// فحص حجم الصورة قبل الإرسال (من غير تحميلها في الذاكرة)
async function imageOk(url) {
  // GET بنطاق 0-0 بدل HEAD (الـ Worker بتاع R2 بيرفض HEAD)، ومن غير تحميل الصورة
  try {
    const r = await fetch(url, { headers: { Range: 'bytes=0-0' }, signal: AbortSignal.timeout(15000) });
    const type = String(r.headers.get('content-type') || '');
    const cr = String(r.headers.get('content-range') || '');
    const total = cr.includes('/') ? Number(cr.split('/').pop()) : Number(r.headers.get('content-length') || 0);
    try { await r.body?.cancel(); } catch (_) {}
    return (r.status === 200 || r.status === 206) && type.startsWith('image/') && total > 0 && total <= IMAGE_MAX_BYTES;
  } catch (_) { return false; }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let campaignBusy = false;

// ينتظر مدة معينة لكن يقطع لو الحملة اتوقفت أو الجسر فصل. يرجّع true لو لسه شغالة.
async function waitWhileRunning(cref, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    await sleep(Math.min(5000, end - Date.now()));
    if (!ready) return false;
    const st = (await cref.get()).data()?.status;
    if (st !== 'running') return false;
  }
  return true;
}

async function campaignTick() {
  if (campaignBusy || !ready || !sock || !db) return;
  if (!canSend() || isRestricted(CFG.id)) return;
  campaignBusy = true;
  try {
    const q = await db.collection('whatsappCampaigns').where('status', '==', 'running').limit(1).get();
    if (q.empty) return;
    const cref = q.docs[0].ref;
    log('campaign: شغالة', q.docs[0].id);
    let sinceBatch = 0;
    let consecutiveFails = 0;
    while (ready) {
      const c = (await cref.get()).data() || {};
      if (c.status !== 'running') break;
      if (isRestricted(CFG.id)) { log('campaign: الرقم ده مقيّد، بيقف هو بس'); break; }

      const day = new Date().toISOString().slice(0, 10);
      const statRef = db.collection('whatsappCampaignStats').doc(day);
      const stat = (await statRef.get()).data() || {};
      const sentToday = Number(stat.sent || 0);
      if (sentToday >= Number(c.dailyCap || 100)) {
        await cref.set({ status: 'paused', pausedReason: 'daily_cap' }, { merge: true });
        log('campaign: وقفت (الحد اليومي للحملة)');
        break;
      }
      const myCap = Number(slotCaps[CFG.id] || 0);
      if (myCap && Number(stat['sent_' + CFG.id] || 0) >= myCap) { log('campaign: الرقم ده وصل حده اليومي', myCap); break; }

      const rs = await cref.collection('recipients').where('status', '==', 'pending').limit(1).get();
      if (rs.empty) {
        const left = await cref.collection('recipients').where('status', '==', 'sending').limit(1).get();
        if (left.empty) {
          await cref.set({ status: 'done', finishedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
          log('campaign: خلصت');
        }
        break;
      }
      const rd = rs.docs[0];
      const claimedIt = await db.runTransaction(async (tx) => {
        const sn = await tx.get(rd.ref);
        if (!sn.exists || sn.data().status !== 'pending') return false;
        tx.set(rd.ref, { status: 'sending', slot: CFG.id, claimedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
        return true;
      });
      if (!claimedIt) { await sleep(500 + Math.floor(Math.random() * 800)); continue; }
      const r = rd.data();
      const inc = admin.firestore.FieldValue.increment(1);

      const opted = await db.collection('whatsappOptOut').doc(r.waId).get();
      if (opted.exists) {
        await rd.ref.set({ status: 'skipped', error: 'opted_out' }, { merge: true });
        await cref.set({ skipped: inc, skippedOptOut: inc }, { merge: true });
        continue;
      }
      let found = null;
      try { found = await sock.onWhatsApp(r.waId); } catch (_) {}
      if (!found || !found[0]?.exists) {
        await rd.ref.set({ status: 'skipped', error: 'not_on_whatsapp' }, { merge: true });
        await cref.set({ skipped: inc, skippedNoWa: inc }, { merge: true });
        await sleep(1500 + Math.floor(Math.random() * 1500));
        continue;
      }
      const pnJid = found[0].jid || map.jidFromWaId(r.waId);
      let lidJid = found[0].lid ? String(found[0].lid) : '';
      if (lidJid && !lidJid.includes('@')) lidJid += '@lid';
      const target = lidJid || pnJid;
      const greeting = r.name ? `أهلاً ${r.name} 👋\n` : '';
      const msgText = String(c.message || '');
      const footer = msgText.includes('إلغاء') ? '' : OPTOUT_FOOTER;
      const body = (greeting + msgText).slice(0, 1024 - footer.length) + footer;
      try {
        await acquireSlot('campaign');
        if (c.imageUrl && (await imageOk(c.imageUrl))) {
          await sock.sendMessage(target, { image: { url: c.imageUrl }, caption: body });
        } else if (c.imageUrl) {
          throw new Error('image_unavailable');
        } else {
          await sock.sendMessage(target, { text: body });
        }
        await rd.ref.set({ status: 'sent', slot: CFG.id, sentAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
        await cref.set({ sent: inc }, { merge: true });
        await statRef.set({ sent: inc, ['sent_' + CFG.id]: inc }, { merge: true });
        consecutiveFails = 0;
        failStamps = [];
        sinceBatch++;
        log('campaign: sent ->', r.waId.replace(/\d{4}$/, '****'));
      } catch (e) {
        const err = String(e.message || e).slice(0, 120);
        await rd.ref.set({ status: 'failed', slot: CFG.id, error: err }, { merge: true });
        await cref.set({ failed: inc }, { merge: true });
        consecutiveFails++;
        noteSendFail(err);
        log('campaign: failed ->', err);
        if (consecutiveFails >= 5) {
          await cref.set({ status: 'paused', pausedReason: 'errors' }, { merge: true });
          log('campaign: وقفت تلقائي (5 أخطاء ورا بعض)');
          break;
        }
      }

      // تأخير عشوائي بين الرسائل، وراحة أطول بعد كل دفعة
      if (sinceBatch >= Number(c.batchSize || 10)) {
        sinceBatch = 0;
        if (!(await waitWhileRunning(cref, (5 + Math.random() * 5) * 60 * 1000))) break;
      } else if (!(await waitWhileRunning(cref, (25 + Math.random() * 45) * 1000))) break;
    }
  } catch (e) {
    log('campaign error:', e.message);
  } finally {
    campaignBusy = false;
  }
}

setInterval(campaignTick, 20000);


  async function heartbeat() {
    if (!db || (CFG.manual && !started)) return;
    try {
      await db.collection('bridgeStatus').doc(CFG.id).set({ ready, at: admin.firestore.FieldValue.serverTimestamp(), started, sendEnabled: canSend(), ...(pairPhone ? { pairPhone } : {}), ...(ready ? { pairingCode: admin.firestore.FieldValue.delete(), state: 'connected' } : {}) }, { merge: true });
    } catch (e) { log('heartbeat failed:', e.message); }
  }
  setInterval(heartbeat, 30000);

  async function wipeLocal() {
    try { for (const f of fs.existsSync(CFG.authDir) ? fs.readdirSync(CFG.authDir) : []) fs.rmSync(path.join(CFG.authDir, f), { recursive: true, force: true }); } catch (_) {}
    if (backupTimer) { clearTimeout(backupTimer); backupTimer = null; }
    if (db) { try { await authBackupRef().delete(); } catch (_) {} }
  }
  async function boot() {
    if (started) return;
    started = true;
    await restoreAuth();
    watchOutbox();
    await start();
  }
  async function configure(phone) {
    phone = digitsOf(phone);
    if (!phone) return;
    if (started && phone === pairPhone) return;
    if (started) await remove(true);
    if (phone === digitsOf(ENV_PAIR_PHONE) || Object.entries(slotCfg.extra).some(([i, c]) => i !== CFG.id && c.phone === phone && c.enabled)) { log('الرقم ده مضاف في خانة تانية. تجاهل.'); return; }
    pairPhone = phone;
    // بعد restart نفس الرقم: لا نمسح جلسة Firestore المحفوظة (وإلا الرقم المتصل يحتاج ربط من جديد)
    let keep = false;
    if (db) {
      try {
        const st0 = (await db.collection('bridgeStatus').doc(CFG.id).get()).data() || {};
        const bk0 = await authBackupRef().get();
        keep = digitsOf(st0.pairPhone) === phone && bk0.exists && Object.keys((bk0.data() || {}).files || {}).length > 0;
      } catch (_) {}
    }
    if (!keep) await wipeLocal(); else log('نفس الرقم وجلسته محفوظة: استعادة بدون مسح');
    await boot();
  }
  async function remove(keepStatus) {
    started = false; ready = false; slotReady[CFG.id] = false; connecting = false;
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    const s0 = sock; sock = null;
    try { await s0?.logout(); } catch (_) { try { s0?.end(undefined); } catch (__) {} }
    await wipeLocal();
    pairPhone = '';
    if (db && !keepStatus) { try { await db.collection('bridgeStatus').doc(CFG.id).delete(); } catch (_) {} }
    log('slot removed');
  }
  async function requestCode() {
    if (!pairPhone) { await pubCode('no_phone'); return; }
    if (!started) { await pubCode('not_started'); return; }
    if (ready) { await pubCode('already_connected'); return; }
    forceNext = true;
    await pubCode('waiting');
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    try { sock?.end(undefined); } catch (_) {}
    sock = null; connecting = false;
    await start();
  }

  // ---- ملف واتساب الموحّد (صورة + About + حقول البيزنس) من settings/whatsappProfile
  let profileBusy = false;
  async function applyProfile(force) {
    if (!db || !sock || !ready || profileBusy) return;
    const pc = profileCfg;
    if (!pc.loaded) return;
    if (isRestricted(CFG.id)) return;
    const fields = { displayName: pc.displayName, imageUrl: pc.imageUrl, about: pc.about, description: pc.description, website: pc.website, address: pc.address, email: pc.email };
    if (!fields.displayName && !fields.imageUrl && !fields.about && !fields.description && !fields.website && !fields.address && !fields.email) return;
    const version = require('crypto').createHash('md5').update(JSON.stringify(fields)).digest('hex').slice(0, 12);
    const ref = db.collection('bridgeStatus').doc(CFG.id);
    let prev = {};
    try { prev = ((await ref.get()).data() || {}).profile || {}; } catch (_) {}
    const wantAuto = pc.autoApply && prev.version !== version;
    const wantForce = pc.applyAllAt && Number(pc.applyAllAt) > Number(prev.applyAllAt || 0);
    if (!wantAuto && !wantForce) return;
    profileBusy = true;
    const res = {};
    try {
      if (fields.displayName) {
        try { await sock.updateProfileName(String(fields.displayName).slice(0, 25)); res.name = 'ok'; }
        catch (e) { res.name = 'failed: ' + String(e.message || e).slice(0, 80); }
      }
      if (fields.imageUrl) {
        try {
          const r = await fetch(fields.imageUrl);
          if (!r.ok) throw new Error('http ' + r.status);
          const buf = Buffer.from(await r.arrayBuffer());
          await sock.query({ tag: 'iq', attrs: { to: 's.whatsapp.net', type: 'set', xmlns: 'w:profile:picture' }, content: [{ tag: 'picture', attrs: { type: 'image' }, content: buf }] });
          res.picture = 'ok';
        } catch (e) { res.picture = 'failed: ' + String(e.message || e).slice(0, 80); }
      }
      if (fields.about) {
        try { await sock.updateProfileStatus(String(fields.about).slice(0, 139)); res.about = 'ok'; }
        catch (e) { res.about = 'failed: ' + String(e.message || e).slice(0, 80); }
      }
      if (fields.description || fields.website || fields.address || fields.email) {
        try {
          if (typeof sock.updateBussinesProfile !== 'function') throw new Error('unsupported');
          const args = {};
          if (fields.description) args.description = String(fields.description).slice(0, 512);
          if (fields.address) args.address = String(fields.address).slice(0, 256);
          if (fields.email) args.email = String(fields.email).slice(0, 128);
          if (fields.website) args.websites = [String(fields.website).slice(0, 256)];
          await sock.updateBussinesProfile(args);
          res.business = 'ok';
        } catch (e) { res.business = 'مش مدعوم لهذا الرقم (' + String(e.message || e).slice(0, 60) + ')'; }
      }
    } finally { profileBusy = false; }
    log('profile applied', CFG.id, JSON.stringify(res));
    try { await ref.set({ profile: { version, applyAllAt: Number(pc.applyAllAt || 0), atMs: Date.now(), result: res } }, { merge: true }); } catch (_) {}
  }
  return { boot, configure, remove, requestCode, heartbeat, applyProfile, setSend: (v) => { sendEnabled = !!v; }, isReady: () => ready, isStarted: () => started, shutdown: () => { try { sock?.end(undefined); } catch (_) {} } };
}

const slots = {
  main: createSlot({ id: 'main', authDir: AUTH_DIR, authDoc: 'whatsapp-v7', pairPhone: ENV_PAIR_PHONE, manual: false }),
};
function ensureSlot(id) {
  if (!slots[id]) slots[id] = createSlot({ id, authDir: AUTH_DIR + '-' + id, authDoc: 'whatsapp-v7-' + id, pairPhone: '', manual: true });
  return slots[id];
}
ensureSlot('backup');

async function readRestriction() {
  if (!db) return;
  try {
    const d = (await db.collection('bridgeStatus').doc('restriction').get()).data() || {};
    for (const k of Object.keys(d)) { if (/(Auto|Reason)$/.test(k)) continue; const m = /^untilMs(?:_(.+))?$/.exec(k); if (m) restrictedUntil[m[1] || 'main'] = Number(d[k] || 0); }
  } catch (_) {}
}
setInterval(readRestriction, 30000);

function watchSlotConfig() {
  if (!db) return;
  db.collection('settings').doc('whatsappProfile').onSnapshot(
    (snap) => {
      const d = snap.exists ? snap.data() || {} : {};
      Object.assign(profileCfg, { loaded: true, autoApply: d.autoApply !== false, displayName: String(d.displayName || ''), imageUrl: String(d.imageUrl || ''), about: String(d.about || ''), description: String(d.description || ''), website: String(d.website || ''), address: String(d.address || ''), email: String(d.email || ''), applyAllAt: Number(d.applyAllAt || 0) });
      for (const id of Object.keys(slots)) { try { slots[id].applyProfile(false).catch((e) => log('profile apply failed:', e.message)); } catch (_) {} }
    },
    (err) => log('profile watcher error:', err.message)
  );
  db.collection('bridgeSlots').onSnapshot(
    (snap) => {
      snap.docChanges().forEach(async (ch) => {
        const d = ch.doc.data() || {};
        try {
          const id = ch.doc.id;
          if (id === 'main') { slotCaps.main = d.dailyCap !== undefined && Number(d.dailyCap) >= 0 ? Number(d.dailyCap) : 100; slotCfg.paused.main = d.paused === true; return; }
          if (id === 'config') { slotCfg.primary = d.primary && d.primary !== 'config' ? String(d.primary) : 'main'; return; }
          if (!/^[a-z0-9]{2,16}$/.test(id)) return;
          const prev = slotCfg.extra[id] || { phone: '', enabled: false, sendEnabled: false, requestAt: 0 };
          if (ch.type === 'removed' || !d.phone || d.enabled === false) {
            slotCfg.extra[id] = { phone: '', enabled: false, sendEnabled: false, requestAt: 0 };
            slotCfg.paused[id] = false;
            if (slots[id]) await slots[id].remove(ch.type === 'removed' ? false : true);
            return;
          }
          const active = Object.entries(slotCfg.extra).filter(([i, c]) => i !== id && c.enabled && slots[i] && slots[i].isStarted()).length + 1; // + main
          if (!prev.enabled && active >= MAX_SLOTS) {
            log('حد الأرقام المتصلة', MAX_SLOTS, '— رفض', id);
            try { await db.collection('bridgeStatus').doc(id).set({ state: 'limit', ready: false, error: 'تم الوصول للحد الأقصى للأرقام المتصلة (' + MAX_SLOTS + ')', at: admin.firestore.FieldValue.serverTimestamp() }, { merge: true }); } catch (_) {}
            return;
          }
          slotCaps[id] = d.dailyCap !== undefined && Number(d.dailyCap) >= 0 ? Number(d.dailyCap) : 20;
          slotCfg.paused[id] = d.paused === true;
          slotCfg.extra[id] = { phone: digitsOf(d.phone), enabled: true, sendEnabled: d.sendEnabled === true, requestAt: Number(d.requestAt || 0) };
          const sl = ensureSlot(id);
          await sl.configure(d.phone);
          if (slotCfg.extra[id].requestAt && slotCfg.extra[id].requestAt !== prev.requestAt) await sl.requestCode();
        } catch (e) { log('slot config failed:', e.message); }
      });
    },
    (err) => log('slot config watcher error:', err.message)
  );
  log('slot config watcher: ok');
}

http
  .createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(Object.values(slots).some((x) => x.isReady()) ? 'ok: connected' : 'ok: starting');
  })
  .listen(PORT, () => log(`health on :${PORT}`));

(async () => {
  if (!BRIDGE_SECRET) log('تحذير: BRIDGE_SECRET غير موجود — المنصة هترفض كل الطلبات');
  if (!db) log('تحذير: ردود الأدمن من اللوحة مش هتوصل (Firebase مش متظبط)');
  if (!ENV_PAIR_PHONE) log('ملاحظة: PAIR_PHONE مش متظبط — الربط هيبقى بـ QR في اللوج');
  await loadBaileys();
  await readRestriction();
  await slots.main.boot();
  watchSlotConfig();
})();

process.on('SIGTERM', async () => {
  log('SIGTERM — إغلاق');
  for (const x of Object.values(slots)) x.shutdown();
  process.exit(0);
});
