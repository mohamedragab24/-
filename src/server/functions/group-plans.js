/**
 * تسعيرة المجموعات: اشتراك شهري مقدم بشرائح + خصم تعدد المجموعات + أسبوع تجربة مجاني لأول مجموعة لكل مستخدم.
 * - التسعيرة قابلة للتعديل من لوحة الأدمن (settings/groupPricing) وإلا تُستخدم القيم الافتراضية هنا.
 * - الاشتراك على groups/{id}.subscription، والحالة بتتحسب من الوقت (trial/active/grace/readonly/suspended) فالحدود شغالة بدون cron.
 * - المجموعات القديمة بدون subscription = legacy: بلا حدود وبلا تعليق لحد ما الأدمن يربطها بشريحة.
 * - التجديد: يدوي من رصيد المحفظة، أو تلقائي لو المالك اختار autoRenew (عند الإنشاء أو بعده). التجديد التلقائي يتنفذ من الـcron (sweep) وبيتوقف بتفعيل GROUP_BILLING_ENABLED.
 * - لو مش تلقائي: إشعار يومي في آخر 3 أيام قبل الإغلاق بالمبلغ المطلوب.
 * - سجل كل الأحداث في groupBillingEvents (للأدمن).
 */
const { onCall, HttpsError } = require('./shim').https;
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
  periodDays: 30, graceDays: 3, readonlyDays: 10, retentionDays: 30,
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
  const sub = g.subscription;
  if (!sub) return 'legacy';
  if (sub.suspendedByAdmin) return 'suspended';
  const end = Number(sub.periodEnd || 0);
  if (now <= end) return sub.trial ? 'trial' : 'active';
  const late = (now - end) / DAY;
  if (late <= Number(pricing.graceDays)) return 'grace';
  if (late <= Number(pricing.graceDays) + Number(pricing.readonlyDays)) return 'readonly';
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
  trial: false, periodStart: start, periodEnd: end, cancelRequested: false, suspendedByAdmin: false,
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

