/**
 * SHR-04 (نافذة 24 ساعة) · SHR-05 · SHR-06 · SHR-10 — الشكاوى على الجلسات.
 *
 *  SHR-05: fileSessionComplaint يقبل requestId أو (groupId + sessionId) + نوع + نص، ويحدد النافذة حسب النوع،
 *          ويرجّع رقم مرجعي وحالة open. متاح من داخل الجلسة ومن صفحة الدعم (نفس الدالة).
 *  SHR-10: نوع الشكوى إجباري: quality (24 ساعة) / absence (24 ساعة) / technical (30 يومًا من ended_at).
 *          technical وabsence بيردّوا المبلغ كامل بنفس الوسيلة خلال 7 أيام بدون أي تكلفة على المستفهم،
 *          ومفيش استثناء ولا تمديد للنوافذ.
 *  SHR-06: adminDecideComplaint({ complaintId, outcome: breach|proper, reason, evidenceRef }) — قرار ملزم:
 *          breach ⇒ استرداد كامل + إلغاء حصة المفهم (صفر)، proper ⇒ حصة المفهم تتحرر كمستحق.
 *          القرار يتسجل في complaintDecisions (سجل غير قابل للتعديل) ويتنبه الطرفين بنص القرار.
 */
const { onCall, HttpsError } = require('./shim').https;
const { optionalId } = require('./validate-id');
const { db, FV, DAY, HOUR, round2, toMs, isAdminUid, notifyUser, legal, sessionEndedAtMs } = require('./session-shared');

const TYPES = ['quality', 'absence', 'technical'];
// SHR-10: الغياب نافذته 30 يوم زي technical، والجودة 24 ساعة
const WINDOW_HOURS = { quality: 24 };
const WINDOW_DAYS = { technical: 30, absence: 30 };

