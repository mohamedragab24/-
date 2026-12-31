/**
 * سياسة التشغيل ومفاتيح الفيديو — SHR-25 / SHR-27 (+ WEB-04).
 *
 * SHR-27: لكل كورس/مجموعة/استفهام مفتاح تشغيل واحد بثلاث قيم:
 *   mobile_tablet (الافتراضي) — الموبايل والتابلت فقط
 *   mobile_tablet_desktop     — الموبايل والتابلت وسطح المكتب
 *   desktop                   — سطح المكتب فقط
 * والفحص بيحصل على السيرفر وقت إصدار الرابط، مش في الواجهة.
 *
 * SHR-25: صلاحية ملف R2 (expiresAt) بتحكم في مدة الرابط: الرابط عمره ما يعدّي انتهاء الصلاحية،
 * والملف المنتهي مش بيرجّع رابط أصلًا.
 */
const { onCall, HttpsError } = require('./shim').https;
const { optionalId } = require('./validate-id');
const { onSchedule } = require('./shim').scheduler;
const admin = require('firebase-admin');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;
const POLICIES = ['mobile_tablet', 'mobile_tablet_desktop', 'desktop'];
const POLICY_LABEL = {
  mobile_tablet: 'الموبايل والتابلت فقط',
  mobile_tablet_desktop: 'الموبايل والتابلت وسطح المكتب',
  desktop: 'سطح المكتب فقط',
};
const MIN_URL_MS = 60 * 1000;

const reqUid = (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  return uid;
};
async function isAdminUid(uid) {
  const p = (await db.collection('users').doc(uid).get()).data() || {};
  return p.isAdmin === true || p.role === 'admin';
}

/** نوع الجهاز اللي بيطلب التشغيل. */
function deviceClassFrom(request) {
  const p = String(request?.data?.platform || '').toLowerCase().trim();
  if (['desktop', 'windows', 'mac', 'macos', 'linux', 'web_desktop'].includes(p)) return 'desktop';
  if (['android', 'ios', 'mobile', 'tablet', 'app', 'iphone', 'ipad'].includes(p)) return 'mobile_tablet';
  const ua = String(
    request?.rawRequest?.headers?.['user-agent'] || request?.rawRequest?.headers?.['User-Agent'] ||
    request?.data?.userAgent || ''
  ).toLowerCase();
  if (!ua) return 'mobile_tablet'; // الافتراضي: المفتاح مفتوح للموبايل والتابلت
  const desktop = /(windows nt|macintosh|cros|x11|linux x86_64)/.test(ua) && !/(android|iphone|ipad|mobile)/.test(ua);
  return desktop ? 'desktop' : 'mobile_tablet';
}

function policyOf(doc) {
  const raw = String(doc?.playback_policy || doc?.playbackPolicy || '').trim();
  return POLICIES.includes(raw) ? raw : 'mobile_tablet';
}

/** الفحص الفعلي: بيقبل الجهاز ولا لأ. */
function assertPlaybackAllowed(policy, deviceClass) {
  const p = POLICIES.includes(policy) ? policy : 'mobile_tablet';
  if (p === 'desktop' && deviceClass !== 'desktop') {
    throw new HttpsError('permission-denied', `تشغيل الفيديو للمحتوى ده متاح على ${POLICY_LABEL.desktop}. افتحه من المنصة على الكمبيوتر.`);
  }
  if (p === 'mobile_tablet' && deviceClass === 'desktop') {
    throw new HttpsError('permission-denied', `تشغيل الفيديو للمحتوى ده متاح على ${POLICY_LABEL.mobile_tablet}. افتحه من التطبيق على الموبايل أو التابلت.`);
  }
}

/** SHR-25: صلاحية ملف R2/الشراء. null = مدى الحياة. */
async function entitlementExpiry(uid, courseId) {
  try {
    const p = (await db.collection('purchases').doc(`${uid}_${courseId}`).get()).data() || {};
    if (p.expiresAt == null) return null;
    return Number(p.expiresAt);
  } catch (_) { return null; }
}
function assertNotExpired(expiresAtMs) {
  if (expiresAtMs && Number(expiresAtMs) <= Date.now()) {
    throw new HttpsError('permission-denied', 'انتهت صلاحية الوصول لهذا المحتوى. جدّد الاشتراك في الكورس للمشاهدة.');
  }
}
/** مدة الرابط عمرها ما تعدّي انتهاء الصلاحية. */
function clampTtl(ttlMs, expiresAtMs) {
  if (!expiresAtMs) return ttlMs;
  const left = Number(expiresAtMs) - Date.now();
  if (left <= 0) return 0;
  return Math.max(MIN_URL_MS, Math.min(ttlMs, left));
}

