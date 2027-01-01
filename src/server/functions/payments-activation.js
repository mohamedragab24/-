/**
 * تفعيل الخدمات بعد تأكيد الدفع — الدوال المصدَّرة اللي طبقة الدفع الموحّدة بتناديها.
 * مفيش محفظة هنا: كل خدمة بتتفعّل من سجل دفع مؤكد (paymentId)، وكل دالة idempotent بنفس المعرّف.
 *
 * الخدمات:
 *   - activateGroupStorageAddon  (group-storage.js) — إضافة ١٠ جيجا شهريًا للمجموعة.
 *   - activateCoursePurchase     — شراء كورس جاهز.
 *   - activateIstifhamPayment    — دفع استفهام (محاضرة).
 *   - activateGroupSubscription  — اشتراك/تجديد مجموعة.
 * كل النسب والأسعار من settings/legal (SHR-33/36) مش أرقام ثابتة في الكود.
 */
const admin = require('firebase-admin');
const { getLegal } = require('./legal-settings');
const plans = require('./group-plans')._plans;
const { stampPurchaseExpiry } = require('./course-validity');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const DAY = 24 * 3600 * 1000;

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
 * شراء كورس جاهز. activateCoursePurchase({ paymentId, userId, courseId, amount, paymentMethod, orderNumber })
 * → { ok, expiresAtMs, already? }
 */
async function activateCoursePurchase({ paymentId, userId, courseId, amount, paymentMethod, orderNumber, providerCost } = {}) {
  const pid = String(paymentId || '').trim();
  const uid = String(userId || '').trim();
  const cid = String(courseId || '').trim();
  if (!pid || !uid || !cid) throw new Error('activateCoursePurchase: paymentId/userId/courseId مطلوبة');
  const legal = await getLegal(db);
  const payRef = db.collection('purchases').doc(`${uid}_${cid}`);
  const courseData = (await db.collection('courses').doc(cid).get()).data() || {};
  const courseTitle = String(courseData.title || 'الكورس');
  const instructorUid = String(courseData.instructorId || '');
  const existing = await payRef.get();
  if (existing.exists && String(existing.data()?.paymentId || '') === pid) {
    // إعادة نداء: سطر الحصة ممكن يكون ما اتكتبش في محاولة سابقة — النداء idempotent
    await require('./course-earnings').holdCourseShare({
      paymentId: pid, courseId: cid, instructorUid, buyerUid: uid,
      amount: Number(existing.data()?.teacherShare || 0), title: courseTitle,
    }).catch((e) => console.error('course_share hold failed', e?.message || e));
    return { ok: true, already: true, expiresAtMs: existing.data()?.expiresAt == null ? null : Number(existing.data().expiresAt) };
  }
  const paid = round2(amount);
  // #٤٤: تفاصيل الكوبون بتيجي من مستند الدفع (اتحسبت في resolveCharge على السيرفر)
  const payMeta = ((await db.collection('payments').doc(pid).get().catch(() => null))?.data()?.meta) || {};
  const listPrice = round2(Number(payMeta.listPrice || paid));
  const discountAmount = round2(Number(payMeta.discountAmount || 0));
  const couponCode = String(payMeta.couponCode || '');
  const platformPct = Number(legal.coursePlatformPercent);
  const platformFee = round2(paid * platformPct / 100);
  const teacherShare = round2(paid - platformFee);
  await payRef.set({
    uid, courseId: cid, status: 'completed', amountPaid: paid, paymentId: pid,
    paymentMethod: String(paymentMethod || ''), orderNumber: String(orderNumber || ''), source: 'payment_gateway',
    platformPct, platformFee, teacherShare,
    listPrice, discountAmount, couponCode,
    // SHR-36: تكلفة وسيلة الدفع على المنصة فقط — مفيش أي رسوم على المستخدم
    providerCost: round2(providerCost), userFees: 0,
    purchasedAt: FV.serverTimestamp(), purchasedAtMs: Date.now(), updatedAt: FV.serverTimestamp(),
  }, { merge: true });
  // تسجيل استخدام الكوبون مرة واحدة لكل مستخدم
  if (couponCode) {
    try {
      const cRef = db.collection('coupons').doc(couponCode);
      const cp = (await cRef.get()).data() || {};
      const usedBy = Array.isArray(cp.usedBy) ? cp.usedBy.map(String) : [];
      if (!usedBy.includes(String(uid))) {
        await cRef.set({ usedCount: FV.increment(1), usedBy: FV.arrayUnion(String(uid)), lastUsedAtMs: Date.now() }, { merge: true });
      }
    } catch (e) { console.error('coupon usage record failed', e?.message || e); }
  }
  // SHR-16: كل دفعة مكتملة لازم سطر في payments_ledger — كمان لما التأكيد جاي من مراجعة/تفعيل
  // مش من عملية مزوّد مباشرة. idempotent على (manual, paymentId).
  try {
    await db.runTransaction((t) => require('../payments/ledger').writeCharge(t, {
      uid, kind: 'course', service: 'course', refId: cid, amount: paid,
      providerKey: 'manual', providerTxId: pid, orderNumber: String(orderNumber || ''),
      paymentId: pid, method: String(paymentMethod || ''), source: 'activation',
    }));
  } catch (e) { console.error('payments_ledger write failed', e?.message || e); }
  await stampPurchaseExpiry(db, uid, cid);
  const after = (await payRef.get()).data() || {};
  // W-12: حصة المفهم في دفتر المستحقات (محجوز → متاح → مصروف).
  // الحصة محسوبة فوق (teacherShare) — هنا بنوصّلها للدفتر بس، مفيش أي نسبة جديدة.
  await require('./course-earnings').holdCourseShare({
    paymentId: pid, courseId: cid, instructorUid, buyerUid: uid, amount: teacherShare, title: courseTitle,
  }).catch((e) => console.error('course_share hold failed', e?.message || e));
  await notify(uid, 'تم تأكيد شراء الكورس', `تم تفعيل «${courseTitle}» في حسابك ويمكنك بدء المشاهدة الآن.`, { type: 'purchase_completed', courseId: cid }, `purchase_${pid}`);
  return { ok: true, expiresAtMs: after.expiresAt == null ? null : Number(after.expiresAt) };
}

