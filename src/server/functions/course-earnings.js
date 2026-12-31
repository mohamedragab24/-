'use strict';
/**
 * W-12 — أرباح الكورسات في دفتر المستحقات.
 *
 * الحصة بتتحسب أصلًا في payments-activation (platformFee/teacherShare) وبتتخزن على
 * purchases. الملف ده بيمشيها في الدفتر بنفس دورة حياة حصة الجلسة بالظبط:
 *   محجوز (held) → متاح (available) → مصروف (paid_out)
 * والسطر الملغي بيبقى void (أو مطالبة سالبة لو الحصة اتصرفت قبل الاسترداد).
 *
 * - المصدر: `ledgerEntries` (نفس المجموعة اللي getMyLedgers و requestPayout بيقروا منها).
 * - مفيش أي حساب نسب هنا: amount = teacherShare الجاهز.
 * - مفتاح ثابت `course_share_<paymentId>` = مفيش تكرار لنفس عملية الدفع.
 * - الكتابة من السيرفر فقط (firestore.rules: allow write: if false).
 */
const admin = require('firebase-admin');
const { getLegal } = require('./legal-settings');

const db = () => admin.firestore();
const FV = () => admin.firestore.FieldValue;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const DAY = 24 * 3600 * 1000;
const COLLECTION = 'ledgerEntries';
const KIND = 'course_share';

/** معرّف ثابت لسطر حصة الكورس — نفس عملية الدفع = نفس السطر. */
const earningId = (paymentId) => `${KIND}_${String(paymentId || '').trim()}`;

/**
 * يحجز حصة المفهم بعد تأكيد دفع الكورس. idempotent على paymentId.
 * مدة الحجز من settings/legal (earningsHoldDays — نفس مدة الجلسات).
 */
async function holdCourseShare({ paymentId, courseId, instructorUid, buyerUid, amount, title, baseMs } = {}) {
  const pid = String(paymentId || '').trim();
  const cid = String(courseId || '').trim();
  const owner = String(instructorUid || '').trim();
  const value = round2(amount);
  if (!pid || !cid || !owner) return { ok: false, reason: 'missing_ids' };
  if (!(value > 0)) return { ok: false, reason: 'zero_amount' };
  if (String(buyerUid || '') === owner) return { ok: false, reason: 'self_purchase' };

  const ref = db().collection(COLLECTION).doc(earningId(pid));
  const cur = (await ref.get()).data() || {};
  const st = String(cur.status || '');
  if (['held', 'available', 'paid_out', 'void'].includes(st)) return { ok: true, already: true, status: st, releaseAtMs: Number(cur.releaseAtMs || 0) || 0 };

  const legal = await getLegal(db()).catch(() => ({}));
  const holdDays = Number(legal.earningsHoldDays || 14) || 14;
  const nowMs = Date.now();
  // baseMs = لحظة استحقاق الحصة. الافتراضي دلوقتي، والترحيل بيبعت تاريخ الشراء الحقيقي.
  const base = Number(baseMs) > 0 && Number(baseMs) <= nowMs ? Number(baseMs) : nowMs;
  const releaseAtMs = base + holdDays * DAY;
  await ref.set({
    kind: KIND,
    source: 'course',
    refId: cid,
    uid: owner,
    amount: value,
    currency: 'EGP',
    status: 'held',
    title: String(title || ''),
    paymentId: pid,
    buyerUid: String(buyerUid || ''),
    holdDays,
    heldAtMs: base,
    releaseAtMs,
    note: `حصة كورس محجوزة ${holdDays} يومًا`,
    atMs: nowMs,
    at: FV().serverTimestamp(),
  }, { merge: true });
  return { ok: true, status: 'held', releaseAtMs, ledgerId: ref.id };
}

/**
 * عكس الحصة عند استرداد الكورس.
 * - محجوزة أو متاحة → void (بتخرج من المستحقات فورًا).
 * - اتصرفت خلاص → مفيش تعديل على سطر مدفوع؛ بتتكتب مطالبة سالبة (claim) تفضل معلّقة.
 * idempotent على paymentId.
 */
async function voidCourseShare({ paymentId, courseId, buyerUid, reason = 'course_refund' } = {}) {
  let pid = String(paymentId || '').trim();
  const cid = String(courseId || '').trim();
  // لو مفيش paymentId، بنجيبه من سجل الشراء
  if (!pid && cid && buyerUid) {
    try {
      const p = (await db().collection('purchases').doc(`${String(buyerUid)}_${cid}`).get()).data() || {};
      pid = String(p.paymentId || '');
    } catch (e) { console.error('course_share void: purchase lookup failed', e?.message || e); }
  }
  if (!pid) return { ok: false, reason: 'no_payment_id' };

  const ref = db().collection(COLLECTION).doc(earningId(pid));
  const snap = await ref.get();
  if (!snap.exists) return { ok: true, already: true, status: 'missing' };
  const cur = snap.data() || {};
  const st = String(cur.status || '');
  if (st === 'void') return { ok: true, already: true, status: 'void' };

  const nowMs = Date.now();
  if (st === 'paid_out') {
    await db().collection(COLLECTION).doc(`${ref.id}_claim`).set({
      kind: 'claim',
      source: 'course',
      refId: String(cur.refId || cid),
      uid: String(cur.uid || ''),
      amount: -Math.abs(round2(cur.amount)),
      currency: 'EGP',
      status: 'available',
      title: String(cur.title || ''),
      paymentId: pid,
      note: `مطالبة استرداد كورس بعد صرف الحصة — ${reason}`.slice(0, 300),
      atMs: nowMs,
      at: FV().serverTimestamp(),
    }, { merge: true });
    return { ok: true, status: 'claimed' };
  }

  await ref.set({
    status: 'void',
    voidedAtMs: nowMs,
    voidReason: String(reason),
    note: `حصة ملغاة — ${reason}`.slice(0, 300),
  }, { merge: true });
  return { ok: true, status: 'void' };
}

/**
 * تحرير الحصص اللي عدّت مدة الحجز (بيستدعيها الـcron).
 * بيقرا بفلتر واحد (kind) عشان ما يحتاجش composite index.
 */
async function releaseDueCourseEarnings(limit = 500) {
  const now = Date.now();
  const snap = await db().collection(COLLECTION).where('kind', '==', KIND).limit(limit).get();
  let released = 0;
  let checked = 0;
  for (const d of snap.docs) {
    const r = d.data() || {};
    checked++;
    if (String(r.status || '') !== 'held') continue;
    const releaseAt = Number(r.releaseAtMs || 0);
    if (!releaseAt || now < releaseAt) continue;
    await d.ref.set({ status: 'available', releasedAtMs: now, releaseReason: 'hold_period_ended' }, { merge: true });
    released++;
  }
  return { released, checked };
}

module.exports = { holdCourseShare, voidCourseShare, releaseDueCourseEarnings, earningId };
