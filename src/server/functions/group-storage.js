/**
 * تخزين المجموعات والكوتة — SHR-22 (أ/ب/ج/د/هـ) وإضافة المساحة الشهرية SHR-23.
 *
 * القاعدة: المصدر الوحيد للحقيقة هو السيرفر. حجم المجموعة بيتحسب من مستندات المحتوى
 * الفعلية (videos/files/recordings) مش من عدّاد يكتبه العميل، والحد = شريحة الاشتراك
 * + الإضافة الشهرية النشطة. الرفع بقى على مرحلتين:
 *   1) createGroupUpload  → فحص الكوتة + حجز مؤقت (uploadReservations) + رابط PUT موقّع بسقف حجم.
 *   2) registerGroupUpload → HEAD على R2 للتحقق من الحجم الحقيقي، ثم تسجيل المحتوى وتحرير الحجز.
 * الحجوزات المنتهية بتتمسح دوريًا (sweepGroupUploads) مع ملفاتها اليتيمة.
 */
const { onCall, HttpsError } = require('./shim').https;
const { optionalId } = require('./validate-id');
const { onSchedule } = require('./shim').scheduler;
const admin = require('firebase-admin');
const crypto = require('crypto');
const { presignedUrl, headObject, deleteObject } = require('./r2');
const plans = require('./group-plans')._plans;
const { getLegal } = require('./legal-settings');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;
const GB = 1024 * 1024 * 1024;
const MAX_FILE_BYTES = 5 * GB;          // سقف الملف الواحد
const UPLOAD_TTL_MS = 60 * 60 * 1000;   // صلاحية رابط الرفع ساعة
const ADDON = { gb: 10, pricePerMonth: 25, days: 30 };
const WARN_80 = 80, WARN_95 = 95, FULL = 100;
const RESERVATIONS = 'uploadReservations';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const reqUid = (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  return uid;
};
async function isAdminUid(uid) {
  const p = (await db.collection('users').doc(uid).get()).data() || {};
  return p.isAdmin === true || p.role === 'admin';
}

/** هل الإضافة الشهرية نشطة الآن؟ */
function addonActive(g, now = Date.now()) {
  const a = g?.storageAddon;
  if (!a || a.active !== true) return false;
  const until = Number(a.activeUntilMs || 0);
  return until === 0 || until > now;
}
function addonView(g, now = Date.now()) {
  const a = g?.storageAddon || null;
  return {
    active: addonActive(g, now), gb: Number(a?.gb || ADDON.gb), pricePerMonth: Number(a?.pricePerMonth || ADDON.pricePerMonth),
    activeUntilMs: Number(a?.activeUntilMs || 0), nextChargeAtMs: Number(a?.nextChargeAtMs || 0), removedAtMs: Number(a?.removedAtMs || 0),
  };
}
/** حد المساحة الفعلي = شريحة الاشتراك + الإضافة النشطة. */
function limitBytesFor(g, now = Date.now()) {
  const subGb = Number(g?.subscription?.gb || 0);
  const addonGb = addonActive(g, now) ? Number(g?.storageAddon?.gb || ADDON.gb) : 0;
  return Math.max(0, subGb + addonGb) * GB;
}

async function loadGroup(groupId) {
  const id = String(groupId || '').trim();
  if (!id) throw new HttpsError('invalid-argument', 'معرف المجموعة غير صحيح');
  const ref = db.collection('groups').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'المجموعة غير موجودة');
  return { ref, id, g: snap.data() || {} };
}

/** صلاحية: صاحب المجموعة أو الأدمن أو محرر عنده [perm]. */
async function loadManageable(uid, groupId, perm, { requireActive = true } = {}) {
  const { ref, id, g } = await loadGroup(groupId);
  let allowed = g.ownerUid === uid || (await isAdminUid(uid));
  if (!allowed && perm) {
    const m = (await ref.collection('members').doc(uid).get()).data() || {};
    allowed = m.role === 'editor' && !!m.permissions && m.permissions[perm] === true;
  }
  if (!allowed) throw new HttpsError('permission-denied', 'ليست لديك صلاحية لهذا الإجراء في المجموعة');
  if (requireActive && g.status === 'frozen') throw new HttpsError('failed-precondition', 'المجموعة مجمّدة. جدّد الاشتراك أولاً');
  return { ref, id, g };
}

