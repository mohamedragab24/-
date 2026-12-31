/**
 * تسعيرة المجموعات: اشتراك شهري مقدم بشرائح + خصم تعدد المجموعات + أسبوع تجربة مجاني لأول مجموعة لكل مستخدم.
 * - التسعيرة قابلة للتعديل من لوحة الأدمن (settings/groupPricing) وإلا تُستخدم القيم الافتراضية هنا.
 * - الاشتراك على groups/{id}.subscription، والحالة بتتحسب من الوقت (trial/active/grace/readonly/suspended) فالحدود شغالة بدون cron.
 * - المجموعات القديمة بدون subscription = legacy: بلا حدود وبلا تعليق لحد ما الأدمن يربطها بشريحة.
 * - التجديد: يدوي بالكامل من وسيلة الدفع (SHR-19/42). مفيش autoRenew ومفيش خصم تلقائي من أي مصدر (SHR-18/41).
 *   الـcron (sweep) بيبلّغ ويمشي بالوقت (سماح → قراءة فقط → احتفاظ → حذف) من غير أي تدخل أو خصم.
 * - لو مش تلقائي: إشعار يومي في آخر 3 أيام قبل الإغلاق بالمبلغ المطلوب.
 * - سجل كل الأحداث في groupBillingEvents (للأدمن).
 */
const { onCall, HttpsError } = require('./shim').https;
const { optionalId } = require('./validate-id');
const admin = require('firebase-admin');
const { getLegal } = require('./legal-settings');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;
const GB = 1024 * 1024 * 1024;
const DAY = 24 * 3600 * 1000;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const DEFAULT_PRICING = {
  tiers: [
    { id: 't199', price: 199, students: 20, gb: 10 },
    { id: 't499', price: 499, students: 50, gb: 25 },
    { id: 't949', price: 949, students: 100, gb: 50 },
    { id: 't1499', price: 1499, students: 200, gb: 100 },
    { id: 't2999', price: 2999, students: 500, gb: 300 },
    { id: 't3999', price: 3999, students: 1000, gb: 700 },
  ],
  discounts: [
    { minGroups: 2, maxGroups: 2, pct: 5 },
    { minGroups: 3, maxGroups: 5, pct: 15 },
    { minGroups: 6, maxGroups: 10, pct: 30 },
    { minGroups: 11, maxGroups: 9999, pct: 40 },
  ],
  trial: { days: 7, students: 50, gb: 25 },
  periodDays: 30, graceDays: 3, readonlyDays: 10, hiddenDays: 7, retentionDays: 30,
};