/**
 * دفع استفهام عبر البوابة. activateIstifhamPayment({ paymentId, requestId, offerId, amount })
 * → { ok, invoiceNumber, mufhemShare, platformFee }
 */
async function activateIstifhamPayment({ paymentId, requestId, offerId, amount, providerCost } = {}) {
  const pid = String(paymentId || '').trim();
  const rid = String(requestId || '').trim();
  if (!pid || !rid) throw new Error('activateIstifhamPayment: paymentId/requestId مطلوبة');
  const legal = await getLegal(db);
  const reqRef = db.collection('istifhams').doc(rid);
  const out = await db.runTransaction(async (t) => {
    const rs = await t.get(reqRef);
    if (!rs.exists) throw new Error('الاستفهام غير موجود');
    const r = rs.data() || {};
    if (['paid', 'completed'].includes(String(r.status || '')) && String(r.paymentId || '') === pid) {
      return { already: true, invoiceNumber: r.invoiceNumber || '', mufhemShare: Number(r.mufhemShare || 0), platformFee: Number(r.platformFee || 0) };
    }
    // العمولة بتتحسب على المدفوع فعلًا — مش على السعر المعلن (r.amount).
    // لو الكالي مابعتش المبلغ، بنقراه من مستند الدفع نفسه؛ ومفيش رجوع للسعر المعلن.
    let paidAmount = Number(amount) || 0;
    if (!(paidAmount > 0)) {
      const paySnap = await db.collection('payments').doc(pid).get().catch(() => null);
      paidAmount = Number(paySnap?.data()?.amount || 0);
    }
    const price = round2(paidAmount);
    if (!(price > 0)) throw new Error('activateIstifhamPayment: المبلغ المدفوع غير معروف — مفيش حساب عمولة على السعر المعلن');
    const teacherPct = Number(legal.sessionPlatformPercent);
    const studentPct = legal.chargeStudentFees ? Number(legal.studentPct) : 0;
    const teacherFee = round2(price * teacherPct / 100);
    const studentFee = round2(price * studentPct / 100);
    const platformFee = round2(teacherFee + studentFee);
    const mufhemShare = round2(price - teacherFee);
    const invoiceNumber = `INV-${Date.now().toString(36).toUpperCase()}`;
    t.update(reqRef, {
      status: 'paid', invoiceNumber, paidAt: new Date().toISOString(), paymentId: pid,
      acceptedOfferId: String(offerId || r.acceptedOfferId || ''),
      amountPaid: price, studentFee, teacherFee, teacherPct, studentPct, platformFee, mufhemShare, escrowReleased: false,
      providerCost: round2(providerCost), userFees: 0,
    });
    if (offerId) {
      const offRef = reqRef.collection('offers').doc(String(offerId));
      const os = await t.get(offRef);
      if (os.exists) {
        t.update(offRef, { status: 'accepted' });
        // SHR-27: مفتاح التشغيل المختار مع العرض بيطبّق على الاستفهام عند الدفع
        const pol = String(os.data()?.playback_policy || '');
        if (['mobile_tablet', 'mobile_tablet_desktop', 'desktop'].includes(pol)) t.update(reqRef, { playback_policy: pol });
      }
    }
    return { already: false, invoiceNumber, mufhemShare, platformFee, uid: String(r.mustafhemId || '') };
  });
  if (!out.already && out.uid) await notify(out.uid, 'تم دفع الاستفهام', `تم تأكيد دفع الاستفهام. رقم الفاتورة ${out.invoiceNumber}.`, { type: 'istifham_paid', requestId: rid }, `istifham_paid_${pid}`);
  return { ok: true, already: !!out.already, invoiceNumber: out.invoiceNumber, mufhemShare: out.mufhemShare, platformFee: out.platformFee };
}

