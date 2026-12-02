/**
 * بيانات المستخدمين العامة فقط (بدون الإيميل أو الموبايل أو أي بيانات خاصة).
 * تُقرأ بصلاحية الخادم، فلا تحتاج لقراءة مجموعة users من المتصفح.
 */
const { onCall, HttpsError } = require('./shim').https;
const admin = require('firebase-admin');
const db = admin.firestore();

const PUBLIC_FIELDS = ['fullName', 'profilePictureUrl', 'gender', 'specialization', 'isVerified', 'bio', 'createdAt', 'role', 'status', 'isBanned', 'publicId', 'mode', 'rating', 'ratingCount', 'followersCount'];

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

/**
 * بروفايل عام لمفهم برقمه العام (publicId): بيانات عامة + الأعمال المعتمدة + الكورسات المنشورة فقط.
 * بدون تسجيل دخول. لا يرجع إيميل أو موبايل أو هوية أو رصيد. الحساب المحذوف/المحظور/غير المفهم => not-found.
 * data: { publicId, worksLimit?, coursesLimit? }
 */
exports.getPublicProfile = onCall(async (request) => {
  const raw = String((request.data || {}).publicId ?? '').trim();
  if (!raw || raw.length > 40 || raw.includes('/')) throw new HttpsError('invalid-argument', 'publicId مطلوب');
  const wl = Math.min(Math.max(parseInt((request.data || {}).worksLimit, 10) || 60, 1), 100);
  const cl = Math.min(Math.max(parseInt((request.data || {}).coursesLimit, 10) || 60, 1), 100);
  let uid = '';
  try { const p = await db.collection('publicIds').doc(raw).get(); if (p.exists) uid = String((p.data() || {}).uid || p.data().userId || ''); } catch (_) {}
  let snap = uid ? await db.collection('users').doc(uid).get() : null;
  if (!snap || !snap.exists) {
    let q = await db.collection('users').where('publicId', '==', raw).limit(1).get();
    if (q.empty && /^\d+$/.test(raw)) q = await db.collection('users').where('publicId', '==', Number(raw)).limit(1).get();
    snap = q.empty ? null : q.docs[0];
  }
  const d = snap && snap.exists ? (snap.data() || {}) : null;
  if (!d || d.role !== 'mufhem' || d.accountDeleted === true || d.status === 'deleted' || d.isBanned === true) {
    throw new HttpsError('not-found', 'الحساب غير موجود');
  }
  const id = snap.id;
  const [ws, cs, rs] = await Promise.all([
    db.collection('portfolio').where('mufhemId', '==', id).where('status', '==', 'approved').limit(300).get(),
    db.collection('courses').where('instructorId', '==', id).where('isPublished', '==', true).limit(300).get(),
    // تقييمات المستفهمين على المفهم (من sessionRatings) — بيانات عامة فقط: النجوم والتعليق والتاريخ.
    db.collection('sessionRatings').where('mufhemId', '==', id).limit(300).get().catch(() => null),
  ]);
  const ms = (v) => (v && typeof v.toDate === 'function' ? v.toDate().getTime() : new Date(v || 0).getTime() || 0);
  const iso = (v) => { const t = ms(v); return t ? new Date(t).toISOString() : null; };
  const allWorks = ws.docs.map((x) => { const w = x.data() || {}; return { id: x.id, title: w.title || '', description: w.description || '', mediaUrl: w.mediaUrl || '', mediaType: w.mediaType || 'image', categoryId: w.categoryId || w.category || '', createdAt: iso(w.createdAt), _t: ms(w.createdAt) }; })
    .sort((a, b) => b._t - a._t);
  const allCourses = cs.docs.map((x) => { const c = x.data() || {}; return { id: x.id, title: c.title || '', coverUrl: c.coverUrl || '', price: Number(c.price || 0), promotionalPrice: c.promotionalPrice != null ? Number(c.promotionalPrice) : null, studentsCount: Number(c.totalEnrollments || 0), rating: c.rating != null ? Number(c.rating) : null, createdAt: iso(c.createdAt), _t: ms(c.createdAt) }; })
    .sort((a, b) => b._t - a._t);
  const strip = (a) => a.map(({ _t, ...r }) => r);
  const allReviews = !rs ? [] : rs.docs.map((x) => { const r = x.data() || {}; return { rating: Number(r.mufhemRating || 0), comment: String(r.comment || '').slice(0, 300), createdAt: iso(r.createdAt), _t: ms(r.createdAt) }; })
    .filter((r) => r.rating > 0)
    .sort((a, b) => b._t - a._t);
  return {
    profile: pick(id, d),
    works: strip(allWorks.slice(0, wl)), worksTotal: allWorks.length,
    courses: strip(allCourses.slice(0, cl)), coursesTotal: allCourses.length,
    reviews: strip(allReviews.slice(0, 20)), reviewsTotal: allReviews.length,
  };
});
