/**
 * SHR-07 · SHR-09 — حصة المفهم المحجوزة، والعدول قبل بدء الجلسة.
 *
 * SHR-07: المستفهم يدفع السعر المعلن فقط (studentPct = 0 — النسب من settings/legal، ومفيش أي رسوم عليه).
 *   حصة المفهم (80% افتراضيًا من settings/legal) ما بتتحولش رصيد فورًا: بتتحول «محجوزة» (held) وتظهر
 *   في المستحقات المحجوزة مش المتاحة. بتتحرر متاحة بعد ended_at + earningsHoldDays (14 يومًا افتراضيًا)
 *   من غير شكوى. لو فيه شكوى مفتوحة: تفضل محجوزة لحد القرار بسقف earningsHoldMaxDaysWithComplaint (35 يومًا)
 *   من ended_at، وبعد السقف بتتحرر تلقائيًا بسبب complaint_cap_35d. قرار breach ⇒ الحصة صفر وترجع للمستفهم.
 *   مفيش صرف مباشر من completeIstifham.
 * SHR-09: cancelIstifham({ requestId, by }) — المستفهم قبل البدء: رد كامل بنفس الوسيلة خلال 7 أيام من
 *   التعاقد، وإلغاء الحجز، وإلغاء غياب المفهم. لو الجلسة بدأت: الإلغاء بيبقى من مسار الشكوى.
 */
const { onCall, HttpsError } = require('./shim').https;
const { optionalId } = require('./validate-id');
const { db, FV, DAY, HOUR, round2, toMs, isAdminUid, notifyUser, addLedgerEntry, legal, sessionEndedAtMs, alertAdmins } = require('./session-shared');

const reqUid = (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  return uid;
};

const earningId = (refId) => `s_${String(refId || '').trim()}`;

/** SHR-07: الحصة بتتسجل محجوزة (مش رصيد مخزّن) عند إكمال الجلسة. */
async function holdEarning({ requestId, mufhemId, amount, title }) {
  const cfg = await legal();
  const holdDays = Number(cfg.earningsHoldDays || 14) || 14;
  const capDays = Number(cfg.earningsHoldMaxDaysWithComplaint || 35) || 35;
  const endedAt = await sessionEndedAtMs({ requestId });
  const base = endedAt || Date.now();
  const value = round2(amount);
  const ref = db.collection('sessionEarnings').doc(earningId(requestId));
  const cur = (await ref.get()).data() || {};
  if (['available', 'void'].includes(String(cur.status))) return { ok: true, already: true, status: cur.status };
  await ref.set({
    earningId: earningId(requestId), requestId, uid: String(mufhemId || ''), source: 'session', title: String(title || ''),
    amount: value, status: 'held', heldAtMs: Date.now(), endedAtMs: endedAt || 0,
    releaseAtMs: base + holdDays * DAY, capAtMs: base + capDays * DAY,
    holdDays, capDays,
  }, { merge: true });
  if (!cur.ledgerId) {
    const ledgerId = await addLedgerEntry({ kind: 'earning_hold', source: 'session', refId: requestId, uid: mufhemId, amount: value, status: 'pending', note: `حصة محجوزة ${holdDays} يومًا` });
    await ref.set({ ledgerId }, { merge: true });
  }
  return { ok: true, status: 'held', releaseAtMs: base + holdDays * DAY };
}

/** يحرر الحصة كمستحقة (proper أو انتهاء الحجز). */
async function releaseEarning(refId, reason = 'hold_period_ended') {
  const ref = db.collection('sessionEarnings').doc(earningId(refId));
  const cur = (await ref.get()).data();
  if (!cur) return '';
  if (String(cur.status) !== 'held') return '';
  await ref.set({ status: 'available', releasedAtMs: Date.now(), releaseReason: reason }, { merge: true });
  await addLedgerEntry({ kind: 'earning_release', source: 'session', refId: String(refId), uid: cur.uid, amount: cur.amount, status: 'available', note: reason });
  return ref.id;
}

/** يلغي الحصة (قرار breach) — ترجع للمستفهم وتبقى صفر للمفهم. */
/** SHR-17: استرداد عيب بعد ما الحصة اتحولت — مطالبة سالبة على المفهم. */
async function claimEarning({ uid, amount, refId, source = 'session', reason = 'defect_after_release' }) {
  const value = round2(amount);
  if (!(value > 0)) throw new HttpsError('invalid-argument', 'مبلغ المطالبة غير صحيح');
  const id = await addLedgerEntry({ kind: 'claim', source, refId, uid, amount: -value, status: 'available', note: reason });
  return id;
}
exports._claimEarning = claimEarning;

