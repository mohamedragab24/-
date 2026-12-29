/**
 * مصادقة مسارات الدفع: توكن Firebase للمستخدم، وصلاحية أدمن/موظف مالية للإدارة.
 * مفيش أي مسار إداري بيشتغل بسر مشترك.
 */
const admin = require('firebase-admin');

class AuthError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

/** يرجّع { uid, token } أو يرمي AuthError. */
async function requireUser(req) {
  const header = req.headers.get('authorization') || '';
  if (!header.startsWith('Bearer ')) throw new AuthError('unauthenticated', 'لازم تسجل الدخول أولاً');
  try {
    const decoded = await admin.auth().verifyIdToken(header.slice(7));
    return { uid: decoded.uid, token: decoded };
  } catch (e) {
    throw new AuthError('unauthenticated', 'انتهت الجلسة، سجّل الدخول من جديد');
  }
}

/** هل المستخدم أدمن أو موظف بقسم المالية؟ */
async function isFinanceAdmin(uid) {
  const snap = await admin.firestore().collection('users').doc(String(uid)).get();
  const u = snap.data() || {};
  if (u.isAdmin === true || u.role === 'admin') return true;
  const sections = Array.isArray(u.staffSections) ? u.staffSections.map((s) => String(s)) : [];
  return u.isStaff === true && u.status !== 'disabled' && sections.includes('finance');
}

async function requireAdmin(req) {
  const user = await requireUser(req);
  if (!(await isFinanceAdmin(user.uid))) throw new AuthError('permission-denied', 'ليس لديك صلاحية إدارة الدفع');
  return user;
}

module.exports = { AuthError, requireUser, requireAdmin, isFinanceAdmin };
