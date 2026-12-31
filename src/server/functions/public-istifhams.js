/**
 * SHR-03 — قراءة الاستفهامات المفتوحة للزائر من السيرفر (بدل قراءة مباشرة من المتصفح).
 *
 * القاعدة: مستند `istifhams` بقى فيه بيانات تسجيل وجلسة، فقراءته من المتصفح بقت للمسجلين فقط
 * (firestore.rules). صفحة /browse بتشتغل للزوار، فهي بتقرأ من هنا.
 * الدالة بترجّع حقول آمنة للعرض فقط: مفيش job تسجيل، مفيش مسارات R2، مفيش مبالغ داخلية،
 * مفيش بيانات دفع أو مستحقات. وبتفلتر على الحالة النشطة بس.
 */
const { onCall, HttpsError } = require('./shim').https;
const { db, toMs } = require('./session-shared');

const PUBLIC_FIELDS = [
  'title', 'description', 'category', 'subCategory', 'optionCategory', 'duration', 'type', 'meetingTime',
  // التصنيف الموحّد — العملاء بيفلتروا بالمعرّفات
  'categoryGroupId', 'categoryOptionId', 'categoryPath', 'categoryOtherText',
];

/** كاش قصير (60 ثانية، 50 مدخل) — الدالة مفتوحة للزوار فمينفعش كل نداء يعمل قراءة كاملة. */
const CACHE_TTL_MS = 60 * 1000;
const CACHE_MAX = 50;
const _cache = new Map();
function cacheGet(key) {
  const hit = _cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) { _cache.delete(key); return null; }
  return hit.rows;
}
function cacheSet(key, rows) {
  if (_cache.size >= CACHE_MAX) _cache.delete(_cache.keys().next().value);
  _cache.set(key, { at: Date.now(), rows });
}

/** تعبئة offersCount المخزّن (يستدعيها cron التنظيف) — بحد أقصى 50 استفهام لكل تشغيل. */
async function backfillOffersCounts(max = 50) {
  const snap = await db.collection('istifhams').where('status', '==', 'active').limit(max).get();
  let updated = 0;
  for (const d of snap.docs) {
    const x = d.data() || {};
    // نعيد المزامنة كل ساعة على الأكثر، وبحد أقصى 50 مستند لكل تشغيل
    if (Number(x.offersCountSetAt || 0) && Date.now() - Number(x.offersCountSetAt) < 60 * 60 * 1000) continue;
    try {
      const c = await db.collection('istifhams').doc(d.id).collection('offers').count().get();
      await d.ref.set({ offersCount: Number(c.data()?.count || 0), offersCountSetAt: Date.now() }, { merge: true });
      updated++;
    } catch (e) { console.error('offersCount backfill failed', d.id, e?.message || e); }
  }
  return { checked: snap.size, updated };
}
exports._backfillOffersCounts = backfillOffersCounts;

exports.listPublicIstifhams = onCall(async (request) => {
  const rawLimit = Number(request.data?.limit || 60);
  const max = Math.min(Math.max(Number.isFinite(rawLimit) ? Math.floor(rawLimit) : 60, 1), 100);
  const category = String(request.data?.category || '').trim();
  const categoryGroupId = String(request.data?.categoryGroupId || '').trim();
  const categoryOptionId = String(request.data?.categoryOptionId || '').trim();
  const search = String(request.data?.search || '').trim().toLowerCase().slice(0, 60);

  const cacheKey = `${max}|${category}|${categoryGroupId}|${categoryOptionId}|${search}`;
  const cached = cacheGet(cacheKey);
  if (cached) return { ok: true, rows: cached, cached: true };

  let q = db.collection('istifhams').where('status', '==', 'active');
  if (category) q = q.where('category', '==', category);
  // الفلترة بالتصنيف الموحّد بالمعرّفات (مش بالنص) — مواصفة ٣١ ديسمبر
  if (categoryGroupId) q = q.where('categoryGroupId', '==', categoryGroupId);
  if (categoryOptionId) q = q.where('categoryOptionId', '==', categoryOptionId);
  const snap = await q.limit(Math.min(max * 2, 200)).get();

  const rows = [];
  for (const d of snap.docs) {
    const x = d.data() || {};
    const row = { id: d.id };
    for (const k of PUBLIC_FIELDS) if (x[k] !== undefined) row[k] = x[k];
    row.amount = Number(x.amount || 0);
    row.status = 'active';
    row.mustafhemId = String(x.mustafhemId || '');
    row.mustafhemName = String(x.mustafhemName || '');
    row.createdAt = new Date(toMs(x.createdAt) || Number(x.createdAtMs || 0) || Date.now()).toISOString();
    row.createdAtMs = Date.parse(row.createdAt);
    rows.push(row);
  }
  // عدد العروض: من الحقل المحفوظ على المستند فقط — مفيش أي count() لكل صف في مسار مفتوح للزوار.
  // اللي مش متسجل بيتملى من cron التنظيف (_backfillOffersCounts) بحد أقصى لكل تشغيل.
  for (let i = 0; i < rows.length; i++) {
    const stored = Number(snap.docs[i]?.data()?.offersCount);
    rows[i].offersCount = Number.isFinite(stored) && stored > 0 ? stored : 0;
  }

  let out = rows.sort((a, b) => b.createdAtMs - a.createdAtMs);
  if (search) out = out.filter((r) => `${r.title || ''} ${r.description || ''}`.toLowerCase().includes(search));
  const finalRows = out.slice(0, max);
  cacheSet(cacheKey, finalRows);
  return { ok: true, rows: finalRows };
});
