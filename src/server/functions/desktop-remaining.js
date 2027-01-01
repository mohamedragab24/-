/**
 * دوال ويندوز المتبقية (٩) — تنفيذ حسب العقد المكتوب في desktop_server_contract_remaining.md.
 * ملاحظة: الملفات اللي العقد بيدّعي إنها موجودة (session-pricing/favorites/desktop-admin/
 * portfolio-media/group-live-sessions) مش موجودة في المستودع ولا في أي فرع، فاتنفذت هنا.
 */
const { onCall, HttpsError } = require('./shim').https;
const admin = require('firebase-admin');

const db = admin.firestore();
const FV = admin.firestore.FieldValue;
const nowMs = () => Date.now();
const num = (v) => Number(v) || 0;
const str = (v) => String(v === undefined || v === null ? '' : v);
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const pick = (d, keys) => { for (const k of keys) { if (d && d[k] !== undefined && d[k] !== null && d[k] !== '') return d[k]; } return undefined; };
const reqUid = (request) => { const uid = request?.auth?.uid; if (!uid) throw new HttpsError('unauthenticated', 'لازم تسجل الدخول أولاً'); return uid; };
async function meOf(uid) { return (await db.collection('users').doc(String(uid)).get()).data() || {}; }
async function isAdminUid(uid) { const me = await meOf(uid); return me.isAdmin === true || me.role === 'admin' || me.isOwner === true || me.role === 'owner'; }

/* ======================= ١) جدول أسعار الجلسات ======================= */

const SESSION_TYPES = [
  { id: 'audio', label: 'جلسة صوتية بدون كاميرا ولا مشاركة شاشة' },
  { id: 'video', label: 'جلسة فيديو تشمل كاميرا ومشاركة شاشة' },
];
const SESSION_DURATIONS = [30, 60, 90, 120];
const SESSION_FLOORS = {
  audio: { 30: 50, 60: 100, 90: 150, 120: 200 },
  video: { 30: 160, 60: 320, 90: 450, 120: 600 },
};
const SESSION_PRICING_VERSION = '2026-12-12';

exports.getSessionPricing = onCall(async () => {
  const rows = [];
  for (const t of SESSION_TYPES) {
    for (const m of SESSION_DURATIONS) {
      rows.push({ type: t.id, typeLabel: t.label, duration: m, durationLabel: `${m} دقيقة`, floor: SESSION_FLOORS[t.id][m] });
    }
  }
  return {
    ok: true,
    version: SESSION_PRICING_VERSION,
    currencyInSentence: 'جنيها',
    currencyInTable: 'ج.م',
    types: SESSION_TYPES,
    durations: SESSION_DURATIONS.map((m) => ({ minutes: m, label: `${m} دقيقة` })),
    // المفاتيح نصوص زي العقد بالحرف
    floors: {
      audio: { '30': 50, '60': 100, '90': 150, '120': 200 },
      video: { '30': 160, '60': 320, '90': 450, '120': 600 },
    },
    rows,
    texts: {
      typeTitle: 'نوع الجلسة',
      durationTitle: 'مدة الجلسة',
      chatLine: 'الشات متاح في كل الجلسات.',
      twoPeopleLine: 'الجلسة بين شخصين: المستفهم والمفهم.',
      requestFloorLine: 'أقل سعر للجلسة {price} جنيها.',
      offerFloorLine: 'أقل سعر تقدر تعرضه {price} جنيها.',
      belowFloor: 'السعر أقل من الحد الأدنى {price} جنيها.',
      chooseBoth: 'اختر نوع الجلسة ومدتها.',
      durationTooLong: 'المدة أطول من المتاح قبل الموعد.',
      durationExpired: 'الموعد خلص، اختر موعدًا جديدًا.',
      fiveMinutesLeft: 'باقي ٥ دقايق على الموعد.',
      thirdPerson: 'مينفعش يكون فيه شخص تالت في الجلسة.',
      approvalRequired: 'الجلسة محتاجة موافقة الطرفين.',
      videoSingleStream: 'الفيديو بث واحد في نفس الوقت.',
    },
    consent: {
      text: 'بالمتابعة أنت توافق على تسجيل الجلسة لأغراض الجودة والنزاعات.',
      byType: {
        audio: 'الجلسة الصوتية مش هتتسجل صوت ولا صورة.',
        video: 'جلسة الفيديو ممكن تتسجل صورة وصوت لأغراض الجودة.',
      },
      button: 'أوافق وأبدأ الجلسة',
      blocked: false,
    },
  };
});

