/**
 * SHR-13 — سجل قبول الشروط (acceptance_log) وإصدارات الشروط (terms_versions).
 *
 * - كل حساب بيسجل قبوله للشروط مرة واحدة على الأقل، مع رقم الإصدار ووقت القبول والمنصة.
 * - السجل يكتبه السيرفر فقط (مفيش كتابة من العميل).
 * - نسخة الشروط الحالية معتمدة من: Fahemt-Legal-Final-Text-v9 (27 ديسمبر 2026).
 */
const { onCall, HttpsError } = require('./shim').https;
const admin = require('firebase-admin');
const crypto = require('crypto');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;

const TERMS_VERSION = 'v9-2026-12-27';
const TERMS_SOURCE = 'Fahemt-Legal-Final-Text-v9';
const PLATFORMS = new Set(['web', 'android', 'windows', 'ios']);


/** WEB-12/WEB-10 — النسخة السارية تُقرأ من config/legal (مصدر واحد)، والثابت احتياطي فقط. */
const LEGAL_REF = () => db.collection('config').doc('legal');
const currentTermsVersion = async () => {
  try {
    const d = (await LEGAL_REF().get()).data() || {};
    return {
      version: String(d.currentTermsVersion || TERMS_VERSION),
      publishedAt: String(d.publishedAt || ''),
      hash: String(d.hash || ''),
    };
  } catch (_) {
    return { version: TERMS_VERSION, publishedAt: '', hash: '' };
  }
};
exports.currentTermsVersion = currentTermsVersion;

/**
 * SHR-13: بوابة قبول الشروط — بترفض العملية لو المستخدم مش قابل النسخة السارية.
 * تتنادى في أول سطر من كل عملية جديدة.
 */
async function assertTermsAccepted(uid) {
  const cur = await currentTermsVersion();
  const snap = await db.collection('acceptance_log').where('uid', '==', String(uid)).get();
  const ok = snap.docs.some((d) => String((d.data() || {}).version || '') === String(cur.version));
  if (!ok) {
    throw new HttpsError('failed-precondition', 'الزم توافق على النسخة الحالية من شروط الاستخدام أولاً', { code: 'terms_required', version: cur.version });
  }
  return cur;
}
exports.assertTermsAccepted = assertTermsAccepted;

const sha256 = (text) => crypto.createHash('sha256').update(String(text || ''), 'utf8').digest('hex');

/** رقم نسخة سابق للحساب (عشان شاشة الإدارة تعرف النسخة اللي كان عليها) */
const lastVersionOf = async (uid) => {
  const snap = await db.collection('acceptance_log').where('uid', '==', uid).orderBy('createdAt', 'desc').limit(1).get();
  return snap.empty ? '' : String((snap.docs[0].data() || {}).version || '');
};

/** تسجيل قبول الشروط للحساب الحالي. data: { version?, platform? } */
exports.logTermsAcceptance = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  const version = String(request.data?.version || TERMS_VERSION).trim().slice(0, 40);
  const platformRaw = String(request.data?.platform || 'web').toLowerCase();
  const platform = PLATFORMS.has(platformRaw) ? platformRaw : 'web';

  // نسخة الشروط: تتسجل مرة واحدة لكل إصدار
  const verRef = db.collection('terms_versions').doc(version);
  const verSnap = await verRef.get();
  if (!verSnap.exists) {
    await verRef.set({
      version, source: TERMS_SOURCE, publishedAt: new Date().toISOString(),
      createdAt: FV.serverTimestamp(), createdBy: uid,
    }, { merge: true });
  }

  const raw = request.rawRequest || {};
  const hdr = raw.headers || {};
  const ip = String((hdr['x-forwarded-for'] || '').split(',')[0] || raw.ip || '').trim();
  const userAgent = String(hdr['user-agent'] || '').slice(0, 400);
  const previousVersion = await lastVersionOf(uid);

  await db.collection('acceptance_log').add({
    uid, version, platform,
    email: String(request.auth?.token?.email || ''),
    previousVersion,
    ip,
    userAgent,
    acceptedAt: new Date().toISOString(),
    createdAt: FV.serverTimestamp(),
  });
  // users/{uid}.termsVersion — عشان تقرير الإدارة يحسب اللي لسه على نسخة قديمة من غير مسح كامل
  await db.collection('users').doc(uid).set({ termsVersion: version }, { merge: true }).catch(() => {});

  return { ok: true, version, previousVersion };
});

/** آخر قبول للحساب الحالي (للواجهة: هل لازم يعيد القبول بعد تحديث الشروط؟) */
exports.getMyTermsAcceptance = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  const snap = await db.collection('acceptance_log')
    .where('uid', '==', uid).orderBy('createdAt', 'desc').limit(1).get();
  const last = snap.empty ? null : (snap.docs[0].data() || {});
  const cur = await currentTermsVersion();
  return {
    ok: true,
    currentVersion: cur.version,
    acceptedVersion: last?.version || '',
    needsAcceptance: (last?.version || '') !== cur.version,
    acceptedAt: last?.acceptedAt || '',
  };
});

