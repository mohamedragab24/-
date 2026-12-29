/**
 * WEB-05 / قرار محمد — توزيع التطبيقات من المنصة بس.
 *
 * - الملفات (APK / exe) بتتخزن في R2 بتاع المنصة، مش على أي موقع أو متجر خارجي.
 * - الواجهة مبتحملش أي ملف مباشرة: بتطلب رابط موقّع قصير (15 دقيقة) من السيرفر.
 * - سجل الإصدارات في Firestore: appReleases/{android|windows}
 *   { version, r2Key, size, contentType, sha256, publishedAt, publishedBy, source }
 * - مفيش أي قراءة من GitHub API في الواجهة. GitHub للكود بس.
 */
const { onCall, HttpsError } = require('./shim').https;
const admin = require('firebase-admin');
const crypto = require('crypto');
const { putObject, presignedUrl, headObject } = require('./r2');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;

const PLATFORMS = {
  android: { key: 'apps/fahemt-android.apk', contentType: 'application/vnd.android.package-archive', label: 'أندرويد (APK)' },
  windows: { key: 'apps/fahemt-windows.exe', contentType: 'application/octet-stream', label: 'ويندوز (exe)' },
};

const relRef = (platform) => db.collection('appReleases').doc(platform);

const isAdminReq = async (request) => {
  if (!request.auth?.uid) return false;
  if (request.auth.token?.admin === true) return true;
  const p = (await db.collection('users').doc(request.auth.uid).get()).data() || {};
  return p.isAdmin === true || p.role === 'admin';
};

/** بيانات آخر إصدار لكل منصة (بدون رابط) — للواجهة والإدارة */
async function readReleases() {
  const out = {};
  for (const platform of Object.keys(PLATFORMS)) {
    const snap = await relRef(platform).get();
    const d = snap.exists ? (snap.data() || {}) : null;
    out[platform] = d
      ? { version: d.version || '', size: Number(d.size || 0), publishedAt: d.publishedAt || '', sha256: d.sha256 || '', label: PLATFORMS[platform].label }
      : { version: '', size: 0, publishedAt: '', sha256: '', label: PLATFORMS[platform].label };
  }
  return out;
}
exports.getAppReleases = onCall(async () => ({ ok: true, releases: await readReleases() }));

/**
 * رابط تحميل موقّع قصير (15 دقيقة) للمنصة.
 * لو مفيش إصدار منشور بيرجع { available: false } — الواجهة بتقول «غير متاح حاليًا».
 */
exports.getAppDownloadUrl = onCall(async (request) => {
  const platform = String(request.data?.platform || '').toLowerCase();
  const meta = PLATFORMS[platform];
  if (!meta) throw new HttpsError('invalid-argument', 'منصة غير معروفة');
  const snap = await relRef(platform).get();
  const d = snap.exists ? (snap.data() || {}) : null;
  if (!d?.r2Key) return { ok: true, available: false, platform, label: meta.label };
  const expiresSeconds = 900;
  const url = presignedUrl({ method: 'GET', key: d.r2Key, expiresSeconds });
  return {
    ok: true,
    available: true,
    platform,
    label: meta.label,
    version: d.version || '',
    size: Number(d.size || 0),
    sha256: d.sha256 || '',
    url,
    expiresAtMs: Date.now() + expiresSeconds * 1000,
  };
});

/**
 * نشر إصدار جديد: بياخد الملف من رابط (sourceUrl) وينزّله ويخزنه في R2 بتاع المنصة،
 * أو بيستخدم مفتاح موجود في R2 (r2Key) لو الملف مرفوع بالفعل.
 * data: { platform, version, sourceUrl?, r2Key?, size?, sha256? }
 */
exports.adminPublishAppRelease = onCall({ timeoutSeconds: 300, memory: '1GiB' }, async (request) => {
  if (!(await isAdminReq(request))) throw new HttpsError('permission-denied', 'نشر إصدار التطبيق للمسؤول فقط');
  const platform = String(request.data?.platform || '').toLowerCase();
  const meta = PLATFORMS[platform];
  if (!meta) throw new HttpsError('invalid-argument', 'منصة غير معروفة');
  const version = String(request.data?.version || '').trim().slice(0, 40);
  if (!version) throw new HttpsError('invalid-argument', 'رقم الإصدار مطلوب');

  let key = String(request.data?.r2Key || '').trim();
  let size = Number(request.data?.size || 0);
  let sha256 = String(request.data?.sha256 || '').trim();

  if (!key) {
    const sourceUrl = String(request.data?.sourceUrl || '').trim();
    if (!/^https:\/\//i.test(sourceUrl)) throw new HttpsError('invalid-argument', 'رابط الملف مطلوب (https)');
    const res = await fetch(sourceUrl);
    if (!res.ok) throw new HttpsError('unavailable', `تعذر تحميل الملف (${res.status})`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 1024 * 1024) throw new HttpsError('failed-precondition', 'حجم الملف صغير بشكل غير متوقع');
    key = meta.key;
    await putObject(key, buf, meta.contentType);
    size = buf.length;
    sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  } else {
    const head = await headObject(key).catch(() => null);
    if (!head) throw new HttpsError('not-found', 'الملف غير موجود في R2');
    size = size || Number(head.contentLength || 0);
  }

  const publishedAt = new Date().toISOString();
  await relRef(platform).set({
    platform, version, r2Key: key, size, sha256,
    contentType: meta.contentType,
    publishedAt,
    publishedBy: request.auth.uid,
    source: request.data?.sourceUrl ? 'fetched_from_url' : 'existing_r2_key',
    updatedAt: FV.serverTimestamp(),
  }, { merge: true });

  await db.collection('adminLogs').add({
    action: 'publish_app_release', platform, version, r2Key: key, size,
    adminUid: request.auth.uid, at: publishedAt, createdAt: FV.serverTimestamp(),
  }).catch(() => {});

  return { ok: true, platform, version, size, sha256, r2Key: key };
});
