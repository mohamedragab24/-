/**
 * شكوى واتساب موجَّهة للحسابات الموثّقة: أسئلة حسب النوع، وربط بجلسة محددة، وبدون أي تحذير تلقائي.
 * الحالة بتتخزن في المحادثة (complaintFlow). الحفظ في whatsappComplaints بحالة new وينتظر قرار أدمن بشري.
 */
const admin = require('firebase-admin');
const crypto = require('crypto');

const db = () => admin.firestore();
const now = () => admin.firestore.FieldValue.serverTimestamp();
const TTL = 30 * 60 * 1000;

const MENU = 'اختار نوع الشكوى بالرقم:\n1) مُفَهِّم أو محاضرة\n2) كورس\n3) جروب\n4) دفع أو استرداد فلوس\n5) موضوع تاني\n6) موضوع كبير: تحويل لخدمة العملاء\nولو غيرت رأيك اكتب «إلغاء».';
const TYPE_BY_NUM = { 1: 'lectures', 2: 'courses', 3: 'groups', 4: 'payments', 5: 'general' };
const STEPS = {
  lectures: [['what', 'إيه اللي حصل بالظبط؟ (مثلا: المُفَهِّم شتمني، اتأخر، ما حضرش...)'], ['when', 'إمتى حصل؟ اكتب اليوم أو التاريخ (مثلا: النهاردة أو امبارح أو 25/11).']],
  courses: [['which', 'اسم الكورس إيه؟'], ['bought', 'اشتريته إمتى تقريبا؟'], ['reason', 'إيه سبب الشكوى؟ (مثلا: عاوز استرجاع الفلوس، المحتوى مش زي الوصف...)']],
  groups: [['which', 'اسم الجروب أو المُفَهِّم؟'], ['what', 'إيه اللي حصل؟'], ['when', 'إمتى حصل؟ اكتب اليوم أو التاريخ.']],
  payments: [['what', 'إيه المشكلة؟ (مثلا: اتخصم مني ومالوش أثر، عاوز استرداد...)'], ['when', 'إمتى حصلت؟ اكتب اليوم أو التاريخ.']],
  general: [['what', 'اكتب شكوتك بالتفاصيل، وإمتى حصلت.']],
};
const STEP_TITLE = { what: 'اللي حصل', when: 'التاريخ', which: 'الكورس/الجروب', bought: 'تاريخ الشراء', reason: 'السبب' };

async function recentSessions(uid) {
  try {
    const snap = await db().collection('istifhams').where('mustafhemId', '==', uid).limit(40).get();
    const rows = snap.docs.map((d) => { const x = d.data() || {}; const t = x.createdAt && x.createdAt.toMillis ? x.createdAt.toMillis() : 0; return { id: d.id, title: String(x.title || 'جلسة').slice(0, 40), mufhemId: String(x.mufhemId || ''), t }; });
    rows.sort((a, b) => b.t - a.t);
    const top = rows.slice(0, 5);
    for (const r of top) {
      try { r.hasRecording = (await db().collection('sessionRecordings').doc(r.id).get()).exists; } catch (_) { r.hasRecording = false; }
      try { const u = r.mufhemId ? (await db().collection('users').doc(r.mufhemId).get()).data() : null; r.mufhemName = (u && (u.fullName || u.name)) || ''; } catch (_) { r.mufhemName = ''; }
    }
    return top;
  } catch (e) { return []; }
}

async function save({ waId, name, linked, type, answers, session }) {
  const ref = 'C' + String(Date.now()).slice(-7) + crypto.randomBytes(1).toString('hex').toUpperCase();
  const text = Object.entries(answers).map(([k, v]) => `${STEP_TITLE[k] || k}: ${v}`).join('\n').slice(0, 2000);
  await db().collection('whatsappComplaints').doc(ref).set({
    ref, phone: waId, contactName: name || '', text, answers, type, userUid: linked.uid, userName: linked.name || '', verified: true, multipleAccounts: false,
    sessionId: session ? session.id : null, sessionTitle: session ? session.title : '', hasRecording: session ? Boolean(session.hasRecording) : false,
    mufhemId: session && session.mufhemId ? session.mufhemId : null, mufhemName: session ? session.mufhemName || '' : '',
    status: 'new', createdAt: now(), createdAtMs: Date.now(),
  });
  try { await db().collection('adminLogs').add({ action: 'whatsapp_complaint', targetUserId: linked.uid, targetUserName: name || waId, details: `شكوى جديدة على واتساب (${ref}) نوع ${type}`, timestamp: now() }); } catch (_) {}
  return ref;
}

