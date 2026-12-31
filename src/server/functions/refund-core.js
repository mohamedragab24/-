/**
 * SHR-08 — الاسترداد بذات وسيلة الدفع: دالة واحدة لكل المسارات.
 *
 * القاعدة: كل استرداد (شكوى، عدول، إلغاء جلسة، خطأ، حذف) بيمر من refund() هنا.
 *  - الوسيلة إجبارية وتُقرأ من الدفع نفسه (payments/{paymentId}.paymentMethod) — مفيش اختيار للوسيلة.
 *  - مفيش رصيد مخزّن (المحفظة اتشالت بالكامل — SHR-18/41): كل استرداد بيتكتب سطر في الدفتر بنوع
 *    refund_due وحالة pending، وSLA 7 أيام تقويمية، والإدارة بتتنبه لو عدّى الـSLA.
 *  - الحالة النهائية (refunded) بتتسجل بإيصال/رقم عملية من adminCompleteRefund في refunds.js.
 */
const { onCall, HttpsError } = require('./shim').https;
const { optionalId } = require('./validate-id');
const { db, FV, DAY, round2, toMs, addLedgerEntry, alertAdmins } = require('./session-shared');

const SLA_DAYS = 7; // SHR-08: مهلة 7 أيام تقويمية
const SOURCES = ['course', 'session', 'group'];

const reqUid = (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  return uid;
};

/** يجيب وسيلة الدفع الحقيقية للعملية — مفيش وسيلة يختارها المستخدم أو الأدمن. */
async function resolveMethod({ paymentId, uid, refId }) {
  if (paymentId) {
    const p = (await db.collection('payments').doc(String(paymentId)).get()).data() || {};
    if (p.paymentMethod) return String(p.paymentMethod);
    if (p.method) return String(p.method);
  }
  if (refId) {
    const r = (await db.collection('istifhams').doc(String(refId)).get()).data() || {};
    if (r.paymentMethod) return String(r.paymentMethod);
  }
  if (uid) {
    // FIX(index-required): مفيش orderBy(createdAtMs) مع where(uid) — بنجيب آخر ٥٠ ونرتّب في الكود.
    const last = await db.collection('payments').where('uid', '==', uid).limit(50).get()
      .catch((e) => { console.error('[refund] payments read failed', uid, e?.message || e); return null; });
    const rows = (last?.docs || []).map((d) => d.data() || {})
      .sort((a, b) => Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0));
    const m = rows[0]?.paymentMethod;
    if (m) return String(m);
  }
  return '';
}

/**
 * الاسترداد الموحّد. يرجّع { refundId, status, slaDueAt }.
 * idempotent على (source, refId): إعادة النداء بتحدّث نفس الطلب مش بتعمل طلب جديد.
 */
async function refund({ source, refId, uid, amount, paymentId, reason, complaintId, requestedBy, meta }) {
  const src = SOURCES.includes(String(source)) ? String(source) : '';
  if (!src) throw new HttpsError('invalid-argument', 'مصدر الاسترداد غير صحيح');
  const id = `${src}_${String(refId || '').trim()}`;
  if (!refId) throw new HttpsError('invalid-argument', 'مرجع العملية غير محدد');
  const method = await resolveMethod({ paymentId, uid, refId });
  if (!method) throw new HttpsError('failed-precondition', 'وسيلة الدفع الأصلية غير معروفة، تعذر تنفيذ الاسترداد بذات الوسيلة');
  const value = round2(amount);
  if (!(value > 0)) throw new HttpsError('invalid-argument', 'مبلغ الاسترداد غير صحيح');
  const now = Date.now();
  const ref = db.collection('refundRequests').doc(id);
  const cur = (await ref.get()).data() || {};
  if (cur.status === 'refunded') return { refundId: id, status: 'refunded', slaDueAt: Number(cur.slaDueAt || 0), already: true };
  const slaDueAt = Number(cur.slaDueAt || 0) || now + SLA_DAYS * DAY;
  await ref.set({
    uid: String(uid || cur.uid || ''), source: src, refId: String(refId), amount: value,
    paymentMethod: method, methodLocked: true,
    reason: String(reason || cur.reason || '').slice(0, 500),
    complaintId: String(complaintId || cur.complaintId || ''),
    status: 'pending', slaDays: SLA_DAYS, slaDueAt,
    requestedAtMs: Number(cur.requestedAtMs || 0) || now, requestedBy: String(requestedBy || cur.requestedBy || ''),
    updatedAtMs: now, createdAt: cur.createdAt || FV.serverTimestamp(),
    ...(meta && typeof meta === 'object' ? { meta } : {}),
  }, { merge: true });
  // سطر الدفتر: refund_due / pending — مش رصيد مخزّن
  if (!cur.ledgerId) {
    const ledgerId = await addLedgerEntry({ kind: 'refund_due', source: src, refId: String(refId), uid, amount: value, status: 'pending', method, note: reason || '', complaintId });
    await ref.set({ ledgerId }, { merge: true });
  }
  return { refundId: id, status: 'pending', slaDueAt };
}

