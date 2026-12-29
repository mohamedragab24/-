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
];

exports.listPublicIstifhams = onCall(async (request) => {
  const rawLimit = Number(request.data?.limit || 60);
  const max = Math.min(Math.max(Number.isFinite(rawLimit) ? Math.floor(rawLimit) : 60, 1), 100);
  const category = String(request.data?.category || '').trim();
  const search = String(request.data?.search || '').trim().toLowerCase().slice(0, 60);

  let q = db.collection('istifhams').where('status', '==', 'active');
  if (category) q = q.where('category', '==', category);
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
  // عدد العروض: من الحقل المحفوظ، وإلا نعده (بسقف 40 استعلام) عشان الصفحة تفضل سريعة
  await Promise.all(rows.slice(0, 40).map(async (row, i) => {
    const stored = Number(snap.docs[i]?.data()?.offersCount);
    if (Number.isFinite(stored) && stored > 0) { row.offersCount = stored; return; }
    try {
      const c = await db.collection('istifhams').doc(row.id).collection('offers').count().get();
      row.offersCount = Number(c.data()?.count || 0);
    } catch (_) { row.offersCount = 0; }
  }));

  let out = rows.sort((a, b) => b.createdAtMs - a.createdAtMs);
  if (search) out = out.filter((r) => `${r.title || ''} ${r.description || ''}`.toLowerCase().includes(search));
  if (rows.length > 40) out = out.map((r) => ({ ...r, offersCount: Number(r.offersCount || 0) }));
  return { ok: true, rows: out.slice(0, max) };
});