/**
 * SHR-22أ: الحجم الفعلي من مستندات المحتوى + الحجوزات النشطة.
 * بيرجّع النسبة والتحذير (80/95/100%) والحد والمساحة المتبقية.
 */
async function computeGroupUsage(groupId) {
  const { ref, g } = await loadGroup(groupId);
  const now = Date.now();
  let usedBytes = 0, contentCount = 0;
  for (const col of ['videos', 'files', 'recordings']) {
    const s = await ref.collection(col).get();
    s.forEach((d) => { usedBytes += Math.max(0, Number(d.data()?.size || 0)); contentCount++; });
  }
  const quizzes = await ref.collection('quizzes').get();
  contentCount += quizzes.size;
  const rs = await ref.collection(RESERVATIONS).get();
  let reservedBytes = 0;
  rs.forEach((d) => {
    const r = d.data() || {};
    if (r.done === true) return;
    if (Number(r.expiresAtMs || 0) <= now) return;
    reservedBytes += Math.max(0, Number(r.size || 0));
  });
  const limitBytes = limitBytesFor(g, now);
  const totalBytes = usedBytes + reservedBytes;
  const percent = limitBytes > 0 ? Math.min(100, Math.round((totalBytes / limitBytes) * 10000) / 100) : 100;
  const warning = percent >= FULL ? 'full' : percent >= WARN_95 ? 'critical' : percent >= WARN_80 ? 'warn' : null;
  return {
    groupId: ref.id, usedBytes, reservedBytes, totalBytes, limitBytes,
    remainingBytes: Math.max(0, limitBytes - totalBytes), percent, warning, contentCount,
    addon: addonView(g, now),
  };
}

/** يزامن عدّاد storageBytes المخزّن مع الحساب الفعلي (كاش للقراءة السريعة فقط). */
async function syncGroupStorage(groupId) {
  const u = await computeGroupUsage(groupId);
  await db.collection('groups').doc(u.groupId).update({ storageBytes: u.usedBytes, contentCount: u.contentCount });
  return u;
}

async function assertUnderLimit(g, usage, extraBytes) {
  if (!g?.subscription) return; // مجموعة قديمة بدون اشتراك = بلا حدود (سلوك plans.effectiveState 'legacy')
  const st = plans.effectiveState(g, await plans.getPricing());
  if (st === 'readonly' || st === 'suspended') throw new HttpsError('failed-precondition', 'اشتراك المجموعة منتهي. جدّد الاشتراك لرفع محتوى جديد.');
  const need = Math.max(0, Number(extraBytes || 0));
  if (usage.totalBytes + need > usage.limitBytes) {
    const freeGb = Math.max(0, (usage.limitBytes - usage.totalBytes) / GB);
    throw new HttpsError('failed-precondition', `المساحة المتاحة (${round2(freeGb)} جيجا) لا تكفي لرفع ${round2(need / GB)} جيجا. ارتقِ بالشريحة، أضف مساحة، أو احذف محتوى.`);
  }
}