const reqUid = (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  return uid;
};
const isAdminUid = async (uid) => {
  const p = (await db.collection('users').doc(uid).get()).data() || {};
  return p.isAdmin === true || p.role === 'admin';
};
const requireAdmin = async (request) => {
  const uid = reqUid(request);
  if (!(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'للأدمن فقط');
  return uid;
};

let _cache = { at: 0, v: null };
async function getPricing(force = false) {
  if (!force && _cache.v && Date.now() - _cache.at < 30000) return _cache.v;
  const s = (await db.collection('settings').doc('groupPricing').get()).data() || {};
  // SHR-35: المدد والتجربة من settings/legal (مصدر واحد)، والشرائح والخصومات من settings/groupPricing
  const legal = await getLegal(db);
  const v = {
    ...DEFAULT_PRICING, ...s,
    tiers: Array.isArray(s.tiers) && s.tiers.length ? s.tiers : DEFAULT_PRICING.tiers,
    discounts: Array.isArray(s.discounts) ? s.discounts : DEFAULT_PRICING.discounts,
    trial: {
      days: Number(legal.groupFreeTrialDays ?? s.trial?.days ?? DEFAULT_PRICING.trial.days),
      students: Number(legal.groupFreeTrialStudents ?? s.trial?.students ?? DEFAULT_PRICING.trial.students),
      gb: Number(legal.groupFreeTrialGB ?? s.trial?.gb ?? DEFAULT_PRICING.trial.gb),
    },
    graceDays: Number(legal.groupGraceDays ?? s.graceDays ?? DEFAULT_PRICING.graceDays),
    readonlyDays: Number(legal.groupReadOnlyDays ?? s.readonlyDays ?? DEFAULT_PRICING.readonlyDays),
    retentionDays: Number(legal.groupSuspendRetentionDays ?? s.retentionDays ?? DEFAULT_PRICING.retentionDays),
  };
  _cache = { at: Date.now(), v };
  return v;
}
const discountPct = (pricing, n) => {
  const d = (pricing.discounts || []).find((x) => n >= Number(x.minGroups) && n <= Number(x.maxGroups));
  return d ? Number(d.pct) : 0;
};
const priceFor = (tier, pct) => round2(Number(tier.price) * (1 - pct / 100));

/** الحالة الفعلية من الوقت. legacy = مجموعة قديمة بدون اشتراك. */
function effectiveState(g, pricing, now = Date.now()) {
  if (String(g.status || '') === 'pending_payment') return 'readonly';   // SHR-19: مجموعة لسه ما دفعتش
  const sub = g.subscription;
  if (!sub) return 'legacy';
  if (sub.suspendedByAdmin) return 'suspended';
  const end = Number(sub.periodEnd || 0);
  if (now <= end) return sub.trial ? 'trial' : 'active';
  const late = (now - end) / DAY;
  if (late <= Number(pricing.graceDays)) return 'grace';
  if (late <= Number(pricing.graceDays) + Number(pricing.readonlyDays)) return 'readonly';
  // SHR-35: بعد readonly فيه hidden 7 أيام (المحتوى يختفي عن الكل ما عدا الإدارة) ثم suspend
  if (late <= Number(pricing.graceDays) + Number(pricing.readonlyDays) + Number(pricing.hiddenDays ?? 7)) return 'hidden';
  return 'suspended';
}

/** عدد مجموعات المالك المشتغلة (للخصم). */
async function ownerActiveGroupCount(uid, pricing) {
  const snap = await db.collection('groups').where('ownerUid', '==', uid).get();
  let n = 0;
  snap.forEach((d) => {
    const st = effectiveState(d.data(), pricing);
    if (st !== 'suspended' && d.data().status !== 'frozen') n++;
  });
  return n;
}

async function logEvent(type, groupId, g, extra = {}) {
  try {
    await db.collection('groupBillingEvents').add({
      type, groupId: groupId || '', groupName: String(g?.name || ''), ownerUid: String(g?.ownerUid || ''), ownerName: String(g?.ownerName || ''),
      planId: String(extra.planId || g?.subscription?.planId || ''), amount: round2(extra.amount || 0), details: String(extra.details || '').slice(0, 300),
      actorUid: String(extra.actorUid || ''), atMs: Date.now(), at: FV.serverTimestamp(),
    });
  } catch (e) { console.warn('groupBillingEvents', e?.message); }
}

const findTier = (pricing, planId) => {
  const t = (pricing.tiers || []).find((x) => x.id === planId);
  if (!t) throw new HttpsError('invalid-argument', 'الشريحة غير صحيحة');
  return t;
};
const subFromTier = (tier, pct, price, start, end) => ({
  planId: tier.id, students: Number(tier.students), gb: Number(tier.gb), basePrice: Number(tier.price), discountPct: pct, price,
  trial: false, periodStart: start, periodEnd: end, suspendedByAdmin: false,
});

// ---------------------------------------------------------------- حدود الاستخدام (تُستدعى من groups.js)
function assertCanAddStudents(g, pricing, extra = 1) {
  const st = effectiveState(g, pricing);
  if (st === 'legacy') return;
  if (st === 'readonly' || st === 'suspended') throw new HttpsError('failed-precondition', 'اشتراك المجموعة منتهي. جدّد الاشتراك لإضافة طلاب.');
  if (Number(g.memberCount || 0) + extra > Number(g.subscription.students || 0)) {
    throw new HttpsError('failed-precondition', `وصلت للحد الأقصى لعدد الطلاب في شريحتك (${g.subscription.students}). ارتقِ بالشريحة لإضافة المزيد.`);
  }
}
function assertCanAddBytes(g, pricing, bytes) {
  const st = effectiveState(g, pricing);
  if (st === 'legacy') return;
  if (st === 'readonly' || st === 'suspended') throw new HttpsError('failed-precondition', 'اشتراك المجموعة منتهي. جدّد الاشتراك لرفع محتوى جديد.');
  // SHR-23: الإضافة الشهرية (10 جيجا) بتتضاف لسقف الشريحة طول ما هي نشطة
  const addon = g.storageAddon && g.storageAddon.active === true && (Number(g.storageAddon.activeUntilMs || 0) === 0 || Number(g.storageAddon.activeUntilMs) > Date.now())
    ? Number(g.storageAddon.gb || 10) : 0;
  const limitGb = Number(g.subscription.gb || 0) + addon;
  if (Number(g.storageBytes || 0) + Math.max(0, Number(bytes || 0)) > limitGb * GB) {
    throw new HttpsError('failed-precondition', `المساحة المتاحة (${limitGb} جيجا) لا تكفي. ارتقِ بالشريحة أو احذف محتوى.`);
  }
}

/** نيّة دفع عبر طبقة الدفع الموحّدة — مفيش أي خصم من رصيد. */
async function createIntentFor(uid, service, groupId, extra = {}) {
  return require('../payments/adapter').createIntent({
    uid,
    service,
    refId: String(groupId || ''),
    meta: extra.meta && typeof extra.meta === 'object' ? extra.meta : {},
    method: String(extra.method || 'card'),
    source: String(extra.source || 'web'),
    idempotencyKey: String(extra.idempotencyKey || ''),
    customer: extra.customer || {},
  });
}

// ---------------------------------------------------------------- إنشاء مجموعة مع اشتراكها
/**
 * SHR-19: الاشتراك المدفوع بيتدفع من وسيلة الدفع مباشرة (مفيش خصم من رصيد — SHR-18/41).
 * - أول مجموعة للمستخدم = أسبوع تجربة مجاني زي ما هو.
 * - أي مجموعة بعدها بتتعمل بحالة pending_payment (بدون وصول) وترجع رابط دفع؛ الاشتراك بيتفعّل
 *   من activateGroupSubscription بعد تأكيد العملية.
 */
async function createGroupWithSubscription(uid, ref, data, planId, opts = {}) {
  const pricing = await getPricing(true);
  const userRef = db.collection('users').doc(uid);
  const now = Date.now();
  const count = await ownerActiveGroupCount(uid, pricing);
  const res = await db.runTransaction(async (t) => {
    const u = (await t.get(userRef)).data() || {};
    if (u.groupTrialUsed !== true) {
      const tr = pricing.trial;
      const sub = { planId: 'trial', students: Number(tr.students), gb: Number(tr.gb), basePrice: 0, discountPct: 0, price: 0, trial: true, periodStart: now, periodEnd: now + Number(tr.days) * DAY, suspendedByAdmin: false };
      t.set(ref, { ...data, subscription: sub });
      t.set(userRef, { groupTrialUsed: true }, { merge: true });
      return { kind: 'trial', sub, amount: 0 };
    }
    if (!planId) throw new HttpsError('failed-precondition', 'اختر شريحة اشتراك لإنشاء المجموعة (الأسبوع المجاني استُخدم من قبل)');
    const tier = findTier(pricing, planId);
    const pct = discountPct(pricing, count + 1);
    const price = priceFor(tier, pct);
    // المجموعة بتتعمل معلّقة لحد ما الدفع يتأكد — من غير اشتراك ومن غير وصول
    t.set(ref, {
      ...data,
      status: 'pending_payment',
      subscription: null,
      pendingPlan: { planId: tier.id, months: 1, discountPct: pct, price, createdAtMs: now },
    });
    return { kind: 'pending_payment', amount: price, tier, pct };
  });

  if (res.kind === 'trial') {
    await logEvent('trial_start', ref.id, data, { planId: res.sub.planId, amount: 0, actorUid: uid, details: `أسبوع مجاني (${res.sub.students} طالب / ${res.sub.gb} جيجا)` });
    return res;
  }

  let intent;
  try {
    intent = await createIntentFor(uid, 'group_plan', ref.id, {
      meta: { planId: res.tier.id, months: 1 },
      method: opts.method,
      source: opts.source,
      idempotencyKey: opts.idempotencyKey || `group_plan_${ref.id}_${res.tier.id}`,
    });
  } catch (e) {
    await ref.set({ status: 'payment_failed', paymentError: String(e?.message || e).slice(0, 200) }, { merge: true });
    throw new HttpsError('failed-precondition', e?.message || 'تعذر بدء عملية الدفع');
  }
  await logEvent('create_pending_payment', ref.id, data, { planId: res.tier.id, amount: intent.amount, actorUid: uid, details: `خصم ${res.pct}% — بانتظار تأكيد الدفع` });
  return { kind: 'pending_payment', sub: null, amount: intent.amount, paymentId: intent.paymentId, orderNumber: intent.orderNumber, checkoutUrl: intent.checkoutUrl, planId: res.tier.id };
}

// ---------------------------------------------------------------- callables للمالك
const loadOwned = async (uid, groupId) => {
  const id = String(groupId || '').trim();
  if (!id) throw new HttpsError('invalid-argument', 'معرف المجموعة غير صحيح');
  const ref = db.collection('groups').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'المجموعة غير موجودة');
  const g = snap.data();
  if (g.ownerUid !== uid) throw new HttpsError('permission-denied', 'هذه المجموعة ليست مجموعتك');
  return { ref, g, id };
};

