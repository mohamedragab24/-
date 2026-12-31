/**
 * إلغاء الاشتراك واسترداد المبلغ خلال 14 يومًا من إتمام الشراء، بشرط ألا يتجاوز التقدم 25% وألا يكون الكورس مكتملًا أو صدرت له شهادة (التقدم من courseProgress).
 * الحالات: pending (قيد المراجعة) → approved/refunding (جارٍ الاسترداد) → refunded (مسترد) | refund_failed (فشل الاسترداد) | rejected (مرفوض + سبب).
 * - مفيش محفظة ولا رصيد (SHR-18/41): كل استرداد بيتنفذ بذات وسيلة الدفع الأصلية يدويًا من الإدارة،
 *   وبيتسجل سطر refund_due في دفتر المستحقات (SHR-43) والسطر الأصلي في payments_ledger بيتحول refunded.
 * لا يُعتبر المبلغ مستردًا بمجرد قبول الطلب؛ تُسجَّل نتيجة التنفيذ.
 */
const { onCall, HttpsError } = require('./shim').https;
const { optionalId } = require('./validate-id');
const admin = require('firebase-admin');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const WINDOW_MS = 14 * 24 * HOUR;
const GROUP_REFUND_DAYS = 14;   // SHR-44
const MAX_REFUND_PROGRESS = 25;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const reqUid = (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  return uid;
};
const isAdminUid = async (uid) => {
  const p = (await db.collection('users').doc(uid).get()).data() || {};
  return p.isAdmin === true || p.role === 'admin';
};
const purchaseTimeMs = (p) => {
  const n = Number(p.purchasedAtMs);
  if (Number.isFinite(n) && n > 0) return n;
  for (const k of ['completedAt', 'createdAt', 'timestamp']) {
    const v = p[k];
    if (v?.toMillis) return v.toMillis();
    if (typeof v === 'number') return v;
    if (typeof v === 'string' && !Number.isNaN(Date.parse(v))) return Date.parse(v);
  }
  return 0;
};

/** المستفهم يطلب إلغاء الاشتراك واسترداد المبلغ. data: { courseId, reason? } */
exports.requestCourseRefund = onCall(async (request) => {
  const uid = reqUid(request);
  const courseId = optionalId(request.data?.courseId, 'courseId');
  if (!courseId) throw new HttpsError('invalid-argument', 'الكورس غير محدد');
  const pRef = db.collection('purchases').doc(`${uid}_${courseId}`);
  const rRef = db.collection('refundRequests').doc(`${uid}_${courseId}`); // معرّف ثابت = لا طلبات مكررة لنفس عملية الشراء
  const result = await db.runTransaction(async (tx) => {
    const [p, existing] = [await tx.get(pRef), await tx.get(rRef)];
    if (!p.exists || p.data().status !== 'completed') throw new HttpsError('failed-precondition', 'لا يوجد اشتراك فعّال لهذا الكورس');
    if (existing.exists) throw new HttpsError('already-exists', 'تم تقديم طلب استرداد لهذه العملية من قبل');
    const pd = p.data();
    const boughtAt = purchaseTimeMs(pd);
    if (!boughtAt) throw new HttpsError('failed-precondition', 'تعذر تحديد وقت الشراء، تواصل مع الدعم');
    const now = Date.now(); // وقت الخادم
    if (now - boughtAt > WINDOW_MS) throw new HttpsError('deadline-exceeded', 'انتهت مهلة طلب الاسترداد (14 يومًا من الشراء)');
    const [prog, cert] = [await tx.get(db.collection('courseProgress').doc(`${uid}_${courseId}`)), await tx.get(db.collection('certificates').doc(`${uid}_${courseId}`))];
    const pg = prog.data() || {};
    if (cert.exists) throw new HttpsError('failed-precondition', 'سقط حق الاسترداد لأن شهادة الكورس صدرت');
    if (pg.completedAtMs || Number(pg.percent || 0) >= 100) throw new HttpsError('failed-precondition', 'سقط حق الاسترداد لأنك أتممت الكورس');
    if (Number(pg.percent || 0) > MAX_REFUND_PROGRESS) throw new HttpsError('failed-precondition', `سقط حق الاسترداد لأن تقدمك تجاوز ${MAX_REFUND_PROGRESS}% من الكورس`);
    let amount = Number(pd.amountPaid);
    let method = String(pd.paymentMethod || '');
    if (pd.paymentId) {
      const pay = (await tx.get(db.collection('payments').doc(String(pd.paymentId)))).data() || {};
      if (!Number.isFinite(amount)) amount = Number(pay.amount);
      if (!method) method = String(pay.paymentMethod || '');
    }
    const course = (await tx.get(db.collection('courses').doc(courseId))).data() || {};
    tx.set(rRef, {
      uid, courseId, courseTitle: String(course.title || ''), paymentId: String(pd.paymentId || ''), amount: round2(amount),
      paymentMethod: method || 'unknown', purchasedAtMs: boughtAt, requestedAtMs: now,
      reason: String(request.data?.reason || '').slice(0, 500), status: 'pending', createdAt: FV.serverTimestamp(),
    });
    return { ok: true };
  });
  return result;
});