/** SHR-22ب: حجز مساحة قبل الرفع + رابط PUT موقّع بسقف حجم. */
async function createUpload(request) {
  const uid = reqUid(request);
  const kind = String(request.data?.kind || '');
  if (!['videos', 'files'].includes(kind)) throw new HttpsError('invalid-argument', 'نوع المحتوى غير صحيح');
  const { ref, id, g } = await loadManageable(uid, request.data?.groupId, kind === 'videos' ? 'uploadVideos' : 'uploadFiles');
  const contentType = String(request.data?.contentType || 'application/octet-stream');
  if (kind === 'files' && contentType !== 'application/pdf') throw new HttpsError('invalid-argument', 'الملفات يجب أن تكون PDF');
  if (kind === 'videos' && !contentType.startsWith('video/')) throw new HttpsError('invalid-argument', 'الملف يجب أن يكون فيديو');
  const size = Math.floor(Number(request.data?.size || 0));
  if (!(size > 0)) throw new HttpsError('invalid-argument', 'حجم الملف غير معروف. أعد المحاولة من المتصفح.');
  if (size > MAX_FILE_BYTES) throw new HttpsError('invalid-argument', 'الحد الأقصى للملف 5 جيجا');
  const usage = await computeGroupUsage(id);
  await assertUnderLimit(g, usage, size);
  const safe = String(request.data?.fileName || 'file').replace(/[^a-zA-Z0-9._-]/g, '_').slice(-120) || 'file';
  const key = `groups/${id}/${kind}/${Date.now()}_${crypto.randomBytes(3).toString('hex')}_${safe}`;
  const signed = presignedUrl({ method: 'PUT', key, expiresSeconds: Math.floor(UPLOAD_TTL_MS / 1000), contentType, contentLength: size });
  const doc = ref.collection(RESERVATIONS).doc();
  await doc.set({
    key, size, kind, uid, contentType, fileName: safe, done: false,
    createdAtMs: Date.now(), expiresAtMs: Date.now() + UPLOAD_TTL_MS, createdAt: FV.serverTimestamp(),
  });
  return { ok: true, url: signed.url, key, reservationId: doc.id, expiresAtMs: signed.expiresAtMs, maxBytes: size, usage: { ...usage, totalBytes: usage.totalBytes + size, percent: Math.min(100, Math.round(((usage.totalBytes + size) / Math.max(1, usage.limitBytes)) * 10000) / 100) } };
}

/** SHR-22ب/ج: تسجيل المحتوى بعد الرفع مع التحقق من الحجم الحقيقي (HEAD) لا من رقم العميل. */
async function registerContent(request) {
  const uid = reqUid(request);
  const kind = String(request.data?.kind || '');
  if (!['videos', 'files'].includes(kind)) throw new HttpsError('invalid-argument', 'نوع المحتوى غير صحيح');
  const { ref, id, g } = await loadManageable(uid, request.data?.groupId, kind === 'videos' ? 'uploadVideos' : 'uploadFiles');
  const title = String(request.data?.title || '').trim().slice(0, 120);
  if (!title) throw new HttpsError('invalid-argument', 'اكتب عنوانًا للمحتوى');
  const r2Key = String(request.data?.r2Key || '').trim();
  if (!r2Key.startsWith(`groups/${id}/`) || r2Key.includes('..')) throw new HttpsError('invalid-argument', 'مسار الملف غير صحيح');
  const reservationId = optionalId(request.data?.reservationId, 'reservationId');
  let reserved = null, resRef = null;
  if (reservationId) {
    resRef = ref.collection(RESERVATIONS).doc(reservationId);
    const rs = await resRef.get();
    if (!rs.exists) throw new HttpsError('failed-precondition', 'الحجز غير موجود أو انتهت صلاحيته. ارفع الملف مرة أخرى.');
    reserved = rs.data() || {};
    if (String(reserved.key) !== r2Key) throw new HttpsError('invalid-argument', 'الملف المرفوع لا يطابق الحجز');
  }
  let head;
  try { head = await headObject(r2Key); } catch (e) { throw new HttpsError('failed-precondition', 'تعذّر التحقق من الملف المرفوع على التخزين. أعد المحاولة.'); }
  if (!head.exists) throw new HttpsError('failed-precondition', 'الملف لم يصل للتخزين. أعد الرفع.');
  const actual = Math.max(0, Number(head.size || 0));
  if (reserved && actual > Number(reserved.size || 0)) {
    try { await deleteObject(r2Key); } catch (_) {}
    if (resRef) await resRef.delete().catch(() => {});
    throw new HttpsError('failed-precondition', `حجم الملف المرفوع (${round2(actual / 1048576)} ميجا) أكبر من المساحة المحجوزة (${round2(Number(reserved.size || 0) / 1048576)} ميجا). ارفع ملفًا بالحجم المعلن.`);
  }
  const usage = await computeGroupUsage(id);
  await assertUnderLimit(g, usage, actual);
  const doc = ref.collection(kind).doc();
  await db.runTransaction(async (t) => {
    t.set(doc, { title, r2Key, size: actual, contentType: String(head.contentType || request.data?.contentType || ''), createdAt: FV.serverTimestamp(), order: Date.now() });
    t.update(ref, { storageBytes: FV.increment(actual), contentCount: FV.increment(1) });
    if (resRef) t.delete(resRef);
  });
  return { ok: true, id: doc.id, size: actual, usage: await computeGroupUsage(id) };
}

