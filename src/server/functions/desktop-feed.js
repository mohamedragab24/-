'use strict';
/**
 * دوال تطبيق سطح المكتب (ويندوز) — التطبيق مالوش Firestore، فكل حاجة من السيرفر بـBearer token.
 *
 *   desktopBootstrap → ملخص الحساب + الكورسات المشتراة (بيتحقق من التوكن؛ فشله = فشل دخول)
 *   desktopFeed      → {courses, groups, istifhams, ...} حسب section
 *
 * كل عنصر بيرجع {id, title, subtitle, imageUrl, meta} + الحقول الخام، عشان DesktopItem.fromMap.
 */
const { onCall, HttpsError } = require('./shim').https;
const admin = require('firebase-admin');

const db = admin.firestore();
const str = (v) => (v == null ? '' : String(v));

const reqUid = (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً');
  return uid;
};

const item = (id, title, subtitle, imageUrl, meta, raw = {}) => ({
  id: str(id), title: str(title), subtitle: str(subtitle), imageUrl: str(imageUrl), meta: str(meta), ...raw,
});

async function safe(fn, fallback) {
  try { return await fn(); } catch (e) { console.error('desktop feed query failed', e?.message || e); return fallback; }
}

function courseItem(d) {
  const c = d.data() || {};
  return item(d.id, c.title || c.name || 'كورس', c.instructorName || c.mufhemName || '', c.coverUrl || c.thumbnailUrl || '', c.price ? `${Number(c.price)} جنيه` : '', {
    ...c, id: d.id, isPublished: c.isPublished === true || c.status === 'published', category: c.category || '', categorySub: c.categorySub || '',
  });
}

function istifhamItem(d) {
  const r = d.data() || {};
  return item(d.id, r.title || 'استفهام', r.description || '', '', r.amount ? `${Number(r.amount)} جنيه` : '', { ...r, id: d.id });
}

function groupItem(d) {
  const g = d.data() || {};
  return item(d.id, g.name || 'مجموعة', g.description || '', g.coverUrl || '', g.memberCount ? `${Number(g.memberCount)} عضو` : '', { ...g, id: d.id });
}

/** ملخص الحساب + الكورسات المشتراة. */
exports.desktopBootstrap = onCall(async (request) => {
  const uid = reqUid(request);
  const snap = await db.collection('users').doc(uid).get();
  if (!snap.exists) throw new HttpsError('not-found', 'الحساب غير موجود');
  const u = snap.data() || {};

  const purchased = await safe(async () => {
    const out = new Set();
    const sub = await db.collection('users').doc(uid).collection('purchases').limit(500).get();
    sub.docs.forEach((d) => out.add(d.id));
    const byStudent = await db.collection('purchases').where('studentId', '==', uid).limit(500).get();
    byStudent.docs.forEach((d) => { const v = d.data() || {}; if (v.courseId) out.add(String(v.courseId)); });
    return Array.from(out);
  }, []);

  const courses = await safe(async () => {
    if (!purchased.length) return [];
    const docs = await Promise.all(purchased.slice(0, 100).map((id) => db.collection('courses').doc(id).get().catch(() => null)));
    return docs.filter((d) => d && d.exists).map(courseItem);
  }, []);

  return {
    ok: true,
    uid, id: uid, userId: uid,
    profile: {
      fullName: str(u.fullName || u.name), name: str(u.name || u.fullName),
      phone: str(u.phone), email: str(u.email), role: str(u.role), mode: str(u.mode),
      isVerified: u.isVerified === true || u.verificationStatus === 'verified',
      verificationStatus: str(u.verificationStatus), publicId: str(u.publicId),
      avatarUrl: str(u.avatarUrl || u.photoURL), status: str(u.status),
    },
    purchasedCourseIds: purchased,
    courses,
    counts: { courses: courses.length },
    serverTimeMs: Date.now(),
  };
});

