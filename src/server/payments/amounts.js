/**
 * تحديد مبلغ الخدمة على السيرفر — العميل مايحددش المبلغ أبدًا.
 *
 * كل خدمة ليها مصدر سعر واحد:
 *   course        ← courses/{id}.price
 *   istifham      ← istifhams/{id}.amount (بلا أي رسوم على المستفهم — SHR-33)
 *   group_plan    ← settings/groupPricing (شرائح + خصم تعدد المجموعات) — SHR-19
 *   group_tier    ← فرق الترقية بنسبة المدة المتبقية
 *   group_students← settings/groupPricing.addons.student (سعر الطالب الإضافي)
 *   storage_addon ← settings/legal.addonBlockGB / addonBlockPriceEGP (١٠ جيجا / ٢٥ جنيه)
 *
 * ملاحظة تنسيقية: قراءة تسعيرة المجموعات هنا مرآة لـDEFAULT_PRICING في group-plans.js
 * لحد ما وكيل التسعير يصدّر أدواته؛ أي تعديل في الأرقام لازم يتعمل في settings/groupPricing.
 */
const admin = require('firebase-admin');
const { getLegal } = require('../functions/legal-settings');

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const DAY = 24 * 3600 * 1000;

const SERVICE_KINDS = ['course', 'istifham', 'group_plan', 'group_tier', 'group_students', 'storage_addon', 'wallet_topup'];

const GROUP_PRICING_DEFAULTS = {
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
  periodDays: 30, graceDays: 3, readonlyDays: 10,
  addons: { student: null },
};

class AmountError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

async function groupPricing(db) {
  const s = (await db.collection('settings').doc('groupPricing').get()).data() || {};
  return {
    ...GROUP_PRICING_DEFAULTS,
    ...s,
    tiers: Array.isArray(s.tiers) && s.tiers.length ? s.tiers : GROUP_PRICING_DEFAULTS.tiers,
    discounts: Array.isArray(s.discounts) ? s.discounts : GROUP_PRICING_DEFAULTS.discounts,
    addons: { ...GROUP_PRICING_DEFAULTS.addons, ...(s.addons || {}) },
  };
}

function groupState(g, pricing, now = Date.now()) {
  const sub = g?.subscription;
  if (!sub) return 'legacy';
  if (sub.suspendedByAdmin) return 'suspended';
  const end = Number(sub.periodEnd || 0);
  if (now <= end) return sub.trial ? 'trial' : 'active';
  const late = (now - end) / DAY;
  if (late <= Number(pricing.graceDays)) return 'grace';
  if (late <= Number(pricing.graceDays) + Number(pricing.readonlyDays)) return 'readonly';
  return 'suspended';
}

async function ownerActiveGroupCount(db, uid, pricing) {
  const snap = await db.collection('groups').where('ownerUid', '==', uid).get();
  let n = 0;
  snap.forEach((d) => {
    const g = d.data() || {};
    const st = groupState(g, pricing);
    if (st !== 'suspended' && g.status !== 'frozen') n++;
  });
  return n;
}

const discountPct = (pricing, n) => {
  const d = (pricing.discounts || []).find((x) => n >= Number(x.minGroups) && n <= Number(x.maxGroups));
  return d ? Number(d.pct) : 0;
};

const findTier = (pricing, planId) => (pricing.tiers || []).find((t) => String(t.id) === String(planId)) || null;

/**
 * يرجّع { service, kind, refId, amount, currency, title, description, meta }.
 * لو مصدر السعر مش متظبّط يرمي AmountError بكود واضح — ممنوع نخترع سعرًا.
 */