const pricingView = (p) => ({ tiers: p.tiers, discounts: p.discounts, trial: p.trial, periodDays: p.periodDays, graceDays: p.graceDays, readonlyDays: p.readonlyDays, hiddenDays: p.hiddenDays ?? 7, retentionDays: p.retentionDays });

/** التسعيرة + حالة المستخدم (هل استخدم الأسبوع المجاني، عدد مجموعاته، خصم المجموعة الجديدة). */
exports.getGroupPricing = onCall(async (request) => {
  const uid = reqUid(request);
  const pricing = await getPricing();
  const u = (await db.collection('users').doc(uid).get()).data() || {};
  const n = await ownerActiveGroupCount(uid, pricing);
  return { ok: true, pricing: pricingView(pricing), trialUsed: u.groupTrialUsed === true, activeGroups: n, nextGroupDiscountPct: discountPct(pricing, n + 1), currentDiscountPct: discountPct(pricing, n) };
});

/** سعر تجديد/اشتراك مجموعة بشريحة معينة بعد الخصم. data: { groupId, planId } */
exports.quoteGroupSubscription = onCall(async (request) => {
  const uid = reqUid(request);
  const { g, id } = await loadOwned(uid, request.data?.groupId);
  const pricing = await getPricing();
  const tier = findTier(pricing, String(request.data?.planId || ''));
  const n = await ownerActiveGroupCount(uid, pricing);
  const count = effectiveState(g, pricing) === 'suspended' ? n + 1 : Math.max(n, 1);
  const pct = discountPct(pricing, count);
  return { ok: true, groupId: id, planId: tier.id, basePrice: tier.price, discountPct: pct, price: priceFor(tier, pct), students: tier.students, gb: tier.gb, state: effectiveState(g, pricing) };
});