/** إلغاء حجز (فشل الرفع أو تراجع المستخدم) + حذف الملف اليتيم لو اترفع. */
async function cancelUpload(request) {
  const uid = reqUid(request);
  const { ref, id } = await loadManageable(uid, request.data?.groupId, 'uploadFiles', { requireActive: false }).catch(async () => loadManageable(uid, request.data?.groupId, 'uploadVideos', { requireActive: false }));
  const rid = optionalId(request.data?.reservationId, 'reservationId');
  if (!rid) throw new HttpsError('invalid-argument', 'الحجز غير محدد');
  const resRef = ref.collection(RESERVATIONS).doc(rid);
  const rs = await resRef.get();
  if (!rs.exists) return { ok: true, cancelled: false };
  const key = String(rs.data()?.key || '');
  if (key && key.startsWith(`groups/${id}/`)) { try { await deleteObject(key); } catch (_) {} }
  await resRef.delete();
  return { ok: true, cancelled: true };
}

/** SHR-22هـ: حالة الاستخدام للمالك/المحرر/الأعضاء (تحذيرات 80/95/100). */
exports.getGroupUsage = onCall(async (request) => {
  const uid = reqUid(request);
  const { ref, id, g } = await loadGroup(request.data?.groupId);
  const allowed = g.ownerUid === uid || (await isAdminUid(uid)) || (await ref.collection('members').doc(uid).get()).exists;
  if (!allowed) throw new HttpsError('permission-denied', 'لست عضوًا في هذه المجموعة');
  const usage = await computeGroupUsage(id);
  return { ok: true, ...usage, canUpload: usage.percent < FULL };
});

exports.createGroupUpload = onCall(async (request) => createUpload(request));
exports.registerGroupUpload = onCall(async (request) => registerContent(request));
exports.cancelGroupUpload = onCall(async (request) => cancelUpload(request));

/** إعادة حساب الحجم الفعلي وتصحيح الكاش (للمالك/الأدمن). */
exports.recomputeGroupStorage = onCall(async (request) => {
  const uid = reqUid(request);
  const { id } = await loadManageable(uid, request.data?.groupId, null, { requireActive: false });
  return { ok: true, ...(await syncGroupStorage(id)) };
});

// ---------------------------------------------------------------- SHR-23: إضافة 10 جيجا شهريًا
async function notify(uid, title, body, extra = {}, docId) {
  try {
    const col = db.collection('users').doc(uid).collection('notifications');
    const id = docId || col.doc().id;
    const data = { title, body, read: false, createdAt: FV.serverTimestamp(), ...extra };
    await col.doc(id).set(data, { merge: true });
    await db.collection('notifications').doc(`${uid}_${id}`).set({ ...data, userId: uid }, { merge: true });
  } catch (e) { console.error('notify failed', e); }
}

/**
 * مسار قديم للويب فقط: بينشئ طلب دفع (payments) لإضافة المساحة.
 * التطبيقات (أندرويد/ديسكتوب) مش بتستخدمها — بتستخدم `createPaymentIntent({ kind: 'storage_addon', id: groupId })`
 * من طبقة الدفع الموحّدة. مفيش منطق طلب مكرر هنا: التفعيل في الحالتين بيتم بـactivateGroupStorageAddon.
 */