exports.TERMS_VERSION = TERMS_VERSION;

/* ============================================================================
 * WEB-10 — شاشة إدارة قبول الشروط: نشر نسخة جديدة + تقرير القبول.
 * ==========================================================================*/

const isAdminReq = async (request) => {
  if (!request.auth?.uid) return false;
  if (request.auth.token?.admin === true) return true;
  const p = (await db.collection('users').doc(request.auth.uid).get()).data() || {};
  return p.isAdmin === true || p.role === 'admin';
};

/**
 * نشر نسخة جديدة من الشروط.
 * data: { version, text }
 * - البصمة = sha256 للنص.
 * - النص كامل في terms_versions/{version}.
 * - config/legal هو المصدر الوحيد اللي الواجهة بتقرا منه النسخة السارية وتاريخ النشر.
 */
exports.publishTermsVersion = onCall(async (request) => {
  if (!(await isAdminReq(request))) throw new HttpsError('permission-denied', 'نشر نسخة الشروط للمسؤول فقط');
  const version = String(request.data?.version || '').trim().slice(0, 40);
  const text = String(request.data?.text || '');
  if (!version) throw new HttpsError('invalid-argument', 'رقم النسخة مطلوب');
  if (text.trim().length < 200) throw new HttpsError('invalid-argument', 'نص الشروط قصير جدًا — الصق النص الكامل');

  const hash = sha256(text);
  const publishedAt = new Date().toISOString();
  const prev = await currentTermsVersion();

  await db.collection('terms_versions').doc(version).set({
    version, hash, text, publishedAt,
    publishedBy: request.auth.uid,
    source: TERMS_SOURCE,
    createdAt: FV.serverTimestamp(),
  }, { merge: true });

  await db.collection('config').doc('legal').set({
    currentTermsVersion: version,
    publishedAt,
    hash,
    previousVersion: prev.version || '',
    updatedBy: request.auth.uid,
    updatedAt: FV.serverTimestamp(),
  }, { merge: true });

  await db.collection('adminLogs').add({
    action: 'publish_terms_version', version, hash, previousVersion: prev.version || '',
    adminUid: request.auth.uid, at: publishedAt, createdAt: FV.serverTimestamp(),
  }).catch(() => {});

  return { ok: true, version, hash, publishedAt };
});

/**
 * تقرير قبول الشروط للإدارة.
 * data: { version?, platform?, from?, to?, limit? }
 */
exports.getTermsAcceptanceReport = onCall(async (request) => {
  if (!(await isAdminReq(request))) throw new HttpsError('permission-denied', 'تقرير القبول للمسؤول فقط');
  const cur = await currentTermsVersion();
  const limit = Math.min(Math.max(Number(request.data?.limit || 200), 1), 500);
  const versionFilter = String(request.data?.version || '').trim();
  const platformFilter = String(request.data?.platform || '').trim();
  const from = String(request.data?.from || '').trim();
  const to = String(request.data?.to || '').trim();

  let q = db.collection('acceptance_log').orderBy('createdAt', 'desc').limit(500);
  if (versionFilter) q = db.collection('acceptance_log').where('version', '==', versionFilter).orderBy('createdAt', 'desc').limit(500);
  const snap = await q.get();
  const rows = snap.docs.map((d) => {
    const v = d.data() || {};
    return {
      id: d.id,
      uid: v.uid || '',
      email: v.email || '',
      version: v.version || '',
      previousVersion: v.previousVersion || '',
      platform: v.platform || '',
      acceptedAt: v.acceptedAt || '',
      ip: v.ip || '',
      userAgent: v.userAgent || '',
    };
  }).filter((r) => {
    if (platformFilter && r.platform !== platformFilter) return false;
    if (from && r.acceptedAt && r.acceptedAt.slice(0, 10) < from) return false;
    if (to && r.acceptedAt && r.acceptedAt.slice(0, 10) > to) return false;
    return true;
  }).slice(0, limit);

  const versionsSnap = await db.collection('terms_versions').orderBy('publishedAt', 'desc').limit(50).get();
  const versions = versionsSnap.docs.map((d) => {
    const v = d.data() || {};
    return { version: v.version || d.id, hash: v.hash || '', publishedAt: v.publishedAt || '' };
  });

  const distribution = [];
  for (const v of versions) {
    const agg = await db.collection('users').where('termsVersion', '==', v.version).count().get().catch(() => null);
    distribution.push({ version: v.version, users: agg ? agg.data().count : null });
  }
  const staleAgg = await db.collection('users').where('termsVersion', '!=', cur.version).count().get().catch(() => null);

  return {
    ok: true,
    current: cur,
    versions,
    distribution,
    staleUsers: staleAgg ? staleAgg.data().count : null,
    rows,
    truncated: snap.size >= 500,
  };
});