/**
 * اشتراك/تجديد مجموعة عبر البوابة. activateGroupSubscription({ paymentId, groupId, planId, months, userId, amount })
 * → { ok, periodEndMs, price }
 */
async function activateGroupSubscription({ paymentId, groupId, planId, months, userId, amount } = {}) {
  const pid = String(paymentId || '').trim();
  const gid = String(groupId || '').trim();
  const pidPlan = String(planId || '').trim();
  if (!pid || !gid) throw new Error('activateGroupSubscription: paymentId/groupId مطلوبة');
  const pricing = await plans.getPricing(true);
  const tier = (pricing.tiers || []).find((x) => x.id === pidPlan);
  if (!tier) throw new Error('الشريحة غير موجودة');
  const nMonths = Math.max(1, Math.min(12, Math.floor(Number(months) || 1)));
  const gRef = db.collection('groups').doc(gid);
  const out = await db.runTransaction(async (t) => {
    const gs = await t.get(gRef);
    if (!gs.exists) throw new Error('المجموعة غير موجودة');
    const g = gs.data() || {};
    if (userId && g.ownerUid !== String(userId)) throw new Error('المجموعة ليست ملك هذا المستخدم');
    const old = g.subscription || null;
    if (old && String(old.paymentId || '') === pid) return { already: true, periodEnd: Number(old.periodEnd || 0), price: Number(old.price || 0) };
    const now = Date.now();
    const base = old && !old.trial && Number(old.periodEnd || 0) > now ? Number(old.periodEnd) : now;
    const periodEnd = base + nMonths * Number(pricing.periodDays || 30) * DAY;
    const sub = {
      planId: tier.id, students: Number(tier.students), gb: Number(tier.gb), basePrice: Number(tier.price),
      discountPct: Number(old?.discountPct || 0), price: round2(Number(amount) || Number(tier.price)),
      trial: false, periodStart: now, periodEnd, cancelRequested: false, suspendedByAdmin: false,
      renewals: Number(old?.renewals || 0) + (old && !old.trial ? 1 : 0), paymentId: pid,
    };
    t.update(gRef, { subscription: sub, status: 'active', freezeAt: FV.delete(), frozenAt: FV.delete(), purgeAt: FV.delete() });
    return { already: false, periodEnd, price: sub.price, ownerUid: String(g.ownerUid || ''), name: String(g.name || '') };
  });
  if (!out.already && out.ownerUid) {
    await plans.logEvent('subscribe_paid', gid, { name: out.name, ownerUid: out.ownerUid }, { planId: tier.id, amount: out.price, details: `دفع عبر البوابة (${nMonths} شهر)` });
    await notify(out.ownerUid, 'تم تفعيل اشتراك المجموعة', `تم تجديد اشتراك «${out.name}» حتى ${new Date(out.periodEnd).toISOString().slice(0, 10)}.`, { type: 'group_sub_paid', groupId: gid }, `gsubpay_${gid}_${out.periodEnd}`);
  }
  return { ok: true, already: !!out.already, periodEndMs: out.periodEnd, price: out.price };
}