/** اشتراك/تجديد شهر من وسيلة الدفع مباشرة (SHR-19). بيرجّع رابط الدفع والاشتراك بيتفعّل بعد التأكيد. data: { groupId, planId, method? } */
exports.subscribeGroup = onCall(async (request) => {
  const uid = reqUid(request);
  const { id, g } = await loadOwned(uid, request.data?.groupId);
  const pricing = await getPricing();
  const tier = findTier(pricing, String(request.data?.planId || ''));
  const old = g.subscription;
  const now = Date.now();
  const stillPaid = old && !old.trial && now <= Number(old.periodEnd || 0) && !old.suspendedByAdmin;
  if (stillPaid && old.planId !== tier.id) throw new HttpsError('failed-precondition', 'لتغيير الشريحة أثناء الاشتراك استخدم الترقية، أو انتظر نهاية الفترة.');
  let intent;
  try {
    intent = await createIntentFor(uid, 'group_plan', id, {
      meta: { planId: tier.id, months: 1 },
      method: request.data?.method,
      source: request.data?.source,
      idempotencyKey: `group_plan_${id}_${tier.id}`,
    });
  } catch (e) {
    throw new HttpsError('failed-precondition', e?.message || 'تعذر بدء عملية الدفع');
  }
  await logEvent(stillPaid ? 'renew_intent' : 'subscribe_intent', id, g, { planId: tier.id, amount: intent.amount, actorUid: uid });
  return { ok: true, pending: true, paymentId: intent.paymentId, orderNumber: intent.orderNumber, checkoutUrl: intent.checkoutUrl, amount: intent.amount, currency: intent.currency, planId: tier.id };
});