/**
 * SHR-44 — استرداد اشتراك المجموعة خلال 14 يومًا، للمجموعة الفاضية بس.
 * الشروط بالترتيب: (1) الكالي مالك المجموعة (2) الاشتراك مدفوع مش تجربة وفيه paymentId
 * (3) now - periodStart <= 14 يوم (4) كل مجموعات المحتوى فاضية (videos/files/quizzes/recordings)
 * (5) صفر طالب في members. أي شرط بيفشل → failed-precondition برسالة بتقول الشرط الناقص.
 */
exports.requestGroupRefund = onCall(async (request) => {
  const uid = reqUid(request);
  const groupId = optionalId(request.data?.groupId, 'groupId');
  if (!groupId) throw new HttpsError('invalid-argument', 'المجموعة غير محددة');
  const gRef = db.collection('groups').doc(groupId);
  const g = (await gRef.get()).data();
  if (!g) throw new HttpsError('not-found', 'المجموعة غير موجودة');
  if (String(g.ownerUid || '') !== uid) throw new HttpsError('permission-denied', 'المجموعة مش بتاعتك');

  const sub = g.subscription || null;
  if (!sub || sub.trial === true) throw new HttpsError('failed-precondition', 'الاسترداد متاح لاشتراك مدفوع، مش للأسبوع المجاني');
  if (!sub.paymentId) throw new HttpsError('failed-precondition', 'مفيش عملية دفع مسجلة على الاشتراك');
  const startMs = Number(sub.periodStart || 0);
  if (!startMs) throw new HttpsError('failed-precondition', 'تاريخ بداية الاشتراك غير معروف');
  const ageDays = (Date.now() - startMs) / DAY;
  if (ageDays > GROUP_REFUND_DAYS) throw new HttpsError('deadline-exceeded', `عدّت مهلة الاسترداد (${GROUP_REFUND_DAYS} يوم من بداية الاشتراك)`);

  // فضاء المجموعة: بنقرا المجموعات نفسها مش العدّاد بس
  const kinds = ['videos', 'files', 'quizzes', 'recordings'];
  const counts = {};
  for (const k of kinds) {
    const snap = await gRef.collection(k).limit(1).get();
    counts[k] = snap.empty ? 0 : 1;
  }
  const contentTotal = Object.values(counts).reduce((a, b) => a + b, 0);
  if (contentTotal > 0) throw new HttpsError('failed-precondition', 'المجموعة فيها محتوى مرفوع — الاسترداد الكامل للمجموعة الفاضية بس');
  if (Number(g.contentCount || 0) > 0) throw new HttpsError('failed-precondition', 'المجموعة فيها محتوى مسجل — الاسترداد الكامل للمجموعة الفاضية بس');
  const membersSnap = await gRef.collection('members').limit(1).get();
  if (!membersSnap.empty) throw new HttpsError('failed-precondition', 'فيه طالب انضم للمجموعة — الاسترداد الكامل للمجموعة الفاضية بس');
  if (Number(g.memberCount || 0) > 0) throw new HttpsError('failed-precondition', 'فيه طلاب مسجلين في المجموعة — الاسترداد الكامل للمجموعة الفاضية بس');

  const id = `group_${groupId}`;
  const rRef = db.collection('refundRequests').doc(id);
  const cur = await rRef.get();
  if (cur.exists && ['pending', 'refunding', 'refunded'].includes(String(cur.data()?.status || ''))) {
    throw new HttpsError('already-exists', 'فيه طلب استرداد قائم على هذا الاشتراك');
  }
  let method = '';
  let amount = round2(Number(sub.price || 0));
  try {
    const pay = (await db.collection('payments').doc(String(sub.paymentId)).get()).data() || {};
    method = String(pay.paymentMethod || pay.method || '');
    if (Number.isFinite(Number(pay.amount)) && Number(pay.amount) > 0) amount = round2(Number(pay.amount));
  } catch (_) {}

  await rRef.set({
    uid, source: 'group', refId: groupId, groupId, type: 'group_subscription',
    groupName: String(g.name || ''), paymentId: String(sub.paymentId || ''), amount,
    paymentMethod: method || 'unknown', status: 'pending',
    // لقطة الأرقام وقت الطلب (SHR-44)
    contentCountAtRequest: 0, memberCountAtRequest: 0,
    subscriptionStartAt: startMs, requestedAtMs: Date.now(),
    evidence: { contentCollections: kinds, contentNonEmpty: counts, memberCount: Number(g.memberCount || 0) },
    reason: String(request.data?.reason || '').slice(0, 500), createdAt: FV.serverTimestamp(),
  }, { merge: true });
  return { ok: true, refundId: id, amount };
});