async function resolveCharge({ service, refId, uid, meta = {}, currency = 'EGP' }) {
  const db = admin.firestore();
  const key = String(service || '').trim();
  if (!SERVICE_KINDS.includes(key)) throw new AmountError('invalid/service', `خدمة الدفع غير معروفة: ${key}`);
  const id = String(refId || '').trim();

  // شحن المحفظة: المبلغ بيحدده المستخدم (الوحيد اللي مش بيتحسب من السيرفر) وبيتحقق هنا
  if (key === 'wallet_topup') {
    const amount = round2(Number(meta.amount));
    if (!Number.isFinite(amount) || amount < 10 || amount > 100000) throw new AmountError('invalid/amount', 'مبلغ الشحن لازم يكون بين 10 و100000 جنيه');
    return { service: key, kind: 'wallet_topup', refId: String(uid || id || ''), amount, currency, title: 'شحن محفظة فهمت', description: '', meta: { ...meta, amount } };
  }

  if (key === 'course') {
    if (!id) throw new AmountError('invalid/ref', 'معرّف الكورس مطلوب');
    const snap = await db.collection('courses').doc(id).get();
    if (!snap.exists) throw new AmountError('not-found', 'الكورس غير موجود');
    const c = snap.data() || {};
    if (c.status && c.status !== 'published' && c.isPublished !== true) throw new AmountError('failed-precondition', 'الكورس غير منشور');
    if (c.purchaseEnabled === false) throw new AmountError('failed-precondition', 'شراء هذا الكورس متوقف حاليًا');
    const listPrice = round2(c.price);
    if (!(listPrice > 0)) throw new AmountError('failed-precondition', 'سعر الكورس غير محدد');

    // W-14 / عرض الصحاب: المبلغ بيحدده كود العرض على السيرفر — التطبيق مش بيبعت أي مبلغ.
    const groupCode = String(meta?.groupCode || '').trim().toUpperCase();
    if (groupCode) {
      const gs = await db.collection('courseGroupCodes').doc(groupCode).get();
      if (!gs.exists) throw new AmountError('not-found', 'كود العرض غير موجود');
      const g = gs.data() || {};
      if (String(g.courseId || '') !== id) throw new AmountError('failed-precondition', 'الكود مش للكورس ده');
      const expired = Number(g.expiresAtMs || 0) > 0 && Date.now() > Number(g.expiresAtMs);
      const maxUses = Number(g.maxUses || 0);
      const usedCount = Number(g.usedCount || 0);
      if (g.active !== true || expired) throw new AmountError('failed-precondition', 'العرض مش مفعّل');
      if (maxUses > 0 && usedCount >= maxUses) throw new AmountError('failed-precondition', 'العرض استنفد عدد مراته');
      const memberCount = Math.max(1, Number(meta?.memberCount || g.memberCount || 1));
      const amount = round2(g.totalPrice);
      if (!(amount > 0)) throw new AmountError('failed-precondition', 'سعر العرض غير محدد');
      try {
        // eslint-disable-next-line global-require
        await require('../functions/course-pricing').assertFriendsPriceAtLeastFloor({ courseId: id, totalPrice: amount, memberCount });
      } catch (e) {
        throw new AmountError('failed-precondition', e?.message || 'إجمالي سعر العرض أقل من الحد الأدنى للشريحة');
      }
      return {
        service: key, kind: 'group_course', refId: id, amount, currency,
        title: `عرض صحاب — ${String(c.title || c.name || 'كورس')}`, description: '',
        meta: { ...meta, groupCode, memberCount, unitPrice: round2(amount / memberCount), listPrice },
      };
    }

    // ===== #٤٤: كوبون بمبلغ ثابت على الكورسات — التحقق كله على السيرفر =====
    let amount = listPrice;
    let discountAmount = 0;
    let couponCode = '';
    const code = String(meta?.couponCode || meta?.coupon || '').trim().toUpperCase();
    if (code) {
      const cs = await db.collection('coupons').doc(code).get();
      if (!cs.exists) throw new AmountError('invalid/coupon', 'كود الخصم غير صحيح');
      const cp = cs.data() || {};
      // شكل مستند اللوحة: active (bool) + amount + expiresAtMs + maxUses + usedCount
      // والمرادفات القديمة مقبولة: status / value / expiryDate / usageLimit
      const activeFlag = cp.active === true;
      const status = String(cp.status || '').toLowerCase();
      const statusOk = activeFlag || ['active', 'enabled', 'valid'].includes(status);
      if (!statusOk || status === 'disabled') throw new AmountError('invalid/coupon', 'كود الخصم مش مفعّل');
      const rawExp = cp.expiresAtMs != null ? cp.expiresAtMs : cp.expiryDate;
      const expMs = rawExp && typeof rawExp.toMillis === 'function' ? rawExp.toMillis()
        : (typeof rawExp === 'number' ? rawExp : (rawExp ? Date.parse(String(rawExp)) : 0));
      if (Number.isFinite(expMs) && expMs > 0 && Date.now() > expMs) throw new AmountError('invalid/coupon', 'كود الخصم انتهت صلاحيته');
      const usedBy = Array.isArray(cp.usedBy) ? cp.usedBy.map(String) : [];
      if (usedBy.includes(String(uid))) throw new AmountError('invalid/coupon', 'انت استخدمت الكود ده قبل كده');
      const maxUsesRaw = cp.maxUses != null ? cp.maxUses : cp.usageLimit;
      const maxUses = Number(maxUsesRaw || 0);
      const usedCount = Number(cp.usedCount || 0);
      if (maxUses > 0 && usedCount >= maxUses) throw new AmountError('invalid/coupon', 'الكود وصل حد الاستخدام');
      const type = String(cp.type || 'fixed').toLowerCase();
      const value = Number(cp.amount != null ? cp.amount : cp.value || 0);
      if (!(value > 0)) throw new AmountError('invalid/coupon', 'قيمة الخصم غير صحيحة');
      discountAmount = type === 'percent' ? round2(listPrice * Math.min(100, value) / 100) : round2(value);
      discountAmount = Math.min(discountAmount, listPrice);
      amount = round2(listPrice - discountAmount);
      if (!(amount > 0)) throw new AmountError('failed-precondition', 'الخصم أكبر من سعر الكورس');
      couponCode = code;
    }

    return {
      service: key, kind: 'course', refId: id, amount, currency,
      title: String(c.title || c.name || 'كورس'), description: '',
      meta: { ...meta, listPrice, discountAmount, couponCode },
    };
  }

  if (key === 'istifham') {
    if (!id) throw new AmountError('invalid/ref', 'معرّف الاستفهام مطلوب');
    const snap = await db.collection('istifhams').doc(id).get();
    if (!snap.exists) throw new AmountError('not-found', 'الاستفهام غير موجود');
    const r = snap.data() || {};
    if (String(r.mustafhemId || '') !== String(uid)) throw new AmountError('permission-denied', 'هذا الاستفهام ليس لك');
    if (['paid', 'completed'].includes(String(r.status || ''))) throw new AmountError('failed-precondition', 'تم دفع هذا الاستفهام من قبل');
    const offerId = String(meta.offerId || '').trim();
    if (!offerId) throw new AmountError('invalid/ref', 'معرّف العرض مطلوب');
    const offerSnap = await db.collection('istifhams').doc(id).collection('offers').doc(offerId).get();
    if (!offerSnap.exists) throw new AmountError('not-found', 'العرض غير موجود');
    const amount = round2(r.amount);
    if (!(amount >= 50)) throw new AmountError('failed-precondition', 'أقل سعر للاستفهام 50 جنيه');
    return { service: key, kind: 'istifham', refId: id, amount, currency, title: String(r.title || 'جلسة استفهام'), description: '', meta: { ...meta, offerId } };
  }

  if (key === 'group_plan' || key === 'group_tier') {
    const pricing = await groupPricing(db);
    const planId = String(meta.planId || '').trim();
    const tier = findTier(pricing, planId);
    if (!tier) throw new AmountError('invalid/plan', 'الشريحة غير معروفة');
    if (!id) throw new AmountError('invalid/ref', 'معرّف المجموعة مطلوب');
    const gSnap = await db.collection('groups').doc(id).get();
    if (!gSnap.exists) throw new AmountError('not-found', 'المجموعة غير موجودة');
    const g = gSnap.data() || {};
    if (String(g.ownerUid || '') !== String(uid)) throw new AmountError('permission-denied', 'هذه المجموعة ليست لك');
    const now = Date.now();
    const st = groupState(g, pricing, now);

    if (key === 'group_tier') {
      const old = g.subscription;
      if (!old || old.trial || now > Number(old.periodEnd || 0)) throw new AmountError('failed-precondition', 'الترقية متاحة أثناء اشتراك مدفوع ساري');
      if (Number(tier.price) <= Number(old.basePrice)) throw new AmountError('failed-precondition', 'الشريحة الجديدة لازم تكون أعلى من الحالية');
      const pct = Number(old.discountPct || 0);
      const newPrice = round2(Number(tier.price) * (1 - pct / 100));
      const remaining = Math.max(0, Number(old.periodEnd) - now) / (Number(pricing.periodDays) * DAY);
      const amount = Math.ceil(Math.max(0, newPrice - Number(old.price)) * remaining * 100) / 100;
      if (!(amount > 0)) throw new AmountError('failed-precondition', 'لا يوجد فرق يستحق الدفع');
      return { service: key, kind: 'group_tier', refId: id, amount, currency, title: `ترقية مجموعة «${g.name || ''}»`, description: '', meta: { ...meta, planId: tier.id } };
    }

    const n = await ownerActiveGroupCount(db, uid, pricing);
    const count = st === 'suspended' || st === 'legacy' ? n + (st === 'legacy' ? 0 : 1) : n;
    const pct = discountPct(pricing, Math.max(count, 1));
    const amount = round2(Number(tier.price) * (1 - pct / 100));
    if (!(amount > 0)) throw new AmountError('failed-precondition', 'سعر الاشتراك غير محدد');
    return { service: key, kind: 'group_plan', refId: id, amount, currency, title: `اشتراك مجموعة «${g.name || ''}»`, description: '', meta: { ...meta, planId: tier.id, discountPct: pct } };
  }

  if (key === 'group_students') {
    const pricing = await groupPricing(db);
    const addon = pricing.addons?.student;
    if (!addon || !Number(addon.price)) throw new AmountError('config/pricing-missing', 'سعر الطالب الإضافي غير مضبوط في settings/groupPricing.addons.student');
    const count = Math.max(1, Math.floor(Number(meta.students || addon.count || 1)));
    const amount = round2(Number(addon.price) * count);
    if (!id) throw new AmountError('invalid/ref', 'معرّف المجموعة مطلوب');
    return { service: key, kind: 'group_students', refId: id, amount, currency, title: `طلاب إضافيون (${count})`, description: '', meta: { ...meta, students: count } };
  }

  // storage_addon — المساحة الإضافية: ١٠ جيجا / ٢٥ جنيه (settings/legal)
  if (!id) throw new AmountError('invalid/ref', 'معرّف المجموعة مطلوب');
  const legal = await getLegal(db);
  const blocks = Math.max(1, Math.floor(Number(meta.blocks || 1)));
  if (blocks > Number(legal.maxAddonBlocks || 1)) throw new AmountError('failed-precondition', `أقصى عدد بلوكات إضافية ${legal.maxAddonBlocks}`);
  const price = round2(Number(legal.addonBlockPriceEGP) * blocks);
  if (!(price > 0)) throw new AmountError('config/pricing-missing', 'سعر المساحة الإضافية غير مضبوط في settings/legal');
  return {
    service: key, kind: 'storage_addon', refId: id, amount: price, currency,
    title: `مساحة إضافية ${Number(legal.addonBlockGB) * blocks} جيجا`,
    description: '', meta: { ...meta, blocks, gb: Number(legal.addonBlockGB) * blocks, months: Number(meta.months || 1) },
  };
}

module.exports = {
  SERVICE_KINDS,
  AmountError,
  resolveCharge,
  groupPricing,
  groupState,
  ownerActiveGroupCount,
  discountPct,
  findTier,
  round2,
};