/* ======================= ٢) أعمالي ======================= */

exports.listMyWorks = onCall(async (request) => {
  const uid = reqUid(request);
  const snap = await db.collection('portfolio').where('mufhemId', '==', uid).limit(200).get();
  const works = snap.docs.map((d) => {
    const w = d.data() || {};
    return {
      id: d.id, title: str(w.title), description: str(w.description),
      category: str(w.category), categorySub: str(w.categorySub), categoryOpt: str(w.categoryOpt),
      status: str(w.status || 'draft'), reviewStatus: str(w.reviewStatus || w.status || ''),
      coverUrl: str(w.coverUrl || w.thumbnailUrl || w.imageUrl || ''),
      mediaUrl: str(w.mediaUrl || w.videoUrl || ''), mediaType: str(w.mediaType || ''),
      desktopPlayback: str(w.playback_policy || w.desktopPlayback || 'mobile_tablet'),
      rejectReason: str(w.rejectionReason || w.rejectReason || ''),
      views: num(w.views), createdAtMs: num(w.createdAtMs),
    };
  }).sort((a, b) => b.createdAtMs - a.createdAtMs);
  return { ok: true, works, items: works, count: works.length };
});

/* ======================= ٣) المفضلة ======================= */

const FAV_KINDS = ['course', 'work', 'istifham'];
const favCollection = (kind) => (kind === 'course' ? 'courses' : kind === 'work' ? 'portfolio' : 'istifhams');
const favKey = (kind, id) => (kind === 'course' ? String(id) : `${kind}_${id}`);

function parseFav(d) {
  const kind = str(pick(d, ['kind', 'type']) || 'course').toLowerCase();
  const id = str(pick(d, ['id', 'courseId', 'workId', 'istifhamId'])).trim();
  if (!FAV_KINDS.includes(kind)) throw new HttpsError('invalid-argument', 'نوع المفضلة غير صحيح');
  if (!id) throw new HttpsError('invalid-argument', 'معرّف العنصر مطلوب');
  return { kind, id };
}

exports.isFavorite = onCall(async (request) => {
  const uid = reqUid(request);
  const { kind, id } = parseFav(request.data || {});
  const snap = await db.collection('users').doc(uid).collection('favorites').doc(favKey(kind, id)).get();
  return { favorite: snap.exists, kind, id };
});

exports.addFavorite = onCall(async (request) => {
  const uid = reqUid(request);
  const { kind, id } = parseFav(request.data || {});
  const exists = (await db.collection(favCollection(kind)).doc(id).get()).exists;
  if (!exists) throw new HttpsError('not-found', 'العنصر غير موجود');
  await db.collection('users').doc(uid).collection('favorites').doc(favKey(kind, id)).set({
    uid, kind, id, createdAt: FV.serverTimestamp(), createdAtMs: nowMs(),
  }, { merge: true });
  return { ok: true, kind, id };
});

exports.removeFavorite = onCall(async (request) => {
  const uid = reqUid(request);
  const { kind, id } = parseFav(request.data || {});
  await db.collection('users').doc(uid).collection('favorites').doc(favKey(kind, id)).delete().catch(() => {});
  return { ok: true, kind, id };
});

/* ======================= ٤) تعديل عمل ======================= */