exports.buyGroupStorageAddon = onCall(async (request) => {
  const uid = reqUid(request);
  const { ref, id, g } = await loadManageable(uid, request.data?.groupId, null, { requireActive: false });
  if (!g.subscription) throw new HttpsError('failed-precondition', 'المجموعة بدون اشتراك. اشترك في شريحة أولاً.');
  if (addonActive(g)) throw new HttpsError('failed-precondition', 'الإضافة الشهرية مفعّلة بالفعل.');
  // SHR-33/36: السعر والسعة من settings/legal مش أرقام ثابتة في الكود
  const legal = await getLegal(db);
  const amount = Number(legal.addonBlockPriceEGP || ADDON.pricePerMonth);
  const gb = Number(legal.addonBlockGB || ADDON.gb);
  const payRef = db.collection('payments').doc();
  await payRef.set({
    uid, type: 'group_storage_addon', groupId: id, groupName: String(g.name || ''),
    amount, currency: 'EGP', status: 'pending', source: String(request.data?.source || 'web'),
    addonGb: gb, createdAt: FV.serverTimestamp(), createdAtMs: Date.now(),
    description: `إضافة ${gb} جيجا لمجموعة «${g.name || ''}» لمدة شهر`,
  });
  await plans.logEvent('addon_pending', id, g, { actorUid: uid, amount, details: `إضافة ${gb} جيجا` });
  return { ok: true, paymentId: payRef.id, amount, gb, currency: 'EGP', status: 'pending' };
});

/**
 * تفعيل إضافة المساحة بعد تأكيد الدفع — الدالة المصدَّرة اللي طبقة الدفع بتناديها.
 * activateGroupStorageAddon({ paymentId, userId, groupId, months }) → { ok, expiresAtMs }
 * idempotent بنفس paymentId، وبتمدد من نهاية المدة الحالية لو فيه إضافة نشطة.
 */
async function activateGroupStorageAddon({ paymentId, userId, groupId, months } = {}) {
  const pid = String(paymentId || '').trim();
  const gid = String(groupId || '').trim();
  const uid = String(userId || '').trim();
  const nMonths = Math.max(1, Math.min(12, Math.floor(Number(months) || 1)));
  if (!gid) throw new HttpsError('invalid-argument', 'معرّف المجموعة مطلوب لتفعيل الإضافة');
  if (!pid) throw new HttpsError('invalid-argument', 'معرّف الدفع مطلوب لتفعيل الإضافة');
  const payRef = db.collection('payments').doc(pid);
  const out = await db.runTransaction(async (t) => {
    const gRef = db.collection('groups').doc(gid);
    const [gs, ps] = [await t.get(gRef), await t.get(payRef)];
    if (!gs.exists) throw new HttpsError('not-found', 'المجموعة غير موجودة');
    const g = gs.data() || {};
    if (uid && g.ownerUid !== uid) throw new HttpsError('permission-denied', 'المجموعة ليست ملك هذا المستخدم');
    const pay = ps.exists ? (ps.data() || {}) : null;
    if (pay && pay.addonApplied === true) return { ok: true, already: true, expiresAtMs: Number(g.storageAddon?.activeUntilMs || 0) };
    const now = Date.now();
    const base = addonActive(g, now) ? Number(g.storageAddon?.activeUntilMs || now) : now;
    const until = base + nMonths * ADDON.days * 24 * 3600 * 1000;
    const gb = Number(pay?.addonGb || g.storageAddon?.gb || ADDON.gb);
    t.update(gRef, {
      storageAddon: {
        gb, pricePerMonth: Number(pay?.amount || g.storageAddon?.pricePerMonth || ADDON.pricePerMonth), active: true,
        addedAtMs: Number(g.storageAddon?.addedAtMs || now), lastPaidAtMs: now, activeUntilMs: until, nextChargeAtMs: until,
        paymentId: pid, removedAtMs: 0, months: nMonths,
      },
    });
    if (pay) t.update(payRef, { addonApplied: true, addonAppliedAtMs: now });
    return { ok: true, expiresAtMs: until, gb, ownerUid: String(g.ownerUid || '') };
  });
  if (out.ok && !out.already && out.ownerUid) {
    const g = (await db.collection('groups').doc(gid).get()).data() || {};
    await plans.logEvent('addon_active', gid, g, { amount: ADDON.pricePerMonth, details: `إضافة ${out.gb} جيجا حتى ${new Date(out.expiresAtMs).toISOString().slice(0, 10)}` });
    await notify(out.ownerUid, 'تمت إضافة المساحة', `تمت إضافة ${out.gb} جيجا لمجموعة «${g.name || ''}» لمدة ${nMonths} شهر.`, { type: 'group_storage_addon', groupId: gid }, `gaddon_${gid}_${out.expiresAtMs}`);
  }
  return { ok: out.ok, expiresAtMs: Number(out.expiresAtMs || 0) };
}