/** ترقية شريحة: عملية دفع مستقلة بفرق المدة المتبقية، والترقية بتتفعّل بعد تأكيد العملية. data: { groupId, planId, method? } */
exports.upgradeGroupPlan = onCall(async (request) => {
  const uid = reqUid(request);
  const { id, g } = await loadOwned(uid, request.data?.groupId);
  const pricing = await getPricing();
  const tier = findTier(pricing, String(request.data?.planId || ''));
  const old = g.subscription;
  const now = Date.now();
  if (!old || old.trial || now > Number(old.periodEnd || 0)) throw new HttpsError('failed-precondition', 'الترقية متاحة أثناء اشتراك مدفوع ساري. استخدم الاشتراك/التجديد.');
  if (Number(tier.price) <= Number(old.basePrice)) throw new HttpsError('failed-precondition', 'الشريحة الجديدة لازم تكون أعلى من الحالية');
  let intent;
  try {
    intent = await createIntentFor(uid, 'group_tier', id, {
      meta: { planId: tier.id },
      method: request.data?.method,
      source: request.data?.source,
      idempotencyKey: `group_tier_${id}_${tier.id}_${old.periodEnd}`,
    });
  } catch (e) {
    throw new HttpsError('failed-precondition', e?.message || 'تعذر بدء عملية الدفع');
  }
  await logEvent('upgrade_intent', id, g, { planId: tier.id, amount: intent.amount, actorUid: uid, details: `من ${old.planId}` });
  return { ok: true, pending: true, paymentId: intent.paymentId, orderNumber: intent.orderNumber, checkoutUrl: intent.checkoutUrl, amount: intent.amount, currency: intent.currency, planId: tier.id };
});

/** حالة اشتراك مجموعة للمالك (الحدود والاستخدام). data: { groupId } */
exports.getGroupSubscription = onCall(async (request) => {
  const uid = reqUid(request);
  const { ref, g, id } = await loadOwned(uid, request.data?.groupId);
  const pricing = await getPricing();
  const sub = g.subscription || null;
  // SHR-44: الاسترداد الكامل للاشتراك خلال 14 يوم وللمجموعة الفاضية بس — القرار النهائي على السيرفر
  let refundEligible = false;
  if (sub && sub.trial !== true && sub.paymentId && Number(sub.periodStart || 0) > 0
      && (Date.now() - Number(sub.periodStart)) / DAY <= 14
      && Number(g.memberCount || 0) === 0 && Number(g.contentCount || 0) === 0) {
    refundEligible = true;
    for (const k of ['videos', 'files', 'quizzes', 'recordings']) {
      const snap = await ref.collection(k).limit(1).get();
      if (!snap.empty) { refundEligible = false; break; }
    }
    const m = await ref.collection('members').limit(1).get();
    if (!m.empty) refundEligible = false;
  }
  return {
    ok: true, groupId: id, state: effectiveState(g, pricing), subscription: sub, refundEligible,
    usage: { students: Number(g.memberCount || 0), storageBytes: Number(g.storageBytes || 0) },
    limits: sub ? { students: sub.students, gb: sub.gb } : null,
    graceDays: pricing.graceDays, readonlyDays: pricing.readonlyDays, retentionDays: pricing.retentionDays,
  };
});

// ---------------------------------------------------------------- لوحة الأدمن
const cleanTiers = (arr) => {
  const list = (Array.isArray(arr) ? arr : []).map((t, i) => ({ id: String(t.id || `t${Math.round(Number(t.price))}` || `t${i}`).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20), price: Number(t.price), students: Math.floor(Number(t.students)), gb: Number(t.gb) }));
  if (!list.length || list.some((t) => !(t.price > 0) || !(t.students > 0) || !(t.gb > 0) || !t.id)) throw new HttpsError('invalid-argument', 'بيانات الشرائح غير صحيحة');
  if (new Set(list.map((t) => t.id)).size !== list.length) throw new HttpsError('invalid-argument', 'معرّفات الشرائح لازم تكون مختلفة');
  return list.sort((a, b) => a.price - b.price);
};
const cleanDiscounts = (arr) => (Array.isArray(arr) ? arr : []).map((d) => ({ minGroups: Math.floor(Number(d.minGroups)), maxGroups: Math.floor(Number(d.maxGroups)), pct: Number(d.pct) })).filter((d) => d.minGroups >= 1 && d.maxGroups >= d.minGroups && d.pct >= 0 && d.pct <= 90);