exports.updatePortfolioWork = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const id = str(pick(d, ['id', 'workId', 'portfolioId'])).trim();
  if (!id) throw new HttpsError('invalid-argument', 'معرّف العمل مطلوب');
  const ref = db.collection('portfolio').doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'العمل غير موجود');
  const w = snap.data() || {};
  const owner = str(w.mufhemId || w.uid || w.ownerUid || '');
  if (owner !== uid && !(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'التعديل لصاحب العمل فقط');

  const patch = {};
  let contentChanged = false;
  if (d.title !== undefined) {
    const t = str(d.title).trim();
    if (t.length < 3 || t.length > 200) throw new HttpsError('invalid-argument', 'العنوان من 3 إلى 200 حرف');
    patch.title = t;
  }
  if (d.description !== undefined) { patch.description = str(d.description).slice(0, 2000); contentChanged = true; }
  for (const k of ['categorySub', 'categoryCustom', 'taxonomyVersion']) {
    if (d[k] !== undefined) { patch[k] = str(d[k]).slice(0, 120); contentChanged = true; }
  }
  for (const k of ['mediaUrl', 'mediaKey', 'thumbnailUrl', 'thumbKey']) {
    if (d[k] !== undefined) { patch[k] = str(d[k]).slice(0, 500); contentChanged = true; }
  }
  if (d.mediaType !== undefined) {
    const mt = str(d.mediaType).toLowerCase();
    if (!['video', 'image', 'pdf'].includes(mt)) throw new HttpsError('invalid-argument', 'نوع الميديا غير صحيح');
    patch.mediaType = mt; contentChanged = true;
  }
  if (!Object.keys(patch).length) throw new HttpsError('invalid-argument', 'مفيش أي حقل للتعديل');

  patch.updatedAtMs = nowMs();
  patch.updatedAt = FV.serverTimestamp();
  if (contentChanged) {
    patch.status = 'pending_approval';
    patch.reviewStatus = 'pending_approval';
    patch.submittedAtMs = nowMs();
  }
  await ref.set(patch, { merge: true });
  const after = (await ref.get()).data() || {};
  return {
    ok: true,
    work: {
      id, title: str(after.title), description: str(after.description),
      categorySub: str(after.categorySub), categoryCustom: str(after.categoryCustom),
      mediaUrl: str(after.mediaUrl), mediaKey: str(after.mediaKey),
      thumbnailUrl: str(after.thumbnailUrl), thumbKey: str(after.thumbKey),
      mediaType: str(after.mediaType), status: str(after.status),
      reviewStatus: str(after.reviewStatus || after.status), updatedAtMs: num(after.updatedAtMs),
    },
  };
});

/* ======================= ٥) الجلسات المباشرة ======================= */

/** سعر الحضور لكل ساعة (جنيه) — من نفس ثابت العقد. */
const LIVE_RATES = { audio: { plain: 3, recording: 9 }, video: { plain: 12, recording: 20 } };
const LIVE_TEXTS = {
  pageTitle: 'رصيد الجلسات المباشرة',
  noCredit: 'مفيش رصيد كافٍ. اشحن الرصيد الأول.',
  beforeStart: 'سيتم خصم المبلغ من الرصيد بعد انتهاء الجلسة.',
  earlyEnd: 'إنهاء الجلسة بدري معناه مفيش رجوع للمبلغ.',
  undo: 'التراجع',
  inReview: 'المبلغ محجوز لحد ما الجلسة تخلص.',
  monthlyLimit: 'وصلت لحد الجلسات المسموح في الشهر.',
  shorter: 'المدة المطلوبة أطول من المتاح.',
};

async function liveRefs(groupId) {
  const gRef = db.collection('groups').doc(groupId);
  const g = (await gRef.get()).data();
  if (!g) throw new HttpsError('not-found', 'المجموعة غير موجودة');
  return { gRef, g };
}

function liveCost(type, recording, attendees, hours) {
  const rate = LIVE_RATES[type] ? LIVE_RATES[type][recording ? 'recording' : 'plain'] : 0;
  return round2(rate * Math.max(0, attendees) * Math.max(1, hours));
}