/** المستحقات: يعلم سطر paid_out عند الصرف. */
async function markEarningPaidOut(ledgerId, payoutId) {
  if (!ledgerId) return;
  await db.collection('ledgerEntries').doc(String(ledgerId)).set({ status: 'paid_out', payoutId: String(payoutId || ''), paidOutAtMs: Date.now() }, { merge: true });
}
exports._markEarningPaidOut = markEarningPaidOut;

async function voidEarning(refId, reason = 'complaint_breach', complaintId = '') {
  const ref = db.collection('sessionEarnings').doc(earningId(refId));
  const cur = (await ref.get()).data();
  if (!cur) return '';
  if (String(cur.status) === 'void') return ref.id;
  await ref.set({ status: 'void', voidedAtMs: Date.now(), voidReason: reason, complaintId: String(complaintId || '') }, { merge: true });
  await addLedgerEntry({ kind: 'earning_void', source: 'session', refId: String(refId), uid: cur.uid, amount: 0, status: 'void', note: reason, complaintId });
  return ref.id;
}

exports._holdEarning = holdEarning;
exports._releaseEarning = releaseEarning;
exports._voidEarning = voidEarning;

/** SHR-07: الحصة بتتحول محجوزة بدل الصرف المباشر. */
exports.completeIstifham = onCall(async (request) => {
  const uid = reqUid(request);
  const requestId = optionalId(request.data?.requestId, 'requestId');
  const ref = db.collection('istifhams').doc(requestId);
  const r = (await ref.get()).data();
  if (!r) throw new HttpsError('not-found', 'الاستفهام غير موجود');
  if (r.mustafhemId !== uid && !(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'غير مسموح');
  if (r.status !== 'paid') throw new HttpsError('failed-precondition', 'لا يمكن إكمال هذا الطلب');
  if (r.escrowReleased === true) throw new HttpsError('failed-precondition', 'تم احتساب حصة هذه الجلسة من قبل');
  const share = round2(r.mufhemShare);
  await ref.set({ status: 'completed', escrowReleased: true, completedAtMs: Date.now(), completedAt: new Date().toISOString() }, { merge: true });
  const held = await holdEarning({ requestId, mufhemId: r.mufhemId, amount: share, title: r.title });
  return { ok: true, held: held.status || 'held', amount: share };
});

/** يستدعيها الـcron: يحرر الحصص المستحقة، ويحرر بسقف الـ35 يومًا لو الشكوى معلقة. */
async function releaseDueEarnings() {
  const now = Date.now();
  const snap = await db.collection('sessionEarnings').where('status', '==', 'held').limit(1000).get();
  let released = 0; let capped = 0;
  for (const d of snap.docs) {
    const e = d.data() || {};
    if (e.releaseAtMs && now >= Number(e.releaseAtMs)) {
      const openComplaint = await db.collection('sessionComplaints').where('requestId', '==', String(e.requestId || '')).where('status', '==', 'open').limit(1).get().catch(() => null);
      if (openComplaint && !openComplaint.empty) {
        if (e.capAtMs && now >= Number(e.capAtMs)) {
          await releaseEarning(e.requestId, 'complaint_cap_35d');
          await d.ref.set({ complaintId: openComplaint.docs[0].id }, { merge: true });
          capped++;
        }
        continue;
      }
      await releaseEarning(e.requestId, 'hold_period_ended');
      released++;
    }
  }
  return { released, capped, checked: snap.size };
}
exports._releaseDueEarnings = releaseDueEarnings;

/** المستحقات المعروضة للمفهم: محجوزة ومتاحة منفصلين (SHR-43). */
exports.getMyEarnings = onCall(async (request) => {
  const uid = reqUid(request);
  const snap = await db.collection('sessionEarnings').where('uid', '==', uid).limit(500).get();
  let held = 0; let available = 0;
  for (const d of snap.docs) {
    const e = d.data() || {};
    if (e.status === 'held') held += Number(e.amount || 0);
    if (e.status === 'available') available += Number(e.amount || 0);
  }
  return { ok: true, held: round2(held), available: round2(available) };
});

/**
 * SHR-09: العدول قبل بدء الجلسة وإلغاء المفهم.
 * data: { requestId, choice?: 'refund' | 'replacement' }
 */
exports.cancelIstifham = onCall(async (request) => {
  const uid = reqUid(request);
  const requestId = optionalId(request.data?.requestId, 'requestId');
  const ref = db.collection('istifhams').doc(requestId);
  const r = (await ref.get()).data();
  if (!r) throw new HttpsError('not-found', 'الاستفهام غير موجود');
  const isStudent = r.mustafhemId === uid;
  const isMufhem = r.mufhemId === uid;
  if (!isStudent && !isMufhem && !(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'غير مسموح');
  if (r.status === 'cancelled') return { ok: true, already: true, status: 'cancelled' };
  if (r.recordingStartedAtMs || r.recordingStopped) throw new HttpsError('failed-precondition', 'الجلسة بدأت — الإلغاء بقى من مسار الشكوى', { path: 'sessionComplaint' });

  const cfg = await legal();
  const contractDays = 7; // SHR-09: رد كامل خلال 7 أيام من التعاقد
  const startMs = toMs(r.meetingTime) || Number(r.meetingTimeMs || 0);
  const started = startMs && Date.now() >= startMs;
  const choice = request.data?.choice === 'replacement' ? 'replacement' : 'refund';
  // SHR-09: بعد 7 أيام من التعاقد الرد الكامل بيتحول لصفر (المسار الإداري)
  const contractMs = toMs(r.createdAt) || Number(r.createdAtMs || 0) || Number(r.paidAtMs || 0);
  const contractExpired = !!contractMs && Date.now() - contractMs > contractDays * DAY;

  // غياب المفهم: بعد 10 دقائق من الموعد بيحق للمستفهم يختار رد كامل أو جلسة بديلة على حساب المفهم
  const mufhemAbsent = !!startMs && Date.now() >= startMs + 10 * 60 * 1000 && !r.meetingJoins?.mufhem;

  await ref.set({
    status: 'cancelled', cancelledAtMs: Date.now(), cancelledBy: uid,
    cancelledBySide: isStudent ? 'mustafhem' : isMufhem ? 'mufhem' : 'admin',
    cancelChoice: choice, mufhemAbsent, contractWindowDays: contractDays,
    ...(mufhemAbsent ? { mufhemAbsenceRecorded: true } : {}),
  }, { merge: true });

  let refundId = '';
  // SHR-09: بعد نافذة العدول (7 أيام) الرد الكامل = صفر، والبند يتحول لمراجعة إدارية
  const adminReview = contractExpired && !mufhemAbsent;
  if (choice === 'refund' || isMufhem || mufhemAbsent === false) {
    const full = round2(Number(r.amountPaid || r.amount || 0));
    const amount = adminReview ? 0 : full;
    if (adminReview) {
      await ref.set({ contractExpired: true, refundAmount: 0, refundNeedsAdminReview: true, contractExpiredAtMs: Date.now() }, { merge: true });
      try { await alertAdmins('contract_window_expired', 'عدول بعد نافذة الـ7 أيام', 'طلب إلغاء بعد انتهاء نافذة العدول — الرد الكامل اتحول لصفر للمراجعة الإدارية.', { requestId }); } catch (_) {}
    }
    if (amount > 0) {
      const out = await require('./refund-core')._refund({
        source: 'session', refId: requestId, uid: r.mustafhemId, amount,
        reason: `عدول قبل بدء الجلسة (${isStudent ? 'المستفهم' : isMufhem ? 'المفهم' : 'الإدارة'})`, requestedBy: uid,
      });
      refundId = out.refundId;
    }
    await voidEarning(requestId, 'cancelled', '');
  } else {
    // جلسة بديلة على حساب المفهم: الحصة تتحول صفر ولا رد مالي، والمستفهم ياخد جلسة بديلة
    await ref.set({ replacementSession: true, replacementAtMufhemExpense: true }, { merge: true });
    await voidEarning(requestId, 'replacement_session', '');
  }
  await Promise.all([r.mustafhemId, r.mufhemId].filter(Boolean).map((u) => notifyUser(u, 'تم إلغاء الجلسة', `أُلغيت جلسة «${r.title || ''}» بواسطة ${isStudent ? 'المستفهم' : isMufhem ? 'المفهم' : 'الإدارة'}. ${choice === 'replacement' ? 'اتفقت جلسة بديلة على حساب المفهم.' : 'تم تنفيذ الاسترداد بنفس وسيلة الدفع.'}`, { type: 'session_cancelled', requestId })));
  return { ok: true, status: 'cancelled', refundId, choice, mufhemAbsent };
});

/** المستفهم يختار بين الرد الكامل والجلسة البديلة (SHR-09) — الاختيار يتسجل. */
exports.chooseCancellationOption = onCall(async (request) => {
  const uid = reqUid(request);
  const requestId = optionalId(request.data?.requestId, 'requestId');
  const choice = request.data?.choice === 'replacement' ? 'replacement' : 'refund';
  const ref = db.collection('istifhams').doc(requestId);
  const r = (await ref.get()).data();
  if (!r) throw new HttpsError('not-found', 'الاستفهام غير موجود');
  if (r.mustafhemId !== uid) throw new HttpsError('permission-denied', 'الاختيار للمستفهم فقط');
  if (!r.mufhemAbsent) throw new HttpsError('failed-precondition', 'الاختيار متاح في حالة غياب المفهم فقط');
  await ref.set({ cancelChoice: choice, cancelChoiceAtMs: Date.now() }, { merge: true });
  return { ok: true, choice };
});