exports.adminGetGroupPricing = onCall(async (request) => {
  await requireAdmin(request);
  return { ok: true, pricing: pricingView(await getPricing(true)), defaults: pricingView(DEFAULT_PRICING) };
});

/** تعديل التسعيرة: بتسري على الاشتراكات الجديدة والتجديدات القادمة فقط (الاشتراكات الجارية بتحتفظ بحدودها وسعرها لحد التجديد). */
exports.adminSetGroupPricing = onCall(async (request) => {
  const uid = await requireAdmin(request);
  const d = request.data || {};
  const cur = await getPricing(true);
  const next = {
    tiers: d.tiers ? cleanTiers(d.tiers) : cur.tiers,
    discounts: d.discounts ? cleanDiscounts(d.discounts) : cur.discounts,
    trial: d.trial ? { days: Math.max(1, Math.floor(Number(d.trial.days))), students: Math.max(1, Math.floor(Number(d.trial.students))), gb: Math.max(1, Number(d.trial.gb)) } : cur.trial,
    periodDays: cur.periodDays, graceDays: d.graceDays != null ? Math.max(0, Math.floor(Number(d.graceDays))) : cur.graceDays,
    readonlyDays: d.readonlyDays != null ? Math.max(0, Math.floor(Number(d.readonlyDays))) : cur.readonlyDays,
    retentionDays: d.retentionDays != null ? Math.max(1, Math.floor(Number(d.retentionDays))) : cur.retentionDays,
    updatedAt: FV.serverTimestamp(), updatedBy: uid,
  };
  await db.collection('settings').doc('groupPricing').set(next);
  _cache = { at: 0, v: null };
  await logEvent('pricing_update', '', { name: 'التسعيرة' }, { actorUid: uid, details: `${next.tiers.length} شرائح، ${next.discounts.length} خصومات` });
  return { ok: true, pricing: pricingView(await getPricing(true)) };
});

/** كل المجموعات باشتراكاتها. data: { q?, state? } */
exports.adminListGroupSubscriptions = onCall(async (request) => {
  await requireAdmin(request);
  const pricing = await getPricing();
  const q = String(request.data?.q || '').trim().toLowerCase();
  const state = String(request.data?.state || '').trim();
  const snap = await db.collection('groups').limit(1000).get();
  let items = snap.docs.map((d) => {
    const g = d.data(); const sub = g.subscription || null;
    return {
      id: d.id, name: g.name || '', ownerUid: g.ownerUid || '', ownerName: g.ownerName || '', status: g.status || '', state: effectiveState(g, pricing),
      planId: sub?.planId || '', price: sub?.price || 0, basePrice: sub?.basePrice || 0, discountPct: sub?.discountPct || 0,
      periodStart: sub?.periodStart || 0, periodEnd: sub?.periodEnd || 0, renewals: sub?.renewals || 0,
      studentsLimit: sub?.students || 0, gbLimit: sub?.gb || 0, students: Number(g.memberCount || 0), storageGB: Math.round((Number(g.storageBytes || 0) / GB) * 100) / 100,
      createdAtMs: g.createdAt?.toMillis ? g.createdAt.toMillis() : 0,
    };
  });
  if (state) items = items.filter((i) => i.state === state);
  if (q) items = items.filter((i) => [i.name, i.ownerName, i.ownerUid, i.id].some((v) => String(v || '').toLowerCase().includes(q)));
  items.sort((a, b) => b.createdAtMs - a.createdAtMs);
  const sum = { total: items.length, byState: {} };
  items.forEach((i) => { sum.byState[i.state] = (sum.byState[i.state] || 0) + 1; });
  return { ok: true, items: items.slice(0, 300), summary: sum };
});

/** سجل الأحداث. data: { groupId?, type?, limit? } */
exports.adminListGroupEvents = onCall(async (request) => {
  await requireAdmin(request);
  const groupId = optionalId(request.data?.groupId, 'groupId');
  const type = String(request.data?.type || '').trim();
  const limit = Math.min(Math.max(Math.floor(Number(request.data?.limit || 200)), 1), 500);
  let q = db.collection('groupBillingEvents');
  if (groupId) q = q.where('groupId', '==', groupId);
  const snap = await q.orderBy('atMs', 'desc').limit(limit).get();
  let items = snap.docs.map((d) => ({ id: d.id, ...d.data(), at: undefined }));
  if (type) items = items.filter((i) => i.type === type);
  return { ok: true, items };
});

