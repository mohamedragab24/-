'use strict';
/**
 * W-12 — ترحيل مستحقات الكورسات القديمة إلى دفتر المستحقات.
 *
 * الافتراضي **dry-run**: قراءة فقط، مفيش أي كتابة.
 * الكتابة بتحصل بس مع --apply وبتكون idempotent (نفس معرّف السطر course_share_<paymentId>).
 *
 * التشغيل:
 *   FIREBASE_SERVICE_ACCOUNT='<json>' node scripts/course-earnings-backfill.js
 *   FIREBASE_SERVICE_ACCOUNT='<json>' node scripts/course-earnings-backfill.js --apply
 *
 * الأرقام كلها من قاعدة البيانات نفسها، والنِسَب من settings/legal (مفيش رقم ثابت هنا).
 */
const admin = require('firebase-admin');

const APPLY = process.argv.includes('--apply');
const JSON_OUT = process.argv.includes('--json');
const DAY = 24 * 3600 * 1000;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const COLLECTION = 'ledgerEntries';
const KIND = 'course_share';
const earningId = (paymentId) => `${KIND}_${String(paymentId || '').trim()}`;

function initAdmin() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT || process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!raw) {
    console.error('FIREBASE_SERVICE_ACCOUNT / FIREBASE_SERVICE_ACCOUNT_JSON مش موجود في البيئة');
    process.exit(2);
  }
  const creds = JSON.parse(raw);
  admin.initializeApp({ credential: admin.credential.cert(creds), projectId: creds.project_id });
  return admin.firestore();
}

const toMs = (v) => {
  if (!v) return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'object' && typeof v.toMillis === 'function') return v.toMillis();
  if (typeof v === 'object' && typeof v.seconds === 'number') return v.seconds * 1000;
  if (typeof v === 'string' && !Number.isNaN(Date.parse(v))) return Date.parse(v);
  return 0;
};

async function readAll(db, coll, limit = 5000) {
  const snap = await db.collection(coll).limit(limit).get();
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
}