/** الأدمن: تأكيد تنفيذ الاسترداد اليدوي (إيصال/رقم عملية). متوافق مع refunds.js (نفس مجموعة refundRequests). */
async function markRefundDone(id, { receiptUrl, note, adminUid }) {
  const ref = db.collection('refundRequests').doc(id);
  const r = (await ref.get()).data();
  if (!r) throw new HttpsError('not-found', 'طلب الاسترداد غير موجود');
  await ref.set({
    status: 'refunded', refundedAt: FV.serverTimestamp(), refundedAtMs: Date.now(),
    receiptUrl: String(receiptUrl || ''), refundNote: String(note || ''), refundedBy: String(adminUid || ''),
  }, { merge: true });
  if (r.ledgerId) await db.collection('ledgerEntries').doc(r.ledgerId).set({ status: 'settled', settledAtMs: Date.now() }, { merge: true });
  if (r.source === 'course') await db.collection('purchases').doc(String(r.refId)).set({ status: 'refunded' }, { merge: true });
  // W-12: استرداد الكورس بيعكس حصة المفهم في الدفتر
  if (r.source === 'course') {
    try {
      await require('./course-earnings').voidCourseShare({
        paymentId: String(r.paymentId || ''), courseId: String(r.refId || ''), buyerUid: String(r.uid || ''), reason: 'course_refund',
      });
    } catch (e) { console.error('course_share void failed', e?.message || e); }
  }
  return { ok: true, status: 'refunded' };
}

/** فحص الـSLA: أي استرداد pending عدّى 7 أيام يتعلّم overdue ويتنبه للإدارة. (يستدعيها الـcron) */
async function sweepRefundSla() {
  const now = Date.now();
  const snap = await db.collection('refundRequests').where('status', '==', 'pending').limit(500).get();
  let overdue = 0;
  for (const d of snap.docs) {
    const r = d.data() || {};
    if (Number(r.slaDueAt || 0) && now > Number(r.slaDueAt) && r.slaOverdue !== true) {
      await d.ref.set({ slaOverdue: true, slaOverdueAtMs: now }, { merge: true });
      await alertAdmins('refund_sla_overdue', 'استرداد تعدّى مهلة 7 أيام', `طلب استرداد ${r.source === 'course' ? 'كورس' : 'جلسة'} بمبلغ ${round2(r.amount)} جنيه لم يُنفَّذ خلال ${SLA_DAYS} أيام (وسيلة: ${r.paymentMethod}).`, { refundId: d.id });
      overdue++;
    }
  }
  return { checked: snap.size, overdue };
}

exports._refund = refund;
exports._markRefundDone = markRefundDone;
exports._sweepRefundSla = sweepRefundSla;