/** الأدمن: قبول أو رفض. approve → يوقف الوصول فورًا ثم ينفّذ الاسترداد (تلقائي للمحفظة، يدوي للباقي). */
exports.adminDecideRefund = onCall(async (request) => {
  const adminUid = reqUid(request);
  if (!(await isAdminUid(adminUid))) throw new HttpsError('permission-denied', 'للأدمن فقط');
  const id = optionalId(request.data?.requestId, 'requestId');
  const approve = request.data?.approve === true;
  const reason = String(request.data?.reason || '').trim().slice(0, 300);
  const rRef = db.collection('refundRequests').doc(id);
  const r = (await rRef.get()).data();
  if (!r) throw new HttpsError('not-found', 'الطلب غير موجود');
  if (r.status !== 'pending') throw new HttpsError('failed-precondition', 'تمت معالجة هذا الطلب من قبل');
  if (!approve) {
    if (!reason) throw new HttpsError('invalid-argument', 'اكتب سبب الرفض');
    await rRef.update({ status: 'rejected', rejectionReason: reason, decidedBy: adminUid, decidedAt: FV.serverTimestamp() });
    return { ok: true, status: 'rejected' };
  }
  // 1) إيقاف الوصول فورًا (سجل الشراء يبقى محفوظًا)
  await db.collection('purchases').doc(id).set({ status: 'refunding', refundRequestedAt: FV.serverTimestamp() }, { merge: true });
  await rRef.update({ status: 'refunding', decidedBy: adminUid, decidedAt: FV.serverTimestamp() });

  // 2) مفيش استرداد تلقائي لأي محفظة: التحويل بيتم يدويًا بذات وسيلة الدفع ثم adminCompleteRefund
  // SHR-44: استرداد اشتراك المجموعة — الاشتراك يتقفل فورًا والمجموعة تتحذف عند تنفيذ التحويل
  if (String(r.source || '') === 'group' && (r.groupId || r.refId)) {
    await db.collection('groups').doc(String(r.groupId || r.refId)).set({
      status: 'refunded', 'subscription.cancelledAtMs': Date.now(), 'subscription.cancelledReason': 'group_refund_approved',
    }, { merge: true }).catch(() => {});
  }
  return { ok: true, status: 'refunding', manual: true };
});