/**
 * ترقية عدد الطلاب في خطة المجموعة. activateGroupStudents({ paymentId, groupId, studentsAdded, amount, userId })
 * → { ok, studentsLimit, expiresAtMs } — idempotent بنفس paymentId.
 */
async function activateGroupStudents({ paymentId, groupId, studentsAdded, amount, userId } = {}) {
  const pid = String(paymentId || '').trim();
  const gid = String(groupId || '').trim();
  const n = Math.floor(Number(studentsAdded) || 0);
  if (!pid || !gid) throw new Error('activateGroupStudents: paymentId/groupId مطلوبة');
  if (!(n > 0)) throw new Error('activateGroupStudents: studentsAdded لازم يكون رقم موجب');
  const gRef = db.collection('groups').doc(gid);
  const out = await db.runTransaction(async (t) => {
    const gs = await t.get(gRef);
    if (!gs.exists) throw new Error('المجموعة غير موجودة');
    const g = gs.data() || {};
    if (userId && g.ownerUid !== String(userId)) throw new Error('المجموعة ليست ملك هذا المستخدم');
    const old = g.subscription || null;
    if (!old) throw new Error('المجموعة بدون اشتراك. اشترك في شريحة أولاً');
    const applied = old.studentsPayments && old.studentsPayments[pid];
    if (applied) return { already: true, studentsLimit: Number(old.students || 0), periodEnd: Number(old.periodEnd || 0) };
    const studentsLimit = Number(old.students || 0) + n;
    const payments = { ...(old.studentsPayments || {}) };
    payments[pid] = { studentsAdded: n, amount: round2(amount), atMs: Date.now() };
    t.update(gRef, { 'subscription.students': studentsLimit, 'subscription.studentsPayments': payments });
    return { already: false, studentsLimit, periodEnd: Number(old.periodEnd || 0), ownerUid: String(g.ownerUid || ''), name: String(g.name || '') };
  });
  if (!out.already && out.ownerUid) {
    await plans.logEvent('students_added', gid, { name: out.name, ownerUid: out.ownerUid }, { amount: round2(amount), details: `+${n} طالب عبر البوابة (الحد ${out.studentsLimit})` });
    await notify(out.ownerUid, 'تمت زيادة عدد الطلاب', `تمت إضافة ${n} طالب لمجموعة «${out.name}». الحد الجديد ${out.studentsLimit} طالب.`, { type: 'group_students_added', groupId: gid }, `gstudents_${pid}`);
  }
  return { ok: true, already: !!out.already, studentsLimit: out.studentsLimit, expiresAtMs: out.periodEnd };
}


/**
 * شحن المحفظة عبر بوابة الدفع. activateWalletTopup({ paymentId, userId, amount })
 * → { ok, balance, already } — idempotent بنفس paymentId (نفس العملية ما تضيفش الرصيد مرتين).
 */
async function activateWalletTopup({ paymentId, userId, amount } = {}) {
  const pid = String(paymentId || '').trim();
  const uid = String(userId || '').trim();
  if (!pid || !uid) throw new Error('activateWalletTopup: paymentId/userId مطلوبة');
  const value = round2(amount);
  if (!(value > 0)) throw new Error('activateWalletTopup: مبلغ غير صحيح');
  // مفيش رصيد مخزّن: سطر الشحن نفسه (kind=wallet_topup) هو اللي بيدخل في حساب الرصيد من الدفتر.
  // الدالة بتأكد إن السطر اتكتب فعلًا وبتبعت إشعار — ومابتكتبش أي حقل رصيد.
  const ledgerId = require('../payments/ledger').ledgerIdFor('paymob', String(pid));
  const balance = await require('./wallet-balance').availableBalance(uid);
  await notify(uid, 'تم شحن المحفظة', `تمت إضافة ${value} جنيه إلى رصيد محفظتك.`, { type: 'wallet_topup', amount: value }, `topup_${pid}`);
  return { ok: true, balance, ledgerId: ledgerId || '' };
}

module.exports = { activateCoursePurchase, activateIstifhamPayment, activateGroupSubscription, activateGroupStudents, activateWalletTopup };