/** بيانات تابات سطح المكتب: courses / groups / istifhams / ... */
exports.desktopFeed = onCall(async (request) => {
  const uid = reqUid(request);
  const section = String(request.data?.section || 'all');
  const category = String(request.data?.category || '');
  const categorySub = String(request.data?.categorySub || '');
  const categoryGroupId = String(request.data?.categoryGroupId || '').trim();
  const categoryOptionId = String(request.data?.categoryOptionId || '').trim();
  const byCategory = (rows, get) => {
    let out = rows;
    if (categoryGroupId) out = out.filter((r) => String((get(r) || {}).categoryGroupId || '') === categoryGroupId);
    if (categoryOptionId) out = out.filter((r) => String((get(r) || {}).categoryOptionId || '') === categoryOptionId);
    return out;
  };

  const coursesList = async () => {
    const snap = await db.collection('courses').limit(300).get();
    let rows = snap.docs.map(courseItem).filter((c) => c.isPublished);
    if (category) rows = rows.filter((c) => c.category === category);
    if (categorySub) rows = rows.filter((c) => c.categorySub === categorySub);
    rows = byCategory(rows, (c) => c);
    return rows;
  };
  const groupsList = () => safe(async () => {
    const out = new Map();
    const mine = await db.collection('groups').where('ownerUid', '==', uid).limit(200).get();
    mine.docs.forEach((d) => out.set(d.id, groupItem(d)));
    const joined = await db.collection('groups').where('members', 'array-contains', uid).limit(200).get();
    joined.docs.forEach((d) => out.set(d.id, groupItem(d)));
    return Array.from(out.values());
  }, []);
  const istifhamsList = (field = 'mustafhemId') => safe(async () => {
    const snap = await db.collection('istifhams').where(field, '==', uid).limit(200).get();
    return snap.docs.map(istifhamItem);
  }, []);

  if (section === 'courses') {
    const rows = await safe(coursesList, []);
    return { ok: true, section, courses: rows, items: rows, count: rows.length };
  }
  if (section === 'groups') {
    const rows = byCategory(await groupsList(), (g) => g);
    return { ok: true, section, groups: rows, items: rows, count: rows.length };
  }
  if (section === 'istifhams' || section === 'myRequests') {
    const rows = byCategory(await istifhamsList('mustafhemId'), (r) => r);
    return { ok: true, section, istifhams: rows, myRequests: rows, items: rows, count: rows.length };
  }
  if (section === 'openRequests') {
    // نفس منطق الويب في /browse (listPublicIstifhams): الطلبات القابلة لتقديم عروض = status 'active'.
    // 'open' حالة مش موجودة في النظام خالص، فالقسم كان فاضي لكل المستخدمين.
    const rows = byCategory(await safe(async () => {
      const snap = await db.collection('istifhams').where('status', '==', 'active').limit(100).get();
      return snap.docs.map(istifhamItem);
    }, []), (r) => r);
    return { ok: true, section, openRequests: rows, items: rows, count: rows.length };
  }
  if (section === 'myOffers') {
    const rows = await safe(async () => {
      const snap = await db.collectionGroup('offers').where('mufhemId', '==', uid).limit(100).get();
      return snap.docs.map((d) => {
        const o = d.data() || {};
        return item(d.id, o.title || 'عرض', '', '', o.amount ? `${Number(o.amount)} جنيه` : '', { ...o, id: d.id, requestId: String(d.ref.parent.parent?.id || '') });
      });
    }, []);
    return { ok: true, section, myOffers: rows, items: rows, count: rows.length };
  }
  if (section === 'portfolio') {
    const rows = await safe(async () => {
      const snap = await db.collection('portfolio').where('status', '==', 'approved').limit(200).get();
      return snap.docs.map((d) => { const w = d.data() || {}; return item(d.id, w.title || 'عمل', w.description || '', w.imageUrl || w.thumbnailUrl || '', '', { ...w, id: d.id }); });
    }, []);
    return { ok: true, section, items: rows, portfolio: rows, count: rows.length };
  }
  if (section === 'my-works') {
    const rows = await safe(async () => {
      const snap = await db.collection('portfolio').where('mufhemId', '==', uid).limit(200).get();
      return snap.docs.map((d) => { const w = d.data() || {}; return item(d.id, w.title || 'عمل', w.description || '', w.imageUrl || w.thumbnailUrl || '', str(w.status), { ...w, id: d.id }); });
    }, []);
    return { ok: true, section, works: rows, work: rows, items: rows, count: rows.length };
  }
  if (section === 'notifications') {
    const rows = await safe(async () => {
      const snap = await db.collection('notifications').where('userId', '==', uid).limit(100).get();
      return snap.docs.map((d) => { const n = d.data() || {}; return item(d.id, n.title || 'إشعار', n.body || n.message || '', n.imageUrl || '', '', { ...n, id: d.id }); })
        .sort((a, b) => Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0));
    }, []);
    return { ok: true, section, notifications: rows, items: rows, unread: rows.filter((n) => n.read !== true).length, count: rows.length };
  }
  if (section === 'favorites') {
    const rows = await safe(async () => {
      const snap = await db.collection('users').doc(uid).collection('favorites').limit(200).get();
      return snap.docs.map((d) => { const f = d.data() || {}; return item(d.id, f.title || 'مفضلة', '', f.imageUrl || '', '', { ...f, id: d.id }); });
    }, []);
    return { ok: true, section, favorites: rows, items: rows, count: rows.length };
  }
  if (section === 'categories') {
    const rows = await safe(coursesList, []);
    const categories = Array.from(new Set(rows.map((c) => c.category).filter(Boolean)));
    const counts = {};
    for (const c of rows) if (c.category) counts[c.category] = (counts[c.category] || 0) + 1;
    return { ok: true, section, categories, counts, countsTruncated: false, taxonomy: null };
  }

  // all (الافتراضي)
  const [courses, groups, istifhams] = await Promise.all([safe(coursesList, []), groupsList(), istifhamsList('mustafhemId')]);
  return { ok: true, section: 'all', courses, groups, istifhams, myRequests: istifhams, items: { courses, groups, istifhams }, counts: { courses: courses.length, groups: groups.length, istifhams: istifhams.length } };
});