/** تغيير مفتاح التشغيل — لصاحب المحتوى أو الأدمن. data: { scope: 'course'|'group'|'istifham', id, policy } */
exports.setPlaybackPolicy = onCall(async (request) => {
  const uid = reqUid(request);
  const scope = String(request.data?.scope || '').trim();
  const id = optionalId(request.data?.id, 'id');
  const policy = String(request.data?.policy || '').trim();
  if (!['course', 'group', 'istifham'].includes(scope)) throw new HttpsError('invalid-argument', 'نوع المحتوى غير صحيح');
  if (!id) throw new HttpsError('invalid-argument', 'معرّف المحتوى مطلوب');
  if (!POLICIES.includes(policy)) throw new HttpsError('invalid-argument', 'قيمة مفتاح التشغيل غير صحيحة');
  const adm = await isAdminUid(uid);
  if (scope === 'course') {
    const ref = db.collection('courses').doc(id);
    const c = (await ref.get()).data() || {};
    if (!adm && ![c.instructorId, c.ownerUid, c.instructorUid, c.createdBy].includes(uid)) throw new HttpsError('permission-denied', 'هذا الكورس ليس لك');
    await ref.update({ playback_policy: policy, playbackPolicyUpdatedAtMs: Date.now(), playbackPolicyUpdatedBy: uid });
  } else if (scope === 'group') {
    const ref = db.collection('groups').doc(id);
    const g = (await ref.get()).data() || {};
    if (!adm && g.ownerUid !== uid) throw new HttpsError('permission-denied', 'هذه المجموعة ليست لك');
    await ref.update({ playback_policy: policy, playbackPolicyUpdatedAtMs: Date.now(), playbackPolicyUpdatedBy: uid });
  } else {
    const ref = db.collection('istifhams').doc(id);
    const r = (await ref.get()).data() || {};
    if (!adm && r.mustafhemId !== uid) throw new HttpsError('permission-denied', 'هذا الاستفهام ليس لك');
    await ref.update({ playback_policy: policy, playbackPolicyUpdatedAtMs: Date.now(), playbackPolicyUpdatedBy: uid });
  }
  return { ok: true, scope, id, policy, label: POLICY_LABEL[policy] };
});

/** قراءة مفتاح التشغيل لأي محتوى (للواجهة). data: { scope, id } */
exports.getPlaybackPolicy = onCall(async (request) => {
  reqUid(request);
  const scope = String(request.data?.scope || '').trim();
  const id = optionalId(request.data?.id, 'id');
  const col = scope === 'course' ? 'courses' : scope === 'group' ? 'groups' : scope === 'istifham' ? 'istifhams' : '';
  if (!col || !id) throw new HttpsError('invalid-argument', 'بيانات المحتوى غير صحيحة');
  const d = (await db.collection(col).doc(id).get()).data() || {};
  const policy = policyOf(d);
  return { ok: true, scope, id, policy, label: POLICY_LABEL[policy], options: POLICIES.map((p) => ({ value: p, label: POLICY_LABEL[p] })) };
});

/** SHR-25: تنبيه قبل انتهاء صلاحية الملف/الشراء (٣ أيام). */
async function sweepEntitlementExpiry() {
  const now = Date.now();
  const horizon = now + 3 * 24 * 3600 * 1000;
  const snap = await db.collection('purchases').where('status', '==', 'completed').limit(1000).get();
  let notified = 0;
  for (const d of snap.docs) {
    const p = d.data() || {};
    const exp = p.expiresAt == null ? null : Number(p.expiresAt);
    if (!exp || exp <= now || exp > horizon) continue;
    if (Number(p.expiryNotifiedForMs || 0) === exp) continue;
    try {
      const title = String((await db.collection('courses').doc(String(p.courseId || '')).get()).data()?.title || 'الكورس');
      const days = Math.max(1, Math.ceil((exp - now) / (24 * 3600 * 1000)));
      await db.collection('users').doc(String(p.uid)).collection('notifications').doc(`exp_${d.id}`).set({
        title: 'صلاحية الكورس قربت تنتهي', body: `باقي ${days} يوم على انتهاء صلاحية «${title}». جدّد للاستمرار في المشاهدة.`,
        type: 'course_expiring', courseId: String(p.courseId || ''), read: false, createdAt: FV.serverTimestamp(),
      }, { merge: true });
      await d.ref.update({ expiryNotifiedForMs: exp });
      notified++;
    } catch (e) { console.error('expiry notify', d.id, e?.message); }
  }
  return { scanned: snap.size, notified };
}
exports.sweepEntitlementExpiry = onSchedule({ schedule: 'every 6 hours', timeZone: 'Africa/Cairo' }, async () => sweepEntitlementExpiry());

module.exports = Object.assign(exports, {
  _video: { POLICIES, POLICY_LABEL, policyOf, deviceClassFrom, assertPlaybackAllowed, entitlementExpiry, assertNotExpired, clampTtl, sweepEntitlementExpiry },
});