exports.getLiveSessionCredit = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const groupId = str(pick(d, ['groupId', 'group_id', 'id'])).trim();
  if (!groupId) throw new HttpsError('invalid-argument', 'معرّف المجموعة مطلوب');
  const { gRef, g } = await liveRefs(groupId);
  if (str(g.ownerUid) !== uid && !(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'صاحب المجموعة أو الأدمن فقط');

  const creditDoc = (await gRef.collection('liveCredit').doc('state').get()).data() || {};
  const logSnap = await gRef.collection('liveLog').limit(200).get();
  const log = logSnap.docs.map((x) => ({ id: x.id, ...(x.data() || {}) }))
    .sort((a, b) => num(b.atMs) - num(a.atMs))
    .map((x) => ({ id: x.id, kind: str(x.kind), amount: num(x.amount), availableAfter: num(x.availableAfter), paymentId: str(x.paymentId), orderNumber: str(x.orderNumber), atMs: num(x.atMs), by: str(x.by) }));
  const bookSnap = await gRef.collection('liveBookings').limit(200).get();
  const bookings = bookSnap.docs.map((x) => ({ id: x.id, ...(x.data() || {}) }))
    .sort((a, b) => num(b.createdAtMs) - num(a.createdAtMs))
    .map((x) => ({
      id: x.id, type: str(x.type), recording: x.recording === true, attendees: num(x.attendees), hours: num(x.hours),
      cost: num(x.cost), status: str(x.status), createdAtMs: num(x.createdAtMs), endedAtMs: num(x.endedAtMs),
      attendeesActual: num(x.attendeesActual), refund: num(x.refund), charged: num(x.charged),
    }));
  const credit = { available: num(creditDoc.available), reserved: num(creditDoc.reserved), review: num(creditDoc.review) };
  const month = new Date().toISOString().slice(0, 7);
  const usedThisMonth = bookings.filter((b) => new Date(num(b.createdAtMs)).toISOString().slice(0, 7) === month)
    .reduce((s, b) => s + num(b.charged), 0);
  return {
    ok: true,
    credit: { ...credit, total: credit.available + credit.reserved + credit.review, used: round2(usedThisMonth), month },
    log, movements: log, history: log, bookings,
    prices: LIVE_RATES,
    texts: LIVE_TEXTS,
    billingEnabled: process.env.GROUP_BILLING_ENABLED === '1',
    month,
  };
});

exports.bookLiveSession = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const groupId = str(pick(d, ['groupId', 'group_id', 'id'])).trim();
  if (!groupId) throw new HttpsError('invalid-argument', 'معرّف المجموعة مطلوب');
  const { gRef, g } = await liveRefs(groupId);
  if (str(g.ownerUid) !== uid && !(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'صاحب المجموعة أو الأدمن فقط');
  const type = str(pick(d, ['type']) || '').toLowerCase();
  if (!['audio', 'video'].includes(type)) throw new HttpsError('failed-precondition', 'نوع الجلسة غير صحيح (audio أو video)', { code: 'bad_type' });
  const hours = Math.floor(num(pick(d, ['hours'])) || 0);
  if (!(hours >= 1 && hours <= 3)) throw new HttpsError('failed-precondition', 'عدد الساعات من 1 إلى 3', { code: 'bad_hours' });
  const attendees = Math.max(1, num(g.memberCount) || 1);
  const recording = d.recording === true;
  const cost = liveCost(type, recording, attendees, hours);
  const creditDoc = (await gRef.collection('liveCredit').doc('state').get()).data() || {};
  const available = num(creditDoc.available);
  if (available < cost) throw new HttpsError('failed-precondition', 'الرصيد مش كافي لهذه الجلسة', { code: 'no_credit', remainingMinutes: 0, available, cost });

  const bookingRef = gRef.collection('liveBookings').doc();
  await db.runTransaction(async (t) => {
    const st = (await t.get(gRef.collection('liveCredit').doc('state'))).data() || {};
    const avail = num(st.available);
    if (avail < cost) throw new HttpsError('failed-precondition', 'الرصيد مش كافي لهذه الجلسة', { code: 'no_credit', available: avail, cost });
    t.set(gRef.collection('liveCredit').doc('state'), { available: round2(avail - cost), reserved: round2(num(st.reserved) + cost) }, { merge: true });
    t.set(bookingRef, {
      uid, type, recording, attendees, hours, cost, status: 'reserved',
      createdAtMs: nowMs(), createdAt: FV.serverTimestamp(),
    });
    t.set(gRef.collection('liveLog').doc(), {
      kind: 'reserve', amount: cost, availableAfter: round2(avail - cost), atMs: nowMs(), by: uid, bookingId: bookingRef.id, paymentId: '', orderNumber: '',
    });
  });
  return {
    ok: true, bookingId: bookingRef.id, cost, attendees, hours,
    beforeStartText: `سيحجز ${cost} جنيها من رصيدك لهذه الجلسة. أي مبلغ غير مستخدم يعاد إلى الرصيد بعد انتهائها.`,
    billingEnabled: process.env.GROUP_BILLING_ENABLED === '1',
  };
});