// ---------------------------------------------------------------- إنشاء مجموعة مع اشتراكها
/** يُنشئ مستند المجموعة مع الاشتراك: أول مجموعة للمستخدم = أسبوع تجربة مجاني، وأي مجموعة بعدها تُدفع مقدمًا من الرصيد. */
async function createGroupWithSubscription(uid, ref, data, planId, opts = {}) {
  const pricing = await getPricing(true);
  const userRef = db.collection('users').doc(uid);
  const walletRef = db.collection('wallets').doc(uid);
  const now = Date.now();
  let used = null;
  const count = await ownerActiveGroupCount(uid, pricing);
  const wantAuto = opts.autoRenew === true;
  const renewTier = wantAuto ? findTier(pricing, String(opts.renewPlanId || planId || '')) : null;
  const res = await db.runTransaction(async (t) => {
    const u = (await t.get(userRef)).data() || {};
    if (u.groupTrialUsed !== true) {
      const tr = pricing.trial;
      const sub = { planId: 'trial', students: Number(tr.students), gb: Number(tr.gb), basePrice: 0, discountPct: 0, price: 0, trial: true, periodStart: now, periodEnd: now + Number(tr.days) * DAY, cancelRequested: false, suspendedByAdmin: false, autoRenew: wantAuto, renewPlanId: wantAuto ? renewTier.id : '' };
      t.set(ref, { ...data, subscription: sub });
      t.set(userRef, { groupTrialUsed: true }, { merge: true });
      return { kind: 'trial', sub, amount: 0 };
    }
    if (!planId) throw new HttpsError('failed-precondition', 'اختر شريحة اشتراك لإنشاء المجموعة (الأسبوع المجاني استُخدم من قبل)');
    const tier = findTier(pricing, planId);
    const pct = discountPct(pricing, count + 1);
    const price = priceFor(tier, pct);
    const w = await t.get(walletRef);
    const cur = Number(w.data()?.balance || 0);
    if (cur < price) throw new HttpsError('failed-precondition', `رصيد المحفظة غير كافٍ. سعر الشهر الأول ${price} جنيه ورصيدك ${round2(cur)} جنيه.`);
    const next = round2(cur - price);
    const sub = subFromTier(tier, pct, price, now, now + Number(pricing.periodDays) * DAY);
    sub.autoRenew = wantAuto; sub.renewPlanId = wantAuto ? tier.id : '';
    t.set(walletRef, { balance: next, updatedAt: FV.serverTimestamp() }, { merge: true });
    t.set(userRef.collection('transactions').doc(`gsub_${ref.id}_${now}`), { type: 'group_subscription', amount: price, status: 'completed', description: `اشتراك مجموعة «${data.name}» (${tier.students} طالب / ${tier.gb} جيجا)`, timestamp: FV.serverTimestamp(), balanceAfter: next, groupId: ref.id });
    t.set(ref, { ...data, subscription: sub });
    return { kind: 'paid', sub, amount: price };
  });
  await logEvent(res.kind === 'trial' ? 'trial_start' : 'create_paid', ref.id, data, { planId: res.sub.planId, amount: res.amount, actorUid: uid, details: res.kind === 'trial' ? `أسبوع مجاني (${res.sub.students} طالب / ${res.sub.gb} جيجا)` : `خصم ${res.sub.discountPct}%` });
  return res;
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

const pricingView = (p) => ({ tiers: p.tiers, discounts: p.discounts, trial: p.trial, periodDays: p.periodDays, graceDays: p.graceDays, readonlyDays: p.readonlyDays, retentionDays: p.retentionDays });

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

/** اشتراك/تجديد شهر من الرصيد (يدويًا فقط). لو لسه فاضل وقت في نفس الشريحة بيتمد من نهاية الفترة. data: { groupId, planId } */
exports.subscribeGroup = onCall(async (request) => {
  const uid = reqUid(request);
  const { ref, id } = await loadOwned(uid, request.data?.groupId);
  const pricing = await getPricing(true);
  const tier = findTier(pricing, String(request.data?.planId || ''));
  const n = await ownerActiveGroupCount(uid, pricing);
  const walletRef = db.collection('wallets').doc(uid);
  const out = await db.runTransaction(async (t) => {
    const gs = await t.get(ref);
    const g = gs.data();
    const now = Date.now();
    const st = effectiveState(g, pricing);
    const old = g.subscription;
    const stillPaid = old && !old.trial && now <= Number(old.periodEnd || 0) && !old.suspendedByAdmin;
    if (stillPaid && old.planId !== tier.id) throw new HttpsError('failed-precondition', 'لتغيير الشريحة أثناء الاشتراك استخدم الترقية، أو انتظر نهاية الفترة.');
    const count = st === 'suspended' || st === 'legacy' ? n + (st === 'legacy' ? 0 : 1) : n;
    const pct = discountPct(pricing, Math.max(count, 1));
    const price = priceFor(tier, pct);
    const w = await t.get(walletRef);
    const cur = Number(w.data()?.balance || 0);
    if (cur < price) throw new HttpsError('failed-precondition', `رصيد المحفظة غير كافٍ. السعر ${price} جنيه ورصيدك ${round2(cur)} جنيه. اشحن رصيدك أولًا.`);
    const next = round2(cur - price);
    const start = stillPaid ? Number(old.periodEnd) : now;
    const sub = subFromTier(tier, pct, price, start, start + Number(pricing.periodDays) * DAY);
    sub.renewals = Number(old?.renewals || 0) + (old && !old.trial ? 1 : 0);
    if (old?.autoRenew) { sub.autoRenew = true; sub.renewPlanId = tier.id; }
    t.set(walletRef, { balance: next, updatedAt: FV.serverTimestamp() }, { merge: true });
    t.set(db.collection('users').doc(uid).collection('transactions').doc(`gsub_${id}_${now}`), { type: 'group_subscription', amount: price, status: 'completed', description: `${old && !old.trial ? 'تجديد' : 'اشتراك'} مجموعة «${g.name}» (${tier.students} طالب / ${tier.gb} جيجا)`, timestamp: FV.serverTimestamp(), balanceAfter: next, groupId: id });
    const upd = { subscription: sub };
    if (g.status === 'frozen' || g.freezeAt) { upd.status = 'active'; upd.freezeAt = FV.delete(); upd.frozenAt = FV.delete(); upd.purgeAt = FV.delete(); }
    t.update(ref, upd);
    return { price, sub, renewed: !!(old && !old.trial), g };
  });
  await logEvent(out.renewed ? 'renew' : 'subscribe', id, out.g, { planId: tier.id, amount: out.price, actorUid: uid, details: `خصم ${out.sub.discountPct}%` });
  return { ok: true, price: out.price, periodEnd: out.sub.periodEnd, planId: tier.id };
});

/** ترقية شريحة فورًا: بيدفع الفرق بنسبة المدة المتبقية. data: { groupId, planId } */
exports.upgradeGroupPlan = onCall(async (request) => {
  const uid = reqUid(request);
  const { ref, id } = await loadOwned(uid, request.data?.groupId);
  const pricing = await getPricing(true);
  const tier = findTier(pricing, String(request.data?.planId || ''));
  const walletRef = db.collection('wallets').doc(uid);
  const out = await db.runTransaction(async (t) => {
    const g = (await t.get(ref)).data();
    const old = g.subscription;
    const now = Date.now();
    if (!old || old.trial || now > Number(old.periodEnd || 0)) throw new HttpsError('failed-precondition', 'الترقية متاحة أثناء اشتراك مدفوع ساري. استخدم الاشتراك/التجديد.');
    if (Number(tier.price) <= Number(old.basePrice)) throw new HttpsError('failed-precondition', 'الشريحة الجديدة لازم تكون أعلى من الحالية');
    const pct = Number(old.discountPct || 0);
    const newPrice = priceFor(tier, pct);
    const remaining = Math.max(0, Number(old.periodEnd) - now) / (Number(pricing.periodDays) * DAY);
    const diff = Math.ceil(Math.max(0, newPrice - Number(old.price)) * remaining * 100) / 100;
    const w = await t.get(walletRef);
    const cur = Number(w.data()?.balance || 0);
    if (cur < diff) throw new HttpsError('failed-precondition', `رصيد المحفظة غير كافٍ. فرق الترقية ${diff} جنيه ورصيدك ${round2(cur)} جنيه.`);
    const next = round2(cur - diff);
    t.set(walletRef, { balance: next, updatedAt: FV.serverTimestamp() }, { merge: true });
    t.set(db.collection('users').doc(uid).collection('transactions').doc(`gsub_${id}_${now}`), { type: 'group_subscription', amount: diff, status: 'completed', description: `ترقية مجموعة «${g.name}» إلى ${tier.students} طالب / ${tier.gb} جيجا`, timestamp: FV.serverTimestamp(), balanceAfter: next, groupId: id });
    t.update(ref, { subscription: { ...old, planId: tier.id, students: Number(tier.students), gb: Number(tier.gb), basePrice: Number(tier.price), price: newPrice } });
    return { diff, g };
  });
  await logEvent('upgrade', id, out.g, { planId: tier.id, amount: out.diff, actorUid: uid, details: `من ${out.g.subscription.planId}` });
  return { ok: true, charged: out.diff, planId: tier.id };
});

/** إلغاء التجديد (بدون استرداد: تفضل المجموعة شغالة لحد نهاية الفترة المدفوعة). data: { groupId, cancel: true|false } */
exports.cancelGroupSubscription = onCall(async (request) => {
  const uid = reqUid(request);
  const { ref, id, g } = await loadOwned(uid, request.data?.groupId);
  if (!g.subscription) throw new HttpsError('failed-precondition', 'لا يوجد اشتراك على هذه المجموعة');
  const cancel = request.data?.cancel !== false;
  await ref.update({ 'subscription.cancelRequested': cancel });
  await logEvent(cancel ? 'cancel' : 'cancel_undo', id, g, { actorUid: uid, details: cancel ? 'إلغاء التجديد، المجموعة تفضل شغالة لحد نهاية الفترة المدفوعة' : 'تراجع عن الإلغاء' });
  return { ok: true, cancelRequested: cancel, periodEnd: Number(g.subscription.periodEnd || 0) };
});

/** تفعيل/إيقاف التجديد التلقائي من المحفظة. data: { groupId, autoRenew: bool, planId? } (planId مطلوب لو المجموعة في الأسبوع المجاني أو قديمة) */
exports.setGroupAutoRenew = onCall(async (request) => {
  const uid = reqUid(request);
  const { ref, id, g } = await loadOwned(uid, request.data?.groupId);
  if (!g.subscription) throw new HttpsError('failed-precondition', 'اشترك في شريحة أولًا');
  const on = request.data?.autoRenew === true;
  const upd = { 'subscription.autoRenew': on };
  if (on) {
    const pricing = await getPricing();
    const pid = String(request.data?.planId || (g.subscription.trial ? '' : g.subscription.planId) || '');
    const tier = findTier(pricing, pid);
    upd['subscription.renewPlanId'] = tier.id;
    upd['subscription.cancelRequested'] = false;
  }
  await ref.update(upd);
  await logEvent(on ? 'autorenew_on' : 'autorenew_off', id, g, { actorUid: uid, details: on ? `تجديد تلقائي من المحفظة (${upd['subscription.renewPlanId']})` : 'إيقاف التجديد التلقائي' });
  return { ok: true, autoRenew: on, planId: on ? upd['subscription.renewPlanId'] : null };
});

/** حالة اشتراك مجموعة للمالك (الحدود والاستخدام). data: { groupId } */
exports.getGroupSubscription = onCall(async (request) => {
  const uid = reqUid(request);
  const { g, id } = await loadOwned(uid, request.data?.groupId);
  const pricing = await getPricing();
  const sub = g.subscription || null;
  return {
    ok: true, groupId: id, state: effectiveState(g, pricing), subscription: sub,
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
      periodStart: sub?.periodStart || 0, periodEnd: sub?.periodEnd || 0, cancelRequested: !!sub?.cancelRequested, renewals: sub?.renewals || 0,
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
  const groupId = String(request.data?.groupId || '').trim();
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
  const id = String(request.data?.groupId || '').trim();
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
    const sub = g.subscription || { planId: 'admin', students: pricing.trial.students, gb: pricing.trial.gb, basePrice: 0, price: 0, discountPct: 0, trial: false, cancelRequested: false };
    await ref.update({ subscription: { ...sub, periodStart: sub.periodStart || now, periodEnd: base + days * DAY, suspendedByAdmin: false }, status: 'active', freezeAt: FV.delete(), frozenAt: FV.delete(), purgeAt: FV.delete() });
    await logEvent('admin_extend', id, g, { actorUid: uid, details: `+${days} يوم. ${note}` });
  } else if (action === 'setPlan') {
    const tier = findTier(pricing, String(request.data?.planId || ''));
    const sub = g.subscription || { periodStart: now, periodEnd: now + Number(pricing.periodDays) * DAY, price: 0, discountPct: 0, trial: false, cancelRequested: false };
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
  const plan = { remind: [], auto: [], expire: [], suspend: [], purge: [] };
  for (const d of snap.docs) {
    const g = d.data();
    if (!g.subscription) continue;
    const st = effectiveState(g, pricing);
    const end = Number(g.subscription.periodEnd || 0);
    const daysLeft = (end - now) / DAY;
    const dayN = Math.ceil(daysLeft);
    if (st !== 'suspended' && daysLeft > 0 && daysLeft <= 3 && g.subscription.remindedDay !== `${end}_${dayN}` && !g.subscription.cancelRequested && !g.subscription.suspendedByAdmin) plan.remind.push({ id: d.id, g, dayN });
    if (g.subscription.autoRenew === true && !g.subscription.cancelRequested && !g.subscription.suspendedByAdmin && now >= end && (st === 'grace' || st === 'readonly' || st === 'active' || st === 'trial')) plan.auto.push({ id: d.id, g, st });
    if ((st === 'grace' || st === 'readonly') && g.subscription.stateNotified !== st) plan.expire.push({ id: d.id, g, st });
    if (st === 'suspended' && g.status !== 'frozen') plan.suspend.push({ id: d.id, g });
    if (g.status === 'frozen' && g.purgeAt?.toMillis?.() && g.purgeAt.toMillis() <= now && !g.subscription.suspendedByAdmin) plan.purge.push({ id: d.id, g });
  }
  if (dry) return { dry: true, remind: plan.remind.length, auto: plan.auto.length, expire: plan.expire.length, suspend: plan.suspend.length, purge: plan.purge.length };
  const owners = {};
  const ownerInfo = async (uid) => {
    if (!owners[uid]) { const n = await ownerActiveGroupCount(uid, pricing); const w = (await db.collection('wallets').doc(uid).get()).data() || {}; owners[uid] = { n, bal: Number(w.balance || 0) }; }
    return owners[uid];
  };
  const tierOf = (g) => (pricing.tiers || []).find((x) => x.id === (g.subscription.renewPlanId || (g.subscription.trial ? '' : g.subscription.planId))) || null;
  const failedAuto = new Set();
  // التجديد التلقائي من المحفظة (لو الرصيد كافي)، وإلا بيكمل مسار الإشعارات
  for (const { id, g } of plan.auto) {
    const tier = tierOf(g);
    if (!tier) { failedAuto.add(id); continue; }
    try {
      const ref = db.collection('groups').doc(id);
      const walletRef = db.collection('wallets').doc(g.ownerUid);
      const info = await ownerInfo(g.ownerUid);
      const r = await db.runTransaction(async (t) => {
        const cur0 = (await t.get(ref)).data();
        const old = cur0.subscription;
        if (!old || old.autoRenew !== true || old.cancelRequested || old.suspendedByAdmin || Number(old.periodEnd) !== Number(g.subscription.periodEnd) || Date.now() < Number(old.periodEnd)) return { skipped: true };
        const pct = discountPct(pricing, Math.max(info.n, 1));
        const price = priceFor(tier, pct);
        const w = await t.get(walletRef);
        const cur = Number(w.data()?.balance || 0);
        if (cur < price) return { short: true, price, cur };
        const nowT = Date.now();
        const next = round2(cur - price);
        const sub = subFromTier(tier, pct, price, nowT, nowT + Number(pricing.periodDays) * DAY);
        sub.renewals = Number(old.renewals || 0) + (old.trial ? 0 : 1);
        sub.autoRenew = true; sub.renewPlanId = tier.id;
        t.set(walletRef, { balance: next, updatedAt: FV.serverTimestamp() }, { merge: true });
        t.set(db.collection('users').doc(g.ownerUid).collection('transactions').doc(`gsub_${id}_${nowT}`), { type: 'group_subscription', amount: price, status: 'completed', description: `تجديد تلقائي لمجموعة «${cur0.name}» (${tier.students} طالب / ${tier.gb} جيجا)`, timestamp: FV.serverTimestamp(), balanceAfter: next, groupId: id });
        const upd = { subscription: sub };
        if (cur0.status === 'frozen' || cur0.freezeAt) { upd.status = 'active'; upd.freezeAt = FV.delete(); upd.frozenAt = FV.delete(); upd.purgeAt = FV.delete(); }
        t.update(ref, upd);
        return { ok: true, price, next };
      });
      if (r.ok) {
        owners[g.ownerUid].bal = r.next;
        await logEvent('renew', id, g, { planId: tier.id, amount: r.price, details: 'تجديد تلقائي من المحفظة' });
        await notify(g.ownerUid, 'تم تجديد اشتراك مجموعتك', `تم تجديد اشتراك «${g.name}» تلقائيًا بمبلغ ${r.price} جنيه من محفظتك.`, { type: 'group_sub_renewed', groupId: id }, `gsubauto_${id}_${g.subscription.periodEnd}`);
      } else if (r.short) {
        failedAuto.add(id);
        const day = new Date(now + 2 * 3600 * 1000).toISOString().slice(0, 10);
        await notify(g.ownerUid, 'تعذر التجديد التلقائي', `رصيد محفظتك لا يكفي لتجديد «${g.name}» تلقائيًا. المبلغ المطلوب ${r.price} جنيه ورصيدك ${round2(r.cur)} جنيه. اشحن رصيدك وسيتم التجديد تلقائيًا.`, { type: 'group_sub_autofail', groupId: id }, `gsubautofail_${id}_${g.subscription.periodEnd}_${day}`);
      }
    } catch (e) { failedAuto.add(id); console.error('auto-renew', id, e); }
  }
  // إشعار يومي في آخر 3 أيام بالمبلغ المطلوب (لو التجديد التلقائي مفعّل نبلّغ فقط لو الرصيد ناقص)
  for (const { id, g, dayN } of plan.remind) {
    const info = await ownerInfo(g.ownerUid);
    const tier = tierOf(g) || [...(pricing.tiers || [])].sort((a, b) => a.price - b.price)[0];
    const exact = !!tierOf(g);
    const price = tier ? priceFor(tier, discountPct(pricing, Math.max(info.n, 1))) : 0;
    const short = Math.max(0, round2(price - info.bal));
    if (g.subscription.autoRenew === true && short <= 0) {
      await db.collection('groups').doc(id).update({ 'subscription.remindedDay': `${g.subscription.periodEnd}_${dayN}` });
      continue;
    }
    const left = dayN === 1 ? 'أقل من يوم' : `${dayN} أيام`;
    const body = `ينتهي اشتراك «${g.name}» خلال ${left}. المبلغ المطلوب للتجديد ${exact ? '' : 'ابتداءً من '}${price} جنيه، رصيدك ${round2(info.bal)} جنيه${short > 0 ? ` (ناقص ${short} جنيه، اشحن رصيدك)` : ''}. ${g.subscription.autoRenew === true ? 'التجديد التلقائي مفعّل وسيُخصم من محفظتك عند الانتهاء.' : 'جدّد من صفحة المجموعة أو فعّل التجديد التلقائي.'}`;
    await notify(g.ownerUid, 'اشتراك مجموعتك ينتهي قريبًا', body, { type: 'group_sub_expiring', groupId: id }, `gsubrem_${id}_${g.subscription.periodEnd}_${dayN}`);
    await db.collection('groups').doc(id).update({ 'subscription.remindedDay': `${g.subscription.periodEnd}_${dayN}` });
  }
  const renewedOk = (id) => plan.auto.some((x) => x.id === id) && !failedAuto.has(id);
  for (const { id, g, st } of plan.expire) {
    if (renewedOk(id)) continue;
    await notify(g.ownerUid, st === 'grace' ? 'انتهى اشتراك مجموعتك' : 'مجموعتك بوضع القراءة فقط', st === 'grace' ? `انتهى اشتراك «${g.name}». عندك فترة سماح ${pricing.graceDays} أيام بوصول كامل ثم تتحول للقراءة فقط.` : `«${g.name}» بوضع القراءة فقط الآن (لا إضافة طلاب أو محتوى). جدّد لإعادة التفعيل.`, { type: 'group_sub_expired', groupId: id }, `gsubexp_${id}_${st}_${g.subscription.periodEnd}`);
    await db.collection('groups').doc(id).update({ 'subscription.stateNotified': st });
    await logEvent(st === 'grace' ? 'expired' : 'readonly', id, g, { details: 'تلقائي' });
  }
  for (const { id, g } of plan.suspend) {
    if (renewedOk(id)) continue;
    await db.collection('groups').doc(id).update({ status: 'frozen', frozenAt: FV.serverTimestamp(), purgeAt: admin.firestore.Timestamp.fromMillis(now + Number(pricing.retentionDays) * DAY) });
    await notify(g.ownerUid, 'تم إيقاف مجموعتك', `تم إيقاف «${g.name}» لانتهاء الاشتراك. المحتوى محفوظ ${pricing.retentionDays} يومًا، جدّد خلالها لاسترجاعها وإلا ستُحذف نهائيًا.`, { type: 'group_suspended', groupId: id }, `gsubsusp_${id}`);
    await logEvent('suspend', id, g, { details: 'انتهاء الاشتراك وفترات السماح' });
  }
  for (const { id, g } of plan.purge) {
    try { await purgeGroup(id); await logEvent('purge', id, g, { details: 'حذف نهائي بعد مدة الاحتفاظ' }); } catch (e) { console.error('purge', id, e); }
  }
  return { remind: plan.remind.length, auto: plan.auto.length - failedAuto.size, expire: plan.expire.length, suspend: plan.suspend.length, purge: plan.purge.length };
}

module.exports = Object.assign(exports, { _plans: { getPricing, effectiveState, assertCanAddStudents, assertCanAddBytes, createGroupWithSubscription, logEvent, sweep, DEFAULT_PRICING } });