/** إجراء إداري على اشتراك: extend (أيام)، setPlan، suspend، resume. data: { groupId, action, days?, planId?, note? } */
exports.adminGroupAction = onCall(async (request) => {
  const uid = await requireAdmin(request);
  const id = optionalId(request.data?.groupId, 'groupId');
  const action = String(request.data?.action || '');
  const ref = db.collection('groups').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'المجموعة غير موجودة');
  const g = snap.data();
  const pricing = await getPricing(true);
  const now = Date.now();
  const note = String(request.data?.note || '').slice(0, 200);
  if (action === 'extend') {
    const days = Math.min(Math.max(Math.floor(Number(request.data?.days)), 1), 365);
    const base = g.subscription ? Math.max(Number(g.subscription.periodEnd || 0), now) : now;
    const sub = g.subscription || { planId: 'admin', students: pricing.trial.students, gb: pricing.trial.gb, basePrice: 0, price: 0, discountPct: 0, trial: false };
    await ref.update({ subscription: { ...sub, periodStart: sub.periodStart || now, periodEnd: base + days * DAY, suspendedByAdmin: false }, status: 'active', freezeAt: FV.delete(), frozenAt: FV.delete(), purgeAt: FV.delete() });
    await logEvent('admin_extend', id, g, { actorUid: uid, details: `+${days} يوم. ${note}` });
  } else if (action === 'setPlan') {
    const tier = findTier(pricing, String(request.data?.planId || ''));
    const sub = g.subscription || { periodStart: now, periodEnd: now + Number(pricing.periodDays) * DAY, price: 0, discountPct: 0, trial: false };
    await ref.update({ subscription: { ...sub, planId: tier.id, students: Number(tier.students), gb: Number(tier.gb), basePrice: Number(tier.price), trial: false, suspendedByAdmin: false } });
    await logEvent('admin_set_plan', id, g, { planId: tier.id, actorUid: uid, details: note });
  } else if (action === 'suspend') {
    const sub = g.subscription || { planId: 'admin', students: 0, gb: 0, basePrice: 0, price: 0, discountPct: 0, trial: false, periodStart: now, periodEnd: now };
    await ref.update({ subscription: { ...sub, suspendedByAdmin: true }, status: 'frozen', frozenAt: FV.serverTimestamp() });
    await logEvent('suspend', id, g, { actorUid: uid, details: `إيقاف من الأدمن. ${note}` });
  } else if (action === 'resume') {
    if (g.subscription) await ref.update({ 'subscription.suspendedByAdmin': false, status: 'active', freezeAt: FV.delete(), frozenAt: FV.delete(), purgeAt: FV.delete() });
    else await ref.update({ status: 'active', freezeAt: FV.delete(), frozenAt: FV.delete(), purgeAt: FV.delete() });
    await logEvent('resume', id, g, { actorUid: uid, details: note });
  } else throw new HttpsError('invalid-argument', 'إجراء غير معروف');
  return { ok: true };
});

