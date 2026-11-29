/**
 * بيانات المستخدمين العامة فقط (بدون الإيميل أو الموبايل أو أي بيانات خاصة).
 * تُقرأ بصلاحية الخادم، فلا تحتاج لقراءة مجموعة users من المتصفح.
 */
const { onCall, HttpsError } = require('./shim').https;
const admin = require('firebase-admin');
const db = admin.firestore();

const PUBLIC_FIELDS = ['fullName', 'profilePictureUrl', 'gender', 'specialization', 'isVerified', 'bio', 'createdAt', 'role', 'status', 'isBanned', 'publicId', 'mode', 'rating', 'followersCount'];

function pick(id, d) {
  const o = { id };
  for (const k of PUBLIC_FIELDS) {
    if (d[k] === undefined) continue;
    const v = d[k];
    o[k] = v && typeof v.toDate === 'function' ? v.toDate().toISOString() : v;
  }
  return o;
}

exports.getPublicProfiles = onCall(async (request) => {
  const data = request.data || {};
  const out = [];
  if (Array.isArray(data.ids)) {
    const ids = [...new Set(data.ids.map(String).filter((x) => x && !x.includes('/')))].slice(0, 300);
    if (ids.length) {
      const snaps = await db.getAll(...ids.map((i) => db.collection('users').doc(i)));
      for (const s of snaps) if (s.exists) out.push(pick(s.id, s.data() || {}));
    }
  } else if (data.role === 'mufhem') {
    const q = await db.collection('users').where('role', '==', 'mufhem').limit(500).get();
    q.forEach((s) => out.push(pick(s.id, s.data() || {})));
  } else {
    throw new HttpsError('invalid-argument', 'ids أو role مطلوب');
  }
  return { profiles: out };
});
