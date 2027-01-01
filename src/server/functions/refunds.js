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

// [dedupe ٢ يناير] requestCourseRefund اتشال — التعريف الشغال في refund-policy.js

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

// [dedupe ٢ يناير] adminDecideRefund اتشال — التعريف الشغال في refund-core.js
// [dedupe ٢ يناير] adminCompleteRefund اتشال — التعريف الشغال في refund-core.js