exports.endLiveSession = onCall(async (request) => {
  const uid = reqUid(request);
  const d = request.data || {};
  const groupId = str(pick(d, ['groupId', 'group_id', 'id'])).trim();
  if (!groupId) throw new HttpsError('invalid-argument', 'معرّف المجموعة مطلوب');
  const bookingId = str(pick(d, ['bookingId', 'booking_id'])).trim();
  if (!bookingId) throw new HttpsError('invalid-argument', 'الحجز غير محدد');
  const { gRef, g } = await liveRefs(groupId);
  if (str(g.ownerUid) !== uid && !(await isAdminUid(uid))) throw new HttpsError('permission-denied', 'صاحب المجموعة أو الأدمن فقط');

  const bRef = gRef.collection('liveBookings').doc(bookingId);
  const bSnap = await bRef.get();
  if (!bSnap.exists) throw new HttpsError('not-found', 'الحجز غير موجود');
  const b = bSnap.data() || {};
  if (str(b.status) === 'closed') {
    return { ok: true, already: true, refund: 0, charged: num(b.charged || b.cost), reason: '', undoText: LIVE_TEXTS.undo, earlyEndText: LIVE_TEXTS.earlyEnd };
  }
  const attendeesActual = Math.max(0, num(pick(d, ['attendeesActual'])) || 0);
  const endedEarly = d.endedEarly === true;
  const fullDuration = d.fullDuration !== false;
  const cost = num(b.cost);
  let refund = 0;
  let reason = '';
  if (endedEarly || !fullDuration) { refund = 0; reason = 'ended_early'; }
  else if (attendeesActual > 0 && attendeesActual < num(b.attendees)) {
    const perAttendee = num(b.attendees) > 0 ? cost / num(b.attendees) : 0;
    refund = round2(perAttendee * (num(b.attendees) - attendeesActual));
    reason = 'fewer_attendees';
  }
  const charged = round2(cost - refund);

  await db.runTransaction(async (t) => {
    const st = (await t.get(gRef.collection('liveCredit').doc('state'))).data() || {};
    const avail = num(st.available);
    const reserved = Math.max(0, num(st.reserved) - cost);
    t.set(gRef.collection('liveCredit').doc('state'), { available: round2(avail + refund), reserved: round2(reserved) }, { merge: true });
    t.set(bRef, {
      status: 'closed', attendeesActual, endedEarly, fullDuration,
      refund, charged, endReason: reason, endedAtMs: nowMs(), endedAt: FV.serverTimestamp(), endedBy: uid,
    }, { merge: true });
    t.set(gRef.collection('liveLog').doc(), {
      kind: 'spend', amount: -charged, availableAfter: round2(avail + refund), atMs: nowMs(), by: uid, bookingId, paymentId: '', orderNumber: '',
    });
    if (refund > 0) {
      t.set(gRef.collection('liveLog').doc(), { kind: 'refund', amount: refund, availableAfter: round2(avail + refund), atMs: nowMs(), by: uid, bookingId, paymentId: '', orderNumber: '' });
    }
  });
  return { ok: true, refund, charged, reason, undoText: LIVE_TEXTS.undo, earlyEndText: LIVE_TEXTS.earlyEnd };
});
