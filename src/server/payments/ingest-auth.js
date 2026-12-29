/**
 * التحقق من سر مسار ingest مع دعم تدوير المفاتيح.
 *
 * السبب: PAYMENT_INGEST_SECRET اتكشف في APK عام، فالتدوير لازم يحصل من غير
 * ما نعطّل أي عميل لسه بيستخدم السر القديم. لذلك المسار بيقبل أكتر من سر:
 *   - active       : السر الحالي
 *   - deprecated   : سر قديم لسه مقبول (معلَّم) — يُرفض تلقائيًا لو الإعدادات فيها
 *                    ingest.allowDeprecated = false
 * المقارنة دايمًا timing-safe.
 */
const crypto = require('crypto');
const { loadPaymentSettings } = require('./settings');

function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''), 'utf8');
  const y = Buffer.from(String(b || ''), 'utf8');
  if (!x.length || x.length !== y.length) return false;
  try { return crypto.timingSafeEqual(x, y); } catch (_) { return false; }
}

/**
 * يرجّع { ok, secretId, deprecated, reason }.
 * reason: ok | missing/secret | config/no-secrets | auth/bad-secret
 */
async function verifyIngestSecret(given) {
  const cfg = await loadPaymentSettings();
  if (!cfg.ingest.enabled) return { ok: false, reason: 'disabled' };
  const list = (cfg.ingest.secrets || []).filter((s) => s.secret);
  if (!list.length) return { ok: false, reason: 'config/no-secrets' };
  if (!given) return { ok: false, reason: 'missing/secret' };
  for (const s of list) {
    if (safeEqual(given, s.secret)) {
      return { ok: true, secretId: s.id, deprecated: s.status === 'deprecated', reason: 'ok' };
    }
  }
  return { ok: false, reason: 'auth/bad-secret' };
}

module.exports = { verifyIngestSecret, safeEqual };