/**
 * يعالج رسالة داخل مسار الشكوى. يرجّع:
 *  { reply, flow }  رد + حالة جديدة (flow=null يعني انتهى)
 *  { handoff:true } تحويل لخدمة العملاء
 *  null  مش في مسار
 */
async function turn({ waId, name, text, flow, linked, start }) {
  const t = String(text || '').trim();
  const active = flow && flow.at && Date.now() - flow.at < TTL ? flow : null;
  if (!active) {
    if (!start) return null;
    return { reply: 'آسفين لأي إزعاج 🙏 هنساعدك نسجل الشكوى صح.\n' + MENU, flow: { at: Date.now(), step: 'type', answers: {} } };
  }
  if (/^(الغاء|إلغاء|الغي|إلغي|cancel)$/i.test(t)) return { reply: 'تمام، لغيت الشكوى.', flow: null };
  if (/خدمة العملاء|خدمه العملاء/.test(t)) return { handoff: true, flow: null };
  const f = { ...active, at: Date.now() };
  if (f.step === 'type') {
    const n = Number(String(t).replace(/[^\d٠-٩]/g, '').replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
    if (n === 6) return { handoff: true, flow: null };
    const type = TYPE_BY_NUM[n];
    if (!type) return { reply: 'ما فهمتش اختيارك، اكتب رقم من 1 لـ 6.\n' + MENU, flow: f };
    f.type = type; f.idx = 0; f.step = STEPS[type][0][0];
    return { reply: STEPS[type][0][1], flow: f };
  }
  if (f.step === 'session') {
    const n = Number(String(t).replace(/[^\d]/g, ''));
    let session = null;
    if (n >= 1 && f.sessions && f.sessions[n - 1]) session = f.sessions[n - 1];
    else if (n !== 0) return { reply: 'اكتب رقم الجلسة من القايمة، أو 0 لو مش في جلسة معينة.', flow: f };
    const ref = await save({ waId, name, linked, type: f.type, answers: f.answers, session });
    const rec = session && session.hasRecording ? '\nالجلسة دي ليها تسجيل، وهيتضاف لشكوتك للمراجعة.' : '';
    return { reply: `استلمنا شكوتك ✅\nرقم الشكوى: ${ref}${rec}\nفريق الإدارة هيراجعها، ولا يتم اتخاذ أي إجراء ضد حد قبل مراجعة بشرية. احتفظ بالرقم للمتابعة.`, flow: null };
  }
  if (!t) return { reply: 'اكتب ردك في رسالة نصية من فضلك.', flow: f };
  f.answers = { ...f.answers, [f.step]: t.slice(0, 600) };
  const steps = STEPS[f.type] || STEPS.general;
  const next = steps[(f.idx || 0) + 1];
  if (next) { f.idx = (f.idx || 0) + 1; f.step = next[0]; return { reply: next[1], flow: f }; }
  if (f.type === 'lectures' || f.type === 'groups') {
    const sessions = await recentSessions(linked.uid);
    if (sessions.length) {
      f.step = 'session'; f.sessions = sessions;
      const lines = sessions.map((s, i) => `${i + 1}) ${s.title}${s.mufhemName ? ' مع ' + s.mufhemName : ''}${s.t ? '' : ''}${s.hasRecording ? ' 🎥 ليها تسجيل' : ''}`);
      return { reply: 'دي آخر جلساتك. اختار رقم الجلسة المقصودة لو الشكوى عنها (وتسجيلها هيتضاف للمراجعة)، أو اكتب 0 لو مش في جلسة معينة:\n' + lines.join('\n'), flow: f };
    }
  }
  const ref = await save({ waId, name, linked, type: f.type, answers: f.answers, session: null });
  return { reply: `استلمنا شكوتك ✅\nرقم الشكوى: ${ref}\nفريق الإدارة هيراجعها، ولا يتم اتخاذ أي إجراء ضد حد قبل مراجعة بشرية. احتفظ بالرقم للمتابعة.`, flow: null };
}

module.exports = { turn };