/** تفعيل الإضافة بعد تأكيد الدفع (تُستدعى من مسار تأكيد الدفع). idempotent. */
async function applyStorageAddonPayment(paymentId) {
  const id = String(paymentId || '').trim();
  if (!id) return { ok: false };
  const ps = await db.collection('payments').doc(id).get();
  if (!ps.exists) return { ok: false, reason: 'not_found' };
  const p = ps.data() || {};
  if (p.type !== 'group_storage_addon' || !p.groupId) return { ok: false, reason: 'not_addon' };
  const r = await activateGroupStorageAddon({ paymentId: id, userId: p.uid, groupId: p.groupId, months: 1 });
  return { ok: r.ok, groupId: String(p.groupId), until: r.expiresAtMs, gb: ADDON.gb };
}

/** إلغاء الإضافة: بتفضل نشطة لحد نهاية المدة المدفوعة وبعدها ما تتجددش. */
exports.removeGroupStorageAddon = onCall(async (request) => {
  const uid = reqUid(request);
  const { ref, id, g } = await loadManageable(uid, request.data?.groupId, null, { requireActive: false });
  if (!addonActive(g)) throw new HttpsError('failed-precondition', 'لا توجد إضافة نشطة');
  const now = Date.now();
  await ref.update({ 'storageAddon.removedAtMs': now, 'storageAddon.autoRenew': false });
  await plans.logEvent('addon_remove', id, g, { actorUid: uid, details: 'إلغاء تجديد الإضافة (نشطة لحد نهاية المدة المدفوعة)' });
  return { ok: true, activeUntilMs: Number(g.storageAddon?.activeUntilMs || 0) };
});

// ---------------------------------------------------------------- SHR-22د: مسح الحجوزات المنتهية
async function sweepUploads() {
  const now = Date.now();
  let groups = 0, removed = 0, deletedFiles = 0;
  const gs = await db.collection('groups').limit(300).get();
  const dirty = [];
  for (const gd of gs.docs) {
    groups++;
    let touched = false;
    const rs = await gd.ref.collection(RESERVATIONS).limit(200).get();
    for (const d of rs.docs) {
      const r = d.data() || {};
      if (r.done === true || Number(r.expiresAtMs || 0) > now) continue;
      const key = String(r.key || '');
      if (key && key.startsWith(`groups/${gd.id}/`)) {
        try { const head = await headObject(key); if (head.exists) { await deleteObject(key); deletedFiles++; } } catch (e) { console.error('sweep delete', key, e?.message); }
      }
      try { await d.ref.delete(); removed++; touched = true; } catch (_) {}
    }
    if (touched) dirty.push(gd.id);
  }
  for (const id of dirty.slice(0, 100)) { try { await syncGroupStorage(id); } catch (_) {} }
  return { groups, reservationsRemoved: removed, orphanFilesDeleted: deletedFiles };
}

exports.activateGroupStorageAddon = activateGroupStorageAddon;
exports.sweepGroupUploads = onSchedule({ schedule: 'every 30 minutes', timeZone: 'Africa/Cairo' }, async () => sweepUploads());

module.exports = Object.assign(exports, {
  _storage: { activateGroupStorageAddon, computeGroupUsage, syncGroupStorage, limitBytesFor, addonActive, addonView, applyStorageAddonPayment, sweepUploads, createUpload, registerContent, ADDON, MAX_FILE_BYTES },
});