const reqUid = (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  return uid;
};
const refNumber = () => `SC-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

/** نافذة الشكوى حسب النوع، مع مدد الإعدادات القانونية كسقف أدنى للتوثيق. */
async function windowFor(type) {
  const cfg = await legal();
  if (type === 'technical') return (WINDOW_DAYS.technical) * DAY;
  if (type === 'absence') return (WINDOW_DAYS.absence || 30) * DAY;
  return (Number(cfg.sessionComplaintWindowHours || 24) || WINDOW_HOURS[type] || 24) * HOUR;
}

/** SHR-05 + SHR-10: تقديم شكوى. data: { requestId? | groupId+sessionId, type, text } */
exports.fileSessionComplaint = onCall(async (request) => {
  const uid = reqUid(request);
  const requestId = optionalId(request.data?.requestId, 'requestId');
  const groupId = optionalId(request.data?.groupId, 'groupId');
  const sessionId = optionalId(request.data?.sessionId, 'sessionId');
  const type = String(request.data?.type || '').trim();
  const text = String(request.data?.text || '').trim().slice(0, 800);
  if (!TYPES.includes(type)) throw new HttpsError('invalid-argument', 'نوع الشكوى مطلوب: quality أو absence أو technical');
  if (!text) throw new HttpsError('invalid-argument', 'اكتب تفاصيل الشكوى');
  if (!requestId && !(groupId && sessionId)) throw new HttpsError('invalid-argument', 'الجلسة غير محددة');

  let participants = [];
  let title = '';
  if (requestId) {
    const r = (await db.collection('istifhams').doc(requestId).get()).data();
    if (!r) throw new HttpsError('not-found', 'الجلسة غير موجودة');
    participants = [r.mustafhemId, r.mufhemId].filter(Boolean);
    title = String(r.title || '');
    if (!participants.includes(uid) && !(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'لست من أطراف هذه الجلسة');
  } else {
    const g = (await db.collection('groups').doc(groupId).get()).data();
    if (!g) throw new HttpsError('not-found', 'المجموعة غير موجودة');
    const m = (await db.collection('groups').doc(groupId).collection('members').doc(uid).get()).data();
    if (!m && g.ownerUid !== uid && !(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'لست عضوًا في هذه المجموعة');
    participants = [uid, g.ownerUid].filter(Boolean);
    title = String((await db.collection('sessions_archive').doc(`${groupId}_${sessionId}`).get()).data()?.title || 'جلسة مجموعة');
  }

  const endedAt = await sessionEndedAtMs({ requestId, sessionId, groupId });
  if (!endedAt) throw new HttpsError('failed-precondition', 'الجلسة لم تنتهِ بعد، الشكوى تُقدَّم بعد انتهاء الجلسة');
  const span = await windowFor(type);
  const windowEndsAt = endedAt + span;
  if (Date.now() > windowEndsAt) {
    const label = type === 'technical' ? '30 يومًا' : '24 ساعة';
    throw new HttpsError('deadline-exceeded', `انتهت مدة الشكوى (${label} من انتهاء الجلسة)`, { type, windowEndsAt });
  }

  const reference = refNumber();
  const doc = {
    referenceNumber: reference, requestId: requestId || '', groupId: groupId || '', sessionId: sessionId || '',
    title, type, text, complaintBy: uid, participants,
    mustafhemId: requestId ? participants[0] || '' : '', mufhemId: requestId ? participants[1] || '' : '',
    endedAtMs: endedAt, windowEndsAt, windowMs: span,
    status: 'open', outcome: '', createdAt: FV.serverTimestamp(), createdAtMs: Date.now(),
  };
  const ref = await db.collection('sessionComplaints').add(doc);
  if (requestId) await db.collection('sessionRecordings').doc(requestId).set({ complaint: true, complaintId: ref.id, complaintReference: reference, complaintType: type, complaintText: text }, { merge: true });
  // SHR-10: absence/technical مسار تلقائي — رد كامل بنفس الوسيلة بدون تكلفة، من غير مراجعة
  if (type === 'absence' || type === 'technical') {
    const { _refund } = require('./refund-core');
    const amount = requestId ? round2((await db.collection('istifhams').doc(requestId).get()).data()?.amountPaid) : 0;
    if (amount > 0) {
      const out = await _refund({ source: 'session', refId: requestId, uid: participants[0] || '', amount, reason: `شكوى ${type === 'absence' ? 'غياب المفهم' : 'عطل تقني'} — استرداد كامل`, complaintId: ref.id, requestedBy: uid });
      await ref.set({ status: 'auto_approved', outcome: 'breach', refundId: out.refundId, decidedAtMs: Date.now(), decisionNote: 'استرداد كامل تلقائي (SHR-10)' }, { merge: true });
      await require('./session-money')._voidEarning(requestId, 'complaint_breach', ref.id);
      return { ok: true, referenceNumber: reference, status: 'auto_approved', type, windowEndsAt, refundId: out.refundId };
    }
  }
  return { ok: true, referenceNumber: reference, status: 'open', type, windowEndsAt };
});

/** الأدمن: قرار المراجعة (SHR-06). data: { complaintId, outcome: breach|proper, reason, evidenceRef } */
exports.adminDecideComplaint = onCall(async (request) => {
  const uid = reqUid(request);
  if (!(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'للأدمن فقط');
  const complaintId = optionalId(request.data?.complaintId, 'complaintId');
  const outcome = String(request.data?.outcome || '').trim();
  const reason = String(request.data?.reason || '').trim().slice(0, 500);
  const evidenceRef = String(request.data?.evidenceRef || '').trim().slice(0, 300);
  if (!['breach', 'proper'].includes(outcome)) throw new HttpsError('invalid-argument', 'القرار لازم يكون breach أو proper');
  if (!reason) throw new HttpsError('invalid-argument', 'اكتب سبب القرار');
  const ref = db.collection('sessionComplaints').doc(complaintId);
  const c = (await ref.get()).data();
  if (!c) throw new HttpsError('not-found', 'الشكوى غير موجودة');
  if (['decided_breach', 'decided_proper', 'auto_approved'].includes(String(c.status))) throw new HttpsError('failed-precondition', 'تم البت في هذه الشكوى من قبل');

  let refundId = '';
  let payoutId = '';
  if (outcome === 'breach') {
    if (c.requestId) {
      const s = (await db.collection('istifhams').doc(c.requestId).get()).data() || {};
      const amount = round2(Number(s.amountPaid || s.amount || 0));
      if (amount > 0) {
        const out = await require('./refund-core')._refund({ source: 'session', refId: c.requestId, uid: c.mustafhemId || '', amount, reason: `قرار شكوى (${c.referenceNumber}): ${reason}`, complaintId, requestedBy: uid });
        refundId = out.refundId;
      }
    }
    payoutId = await require('./session-money')._voidEarning(c.requestId || c.sessionId, 'complaint_breach', complaintId);
  } else {
    payoutId = await require('./session-money')._releaseEarning(c.requestId || c.sessionId, 'complaint_proper');
  }

  const decision = {
    complaintId, referenceNumber: c.referenceNumber || '', outcome, reason, evidenceRef,
    decidedBy: uid, decidedAt: FV.serverTimestamp(), decidedAtMs: Date.now(), refundId, payoutId,
    requestId: c.requestId || '', sessionId: c.sessionId || '', groupId: c.groupId || '',
  };
  // سجل غير قابل للتعديل: مستند جديد لكل قرار (مفيش update عليه)
  const dRef = await db.collection('complaintDecisions').add(decision);
  await ref.set({ status: outcome === 'breach' ? 'decided_breach' : 'decided_proper', outcome, reason, evidenceRef, decisionId: dRef.id, refundId, payoutId, decidedBy: uid, decidedAt: FV.serverTimestamp(), decidedAtMs: Date.now() }, { merge: true });
  if (c.requestId) await db.collection('sessionRecordings').doc(c.requestId).set({ complaint: false, decision: outcome }, { merge: true });

  const body = outcome === 'breach'
    ? `قرار الشكوى ${c.referenceNumber}: ثبوت المخالفة. تم استرداد مبلغ الجلسة كاملًا بنفس وسيلة الدفع، وأُلغيت حصة المفهم. السبب: ${reason}`
    : `قرار الشكوى ${c.referenceNumber}: لا مخالفة. حصة المفهم تُصرف مستحقة، ولا تغيير على المستفهم. السبب: ${reason}`;
  await Promise.all([...(c.participants || []), c.complaintBy].filter(Boolean).map((u) => notifyUser(u, 'قرار الشكوى', body, { type: 'complaint_decision', complaintId, requestId: c.requestId || '' })));
  return { ok: true, status: outcome === 'breach' ? 'decided_breach' : 'decided_proper', refundId, payoutId, decisionId: dRef.id };
});

/** SHR-05: شكاوى المستخدم مع رقمها المرجعي وحالتها (صفحة الدعم + داخل الجلسة). */
exports.getMyComplaints = onCall(async (request) => {
  const uid = reqUid(request);
  const snap = await db.collection('sessionComplaints').where('complaintBy', '==', uid).limit(100).get();
  const rows = snap.docs.map((d) => {
    const c = d.data() || {};
    return { complaintId: d.id, referenceNumber: c.referenceNumber, type: c.type, status: c.status, outcome: c.outcome || '', title: c.title || '', requestId: c.requestId || '', createdAtMs: Number(c.createdAtMs || 0), windowEndsAt: Number(c.windowEndsAt || 0) };
  }).sort((a, b) => b.createdAtMs - a.createdAtMs);
  return { ok: true, rows };
});

/** الأدمن: قائمة الشكاوى المفتوحة (لوحة المراجعة). */
/** WEB-09: قائمة الشكاوى للإدارة بفلاتر الحالة والنوع والتاريخ. data: { status?, type?, fromMs?, toMs?, limit? } */
exports.adminListComplaints = onCall(async (request) => {
  const uid = reqUid(request);
  if (!(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'للأدمن فقط');
  const status = String(request.data?.status || '').trim();
  const type = String(request.data?.type || '').trim();
  const fromMs = Number(request.data?.fromMs || 0);
  const toMs = Number(request.data?.toMs || 0);
  const rawLimit = Number(request.data?.limit || 200);
  const max = Math.min(Math.max(Number.isFinite(rawLimit) ? Math.floor(rawLimit) : 200, 1), 300);
  let q = db.collection('sessionComplaints');
  if (status) q = q.where('status', '==', status);
  if (type) q = q.where('type', '==', type);
  const snap = await q.limit(300).get();
  const rows = snap.docs
    .map((d) => ({ complaintId: d.id, ...(d.data() || {}) }))
    .filter((c) => {
      const at = Number(c.createdAtMs || 0);
      if (fromMs && at < fromMs) return false;
      if (toMs && at > toMs) return false;
      return true;
    })
    .sort((a, b) => Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0))
    .slice(0, max);
  return { ok: true, rows, total: snap.size };
});

/**
 * SHR-06: مسار «إنهاء الرد» القديم اتشال. أي شكوى بتتقفل بقرار (breach|proper) بس،
 * عشان التسجيل ما يتقصّرش عمره ولا شكوى تتقفل من غير قرار مكتوب.
 */
exports.adminResolveSessionComplaint = onCall(async () => {
  throw new HttpsError('failed-precondition', 'إنهاء الرد اتشال. استخدم adminDecideComplaint بقرار breach أو proper وسبب مكتوب.');
});