// ---------------------------------------------------------------- مهمة دورية (cron): تنبيهات + إيقاف + حذف. التنفيذ الفعلي متوقف إلا بتفعيل GROUP_BILLING_ENABLED.
async function sweep({ dry = false, notify, purgeGroup } = {}) {
  const pricing = await getPricing(true);
  const now = Date.now();
  const snap = await db.collection('groups').get();
  const plan = { remind: [], expire: [], suspend: [], purge: [] };
  for (const d of snap.docs) {
    const g = d.data();
    if (!g.subscription) continue;
    const st = effectiveState(g, pricing);
    const end = Number(g.subscription.periodEnd || 0);
    const daysLeft = (end - now) / DAY;
    const dayN = Math.ceil(daysLeft);
    if (st !== 'suspended' && daysLeft > 0 && daysLeft <= 3 && g.subscription.remindedDay !== `${end}_${dayN}` && !g.subscription.suspendedByAdmin) plan.remind.push({ id: d.id, g, dayN });
    if ((st === 'grace' || st === 'readonly') && g.subscription.stateNotified !== st) plan.expire.push({ id: d.id, g, st });
    if (st === 'suspended' && g.status !== 'frozen') plan.suspend.push({ id: d.id, g });
    if (g.status === 'frozen' && g.purgeAt?.toMillis?.() && g.purgeAt.toMillis() <= now && !g.subscription.suspendedByAdmin) plan.purge.push({ id: d.id, g });
  }
  if (dry) return { dry: true, remind: plan.remind.length, expire: plan.expire.length, suspend: plan.suspend.length, purge: plan.purge.length };

  // SHR-42: التجديد يدوي بالكامل — الـcron مابيخصمش من أي مصدر (مفيش محفظة ولا رصيد)، بيبلّغ بس ويمشي بالوقت.
  const owners = {};
  const ownerCount = async (uid) => {
    if (!owners[uid]) owners[uid] = await ownerActiveGroupCount(uid, pricing);
    return owners[uid];
  };
  const tierOf = (g) => (pricing.tiers || []).find((x) => x.id === (g.subscription.renewPlanId || (g.subscription.trial ? '' : g.subscription.planId))) || null;

  for (const { id, g, dayN } of plan.remind) {
    const tier = tierOf(g) || [...(pricing.tiers || [])].sort((a, b) => a.price - b.price)[0];
    const exact = !!tierOf(g);
    const price = tier ? priceFor(tier, discountPct(pricing, Math.max(await ownerCount(g.ownerUid), 1))) : 0;
    const left = dayN === 1 ? 'أقل من يوم' : `${dayN} أيام`;
    const body = `ينتهي اشتراك «${g.name}» خلال ${left}. المبلغ المطلوب للتجديد ${exact ? '' : 'ابتداءً من '}${price} جنيه. التجديد يدوي: جدّد من صفحة المجموعة قبل الانتهاء.`;
    await notify(g.ownerUid, 'اشتراك مجموعتك ينتهي قريبًا', body, { type: 'group_sub_expiring', groupId: id }, `gsubrem_${id}_${g.subscription.periodEnd}_${dayN}`);
    await db.collection('groups').doc(id).update({ 'subscription.remindedDay': `${g.subscription.periodEnd}_${dayN}` });
  }
  for (const { id, g, st } of plan.expire) {
    await notify(g.ownerUid, st === 'grace' ? 'انتهى اشتراك مجموعتك' : 'مجموعتك بوضع القراءة فقط', st === 'grace' ? `انتهى اشتراك «${g.name}». عندك فترة سماح ${pricing.graceDays} أيام بوصول كامل ثم تتحول للقراءة فقط.` : `«${g.name}» بوضع القراءة فقط الآن (لا إضافة طلاب أو محتوى). جدّد لإعادة التفعيل.`, { type: 'group_sub_expired', groupId: id }, `gsubexp_${id}_${st}_${g.subscription.periodEnd}`);
    await db.collection('groups').doc(id).update({ 'subscription.stateNotified': st });
    await logEvent(st === 'grace' ? 'expired' : 'readonly', id, g, { details: 'تلقائي' });
  }
  for (const { id, g } of plan.suspend) {
    await db.collection('groups').doc(id).update({ status: 'frozen', frozenAt: FV.serverTimestamp(), purgeAt: admin.firestore.Timestamp.fromMillis(now + Number(pricing.retentionDays) * DAY) });
    await notify(g.ownerUid, 'تم إيقاف مجموعتك', `تم إيقاف «${g.name}» لانتهاء الاشتراك. المحتوى محفوظ ${pricing.retentionDays} يومًا، جدّد خلالها لاسترجاعها وإلا ستُحذف نهائيًا.`, { type: 'group_suspended', groupId: id }, `gsubsusp_${id}`);
    await logEvent('suspend', id, g, { details: 'انتهاء الاشتراك وفترات السماح' });
  }
  for (const { id, g } of plan.purge) {
    try { await purgeGroup(id); await logEvent('purge', id, g, { details: 'حذف نهائي بعد مدة الاحتفاظ' }); } catch (e) { console.error('purge', id, e); }
  }
  return { remind: plan.remind.length, expire: plan.expire.length, suspend: plan.suspend.length, purge: plan.purge.length };
}

module.exports = Object.assign(exports, { _plans: { getPricing, effectiveState, assertCanAddStudents, assertCanAddBytes, createGroupWithSubscription, logEvent, sweep, DEFAULT_PRICING } });