/**
 * SHR-43: انعكاس الاسترداد على الدفترين.
 * - سطر refund_due في دفتر المستحقات (idempotent بمعرّف الطلب).
 * - السطر الأصلي في payments_ledger بيتحول refunded للأثر (مش بيتمسح) وبالتالي يخرج من إجمالي «مدفوعات خالصة».
 */
async function reflectRefund(r, requestId) {
  const amount = round2(r.amount);
  if (!(amount > 0)) return;
  try {
    await db.collection('ledgerEntries').doc(`refund_due_${requestId}`).set({
      kind: 'refund_due', source: String(r.source || 'course'), refId: String(r.courseId || r.refId || ''),
      uid: String(r.uid || ''), amount, status: 'available', method: String(r.paymentMethod || ''),
      note: `استرداد مستحق — ${String(r.courseTitle || '')}`.slice(0, 300), atMs: Date.now(), at: FV.serverTimestamp(),
    }, { merge: true });
  } catch (e) { console.error('refund_due ledger row failed', e?.message || e); }
  if (r.paymentId) {
    try {
      const q = await db.collection('payments_ledger').where('paymentId', '==', String(r.paymentId)).limit(1).get();
      if (!q.empty) await q.docs[0].ref.set({ status: 'refunded', refundedAt: FV.serverTimestamp(), refundRequestId: requestId }, { merge: true });
    } catch (e) { console.error('payments_ledger refund mark failed', e?.message || e); }
  }
  // W-12: استرداد الكورس بيعكس حصة المفهم في الدفتر (void، أو مطالبة سالبة لو اتصرفت)
  if (String(r.source || 'course') === 'course' || r.courseId) {
    try {
      await require('./course-earnings').voidCourseShare({
        paymentId: String(r.paymentId || ''), courseId: String(r.courseId || r.refId || ''),
        buyerUid: String(r.uid || ''), reason: 'course_refund',
      });
    } catch (e) { console.error('course_share void failed', e?.message || e); }
  }
}

/** الأدمن: تأكيد تنفيذ الاسترداد اليدوي (إيصال/رقم عملية) أو تسجيل فشله. data: { requestId, success, receiptUrl?, note? } */
exports.adminCompleteRefund = onCall(async (request) => {
  const adminUid = reqUid(request);
  if (!(await isAdminUid(adminUid))) throw new HttpsError('permission-denied', 'للأدمن فقط');
  const id = optionalId(request.data?.requestId, 'requestId');
  const success = request.data?.success !== false;
  const receiptUrl = String(request.data?.receiptUrl || '').trim();
  const note = String(request.data?.note || '').trim().slice(0, 300);
  const rRef = db.collection('refundRequests').doc(id);
  const r = (await rRef.get()).data();
  if (!r) throw new HttpsError('not-found', 'الطلب غير موجود');
  if (!['refunding', 'refund_failed'].includes(r.status)) throw new HttpsError('failed-precondition', 'الطلب ليس في مرحلة الاسترداد');
  if (success) {
    if (!receiptUrl && !note) throw new HttpsError('invalid-argument', 'ارفق إيصال التحويل أو اكتب رقم العملية');
    await rRef.update({ status: 'refunded', refundedAt: FV.serverTimestamp(), refundMethod: 'manual', receiptUrl, refundNote: note, refundedBy: adminUid });
    await db.collection('purchases').doc(id).set({ status: 'refunded' }, { merge: true });
    await reflectRefund(r, id);
    // SHR-44: بعد ما التحويل يتم، المجموعة بتتحذف نهائيًا
    if (String(r.source || '') === 'group' && (r.groupId || r.refId)) {
      try { await require('./groups')._purgeGroup(String(r.groupId || r.refId)); }
      catch (e) { console.error('group purge after refund failed', e?.message || e); }
    }
  } else {
    await rRef.update({ status: 'refund_failed', refundError: note || 'فشل التحويل', refundedBy: adminUid });
  }
  return { ok: true };
});