async function main() {
  const db = initAdmin();
  const legal = (await db.collection('settings').doc('legal').get()).data() || {};
  const holdDays = Number(legal.earningsHoldDays || 14) || 14;
  const coursePct = Number(legal.coursePlatformPercent || 15);

  const [purchases, payments, courses, ledgerRows] = await Promise.all([
    readAll(db, 'purchases'),
    readAll(db, 'payments'),
    readAll(db, 'courses'),
    readAll(db, COLLECTION),
  ]);

  const paymentById = new Map(payments.map((p) => [String(p.id), p]));
  const courseById = new Map(courses.map((c) => [String(c.id), c]));
  const existingShares = new Map();
  for (const row of ledgerRows) {
    if (String(row.kind) !== KIND) continue;
    existingShares.set(String(row.paymentId || row.id), row);
  }

  const now = Date.now();
  const out = {
    mode: APPLY ? 'apply' : 'dry-run',
    generatedAtMs: now,
    settings: { holdDays, coursePlatformPercent: coursePct },
    totals: {
      purchases: purchases.length,
      completed: 0,
      refundedOrRefunding: 0,
      otherStatus: 0,
      coursePaymentsConfirmed: 0,
    },
    toWrite: {
      rows: 0,
      totalShare: 0,
      distinctInstructors: 0,
      alreadyWritten: 0,
      skipped: { selfPurchase: 0, zeroShare: 0, noInstructor: 0, notCompleted: 0, noPaymentId: 0 },
    },
    holdSplit: { held: 0, available: 0, unknownBase: 0 },
    missingStoredShare: { rows: 0, computedTotal: 0 },
    perInstructor: [],
  };

  const perInstructor = new Map();
  const toWrite = [];

  for (const p of purchases) {
    const status = String(p.status || '');
    if (status === 'completed') out.totals.completed++;
    else if (status === 'refunded' || status === 'refunding') out.totals.refundedOrRefunding++;
    else out.totals.otherStatus++;

    const payment = paymentById.get(String(p.paymentId || ''));
    if (payment && ['completed', 'paid'].includes(String(payment.status || ''))) out.totals.coursePaymentsConfirmed++;

    if (status !== 'completed') { out.toWrite.skipped.notCompleted++; continue; }
    const pid = String(p.paymentId || '');
    if (!pid) { out.toWrite.skipped.noPaymentId++; continue; }

    const course = courseById.get(String(p.courseId || ''));
    const instructor = String((course && (course.instructorId || course.ownerUid)) || '');
    if (!instructor) { out.toWrite.skipped.noInstructor++; continue; }
    if (instructor === String(p.uid || '')) { out.toWrite.skipped.selfPurchase++; continue; }

    let share = round2(p.teacherShare);
    if (!(share > 0)) {
      // شراكات قديمة قبل ما الحصة تتخزن: بتتحسب من المدفوع بنفس نسبة settings/legal
      const paid = round2(p.amountPaid != null ? p.amountPaid : (payment ? payment.amount : 0));
      share = round2(paid - round2(paid * coursePct / 100));
      if (share > 0) {
        out.missingStoredShare.rows++;
        out.missingStoredShare.computedTotal = round2(out.missingStoredShare.computedTotal + share);
      }
    }
    if (!(share > 0)) { out.toWrite.skipped.zeroShare++; continue; }

    if (existingShares.has(pid)) { out.toWrite.alreadyWritten++; continue; }

    const baseMs = toMs(p.purchasedAt) || Number(p.purchasedAtMs || 0) || toMs(payment && payment.paidAt) || Number((payment && payment.paidAtMs) || 0);
    const releaseAtMs = baseMs ? baseMs + holdDays * DAY : 0;
    if (!baseMs) out.holdSplit.unknownBase++;
    else if (now >= releaseAtMs) out.holdSplit.available++;
    else out.holdSplit.held++;

    out.toWrite.rows++;
    out.toWrite.totalShare = round2(out.toWrite.totalShare + share);
    const agg = perInstructor.get(instructor) || { uid: instructor, rows: 0, total: 0 };
    agg.rows++;
    agg.total = round2(agg.total + share);
    perInstructor.set(instructor, agg);

    toWrite.push({
      paymentId: pid, courseId: String(p.courseId || ''), buyerUid: String(p.uid || ''),
      instructorUid: instructor, amount: share, baseMs, releaseAtMs,
      title: String((course && course.title) || ''), storedShare: p.teacherShare != null,
    });
  }

  out.toWrite.distinctInstructors = perInstructor.size;
  out.perInstructor = [...perInstructor.values()].sort((a, b) => b.total - a.total).slice(0, 20);

  if (APPLY) {
    let written = 0; let failed = 0;
    for (const row of toWrite) {
      try {
        // eslint-disable-next-line global-require, import/no-dynamic-require
        const { holdCourseShare } = require('../src/server/functions/course-earnings');
        const res = await holdCourseShare({
          paymentId: row.paymentId, courseId: row.courseId, instructorUid: row.instructorUid,
          buyerUid: row.buyerUid, amount: row.amount, title: row.title, baseMs: row.baseMs || undefined,
        });
        if (res && res.ok) written++; else failed++;
      } catch (e) {
        failed++;
        console.error('write failed', row.paymentId, e?.message || e);
      }
    }
    out.written = written;
    out.failed = failed;
  }

  if (JSON_OUT) console.log(JSON.stringify(out, null, 2));
  else {
    console.log(`الوضع: ${out.mode}`);
    console.log(`مدة الحجز: ${holdDays} يوم · نسبة المنصة في الكورس: ${coursePct}%`);
    console.log(`كل سجلات الشراء: ${out.totals.purchases} · مكتملة: ${out.totals.completed} · مستردة/جاري استردادها: ${out.totals.refundedOrRefunding} · حالات تانية: ${out.totals.otherStatus}`);
    console.log(`عمليات دفع كورس مؤكدة: ${out.totals.coursePaymentsConfirmed}`);
    console.log(`سطور هتتكتب: ${out.toWrite.rows} · إجمالي الحصص: ${out.toWrite.totalShare} · مفهمين مختلفين: ${out.toWrite.distinctInstructors}`);
    console.log(`محجوزة دلوقتي: ${out.holdSplit.held} · هتطلع متاحة على طول: ${out.holdSplit.available} · تاريخ شراء مش معروف: ${out.holdSplit.unknownBase}`);
    console.log(`متخطّاة: مكتوبة قبل كده ${out.toWrite.alreadyWritten} · شراء المفهم لكورسه ${out.toWrite.skipped.selfPurchase} · حصة صفر ${out.toWrite.skipped.zeroShare} · مفيش مفهم ${out.toWrite.skipped.noInstructor} · مش مكتملة ${out.toWrite.skipped.notCompleted} · بدون paymentId ${out.toWrite.skipped.noPaymentId}`);
    console.log(`حصص مش مخزّنة (هتتحسب من المدفوع): ${out.missingStoredShare.rows} بإجمالي ${out.missingStoredShare.computedTotal}`);
    if (out.perInstructor.length) {
      console.log('أعلى المفهمين:');
      for (const r of out.perInstructor) console.log(`  ${r.uid}: ${r.rows} سطر · ${r.total} جنيه`);
    }
    if (APPLY) console.log(`اتكتب: ${out.written} · فشل: ${out.failed}`);
    else console.log('dry-run — مفيش أي كتابة. للتنفيذ: --apply');
  }
}

main().catch((e) => { console.error(e?.message || e); process.exit(1); });
