/**
 * حماية المعرّفات (P0) — أصل سجل `istifhams/undefined` التالف:
 * أي معرّف جاي من العميل وبيتحوّل لـdoc id لازم يتحقق قبل أي قراءة/كتابة.
 * السبب الأصلي: عميل بيبعت `String(undefined)` = النص "undefined"، والكود كان بيحوّله
 * لـ`doc('undefined')` ويكتب عليه (المستند اتكتب فعلاً 2026-12-30T22:22Z واتمسح).
 *
 * القواعد:
 *  - optionalId(value, name): فاضي/غايب ⇒ '' (نفس سلوك `String(x || '').trim()` القديم)،
 *    لكن أي قيمة تالفة ("undefined" و"null" و"nan" و"false" و"true" و"[object Object]" …)
 *    أو فيها مسافات/محارف تحكم ⇒ HttpsError('invalid-argument') بدل ما تتكتب.
 *  - requireId(value, name): زي optionalId بس الفاضي كمان خطأ (للدوال اللي المستند إلزامي فيها).
 *  - assertPayloadIds(data, fn): شبكة أمان على مستوى الـdispatch في /api/fn — بترفض أي حقل
 *    شكله معرّف (id / uid / *Id / *Ids) وقيمته تالفة، لأي دالة على السيرفر.
 */
const { HttpsError } = require('./shim').https;

const JUNK = new Set([
  'undefined', 'null', 'nan', 'infinity', 'false', 'true', '[object object]',
  'none', 'nil', 'n/a', 'na', '{}', '[]', 'object object',
]);

const ID_KEY = /(^id$|^uid$|(Id|ID|Ids|IDs|uid|Uid|UID)$)/;

/** نص معرّف سليم؟ (نفس فضاء Firestore: بدون مسافات/سلاش/محارف تحكم، طول معقول) */
function isCleanId(s) {
  if (typeof s !== 'string') return false;
  if (!s || s.length > 200) return false;
  if (JUNK.has(s.trim().toLowerCase())) return false;
  if (/\s/.test(s)) return false;
  if (s.includes('/')) return false;
  if (s === '.' || s === '..') return false;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(s)) return false;
  return true;
}

/** يحوّل قيمة جاية من العميل لنص معرّف، أو يرفض بـinvalid-argument. */
function normalizeId(value, name, { required }) {
  if (value === undefined || value === null) {
    if (required) throw new HttpsError('invalid-argument', `المعرّف مطلوب: ${name}`);
    return '';
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new HttpsError('invalid-argument', `معرّف غير صالح: ${name}`);
    value = String(value);
  }
  if (typeof value !== 'string') {
    throw new HttpsError('invalid-argument', `معرّف غير صالح: ${name}`);
  }
  const s = value.trim();
  if (!s) {
    if (required) throw new HttpsError('invalid-argument', `المعرّف مطلوب: ${name}`);
    return '';
  }
  if (!isCleanId(s)) throw new HttpsError('invalid-argument', `معرّف غير صالح: ${name}`);
  return s;
}

const optionalId = (value, name = 'id') => normalizeId(value, name, { required: false });
const requireId = (value, name = 'id') => normalizeId(value, name, { required: true });

/** شبكة أمان عامة: تفحص كل حقل شكله معرّف في payload الدالة. */
function assertPayloadIds(data, fnName = '') {
  if (!data || typeof data !== 'object') return;
  for (const key of Object.keys(data)) {
    if (!ID_KEY.test(key)) continue;
    const v = data[key];
    if (v === undefined || v === null) continue;
    if (Array.isArray(v)) {
      for (const item of v) {
        if (item === undefined || item === null || item === '') continue;
        if (typeof item === 'number' && Number.isFinite(item)) continue;
        if (!isCleanId(item)) {
          throw new HttpsError('invalid-argument', `معرّف غير صالح في ${fnName || 'الطلب'}: ${key}`);
        }
      }
      continue;
    }
    if (typeof v === 'number' && Number.isFinite(v)) continue;
    if (typeof v === 'boolean' || typeof v === 'object') {
      throw new HttpsError('invalid-argument', `معرّف غير صالح في ${fnName || 'الطلب'}: ${key}`);
    }
    if (typeof v === 'string') {
      const s = v.trim();
      if (!s) continue;
      if (!isCleanId(s)) throw new HttpsError('invalid-argument', `معرّف غير صالح في ${fnName || 'الطلب'}: ${key}`);
      continue;
    }
    throw new HttpsError('invalid-argument', `معرّف غير صالح في ${fnName || 'الطلب'}: ${key}`);
  }
}

module.exports = { isCleanId, optionalId, requireId, assertPayloadIds };