/** الأدمن: تأكيد الاسترداد اليدوي (نسخة موحّدة تكتب سطر الدفتر). data: { requestId, receiptUrl?, note? } */
exports.adminCompleteRefundV2 = onCall(async (request) => {
  const uid = reqUid(request);
  const { isAdminUid } = require('./session-shared');
  if (!(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'للأدمن فقط');
  const id = optionalId(request.data?.requestId, 'requestId');
  const receiptUrl = String(request.data?.receiptUrl || '').trim();
  const note = String(request.data?.note || '').trim().slice(0, 300);
  if (!receiptUrl && !note) throw new HttpsError('invalid-argument', 'ارفق إيصال التحويل أو اكتب رقم العملية');
  return markRefundDone(id, { receiptUrl, note, adminUid: uid });
});

/** المستفهم/المفهم: طلب استرداد جلسة (SHR-09 بيستخدمها) — بنفس الوسيلة وبـSLA 7 أيام. */
exports.requestSessionRefund = onCall(async (request) => {
  const uid = reqUid(request);
  const requestId = optionalId(request.data?.requestId, 'requestId');
  const s = (await db.collection('istifhams').doc(requestId).get()).data();
  if (!s) throw new HttpsError('not-found', 'الجلسة غير موجودة');
  if (s.mustafhemId !== uid && s.mufhemId !== uid) throw new HttpsError('permission-denied', 'لست من أطراف هذه الجلسة');
  const amount = Number(s.amountPaid || s.amount || 0);
  return refund({ source: 'session', refId: requestId, uid: s.mustafhemId, amount, reason: String(request.data?.reason || 'طلب استرداد جلسة'), requestedBy: uid });
});

/**
 * SHR-08: مسار قرار الأدمن على أي طلب استرداد (كورس/جلسة/مجموعة) — نسخة موحّدة تستبدل القديمة.
 * الموافقة بتسجّل سطر refund_due في الدفتر (لو مش موجود) وبتحدد SLA 7 أيام، ومفيش أي رد على محفظة
 * لأن المحفظة اتشالت (SHR-18/41): التنفيذ بذات وسيلة الدفع ثم تأكيد بإيصال.
 */
exports.adminDecideRefund = onCall(async (request) => {
  const uid = reqUid(request);
  const { isAdminUid } = require('./session-shared');
  if (!(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'للأدمن فقط');
  const id = optionalId(request.data?.requestId, 'requestId');
  const approve = request.data?.approve === true;
  const reason = String(request.data?.reason || '').trim().slice(0, 300);
  if (!id) throw new HttpsError('invalid-argument', 'طلب الاسترداد غير محدد');
  const ref = db.collection('refundRequests').doc(id);
  const r = (await ref.get()).data();
  if (!r) throw new HttpsError('not-found', 'الطلب غير موجود');
  if (!['pending', 'refunding'].includes(String(r.status))) throw new HttpsError('failed-precondition', 'تمت معالجة هذا الطلب من قبل');
  if (!approve) {
    if (!reason) throw new HttpsError('invalid-argument', 'اكتب سبب الرفض');
    await ref.set({ status: 'rejected', rejectionReason: reason, decidedBy: uid, decidedAt: FV.serverTimestamp(), decidedAtMs: Date.now() }, { merge: true });
    return { ok: true, status: 'rejected' };
  }
  const now = Date.now();
  const slaDueAt = Number(r.slaDueAt || 0) || now + SLA_DAYS * DAY;
  const patch = { status: 'refunding', decidedBy: uid, decidedAt: FV.serverTimestamp(), decidedAtMs: now, slaDays: SLA_DAYS, slaDueAt };
  if (!r.paymentMethod) patch.paymentMethod = await resolveMethod({ paymentId: r.paymentId, uid: r.uid, refId: r.refId });
  await ref.set(patch, { merge: true });
  if (!r.ledgerId) {
    const ledgerId = await addLedgerEntry({ kind: 'refund_due', source: String(r.source || 'course'), refId: String(r.refId || id), uid: r.uid, amount: r.amount, status: 'pending', method: patch.paymentMethod || r.paymentMethod, note: r.reason || '', complaintId: r.complaintId || '' });
    await ref.set({ ledgerId }, { merge: true });
  }
  if (String(r.source || 'course') === 'course' && r.refId) {
    await db.collection('purchases').doc(String(r.refId)).set({ status: 'refunding', refundRequestedAt: FV.serverTimestamp() }, { merge: true });
  }
  return { ok: true, status: 'refunding', slaDueAt, manual: true };
});

/**
 * SHR-08: تأكيد تنفيذ الاسترداد — نسخة موحّدة تستبدل القديمة (اللي كانت بتلمس purchases بمعرّف
 * الطلب، وهو غلط للجلسات والمجموعات). الإيصال أو رقم العملية إجباري.
 */
exports.adminCompleteRefund = onCall(async (request) => {
  const uid = reqUid(request);
  const { isAdminUid } = require('./session-shared');
  if (!(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'للأدمن فقط');
  const id = optionalId(request.data?.requestId, 'requestId');
  const success = request.data?.success !== false;
  const receiptUrl = String(request.data?.receiptUrl || '').trim();
  const note = String(request.data?.note || '').trim().slice(0, 300);
  if (success) {
    if (!receiptUrl && !note) throw new HttpsError('invalid-argument', 'ارفق إيصال التحويل أو اكتب رقم العملية');
    return markRefundDone(id, { receiptUrl, note, adminUid: uid });
  }
  const ref = db.collection('refundRequests').doc(id);
  if (!(await ref.get()).exists) throw new HttpsError('not-found', 'طلب الاسترداد غير موجود');
  await ref.set({ status: 'refund_failed', refundError: note || 'فشل التحويل', refundedBy: uid, failedAtMs: Date.now() }, { merge: true });
  return { ok: true, status: 'refund_failed' };
});
