/**
 * تهيئة firebase-admin مرة واحدة عند بدء تشغيل السيرفر.
 *
 * كل راوتس /api/* (و/api/fn اللي كل الدوال بتعدي منه) بتحتاج admin مهيّأ قبل
 * أي admin.firestore()/auth(). قبل كده كانت كل راوت بتفشل بـ
 * «The default Firebase app does not exist» لو مكتبتش التهيئة بنفسها.
 * التهيئة idempotent وآمنة: لو مفيش مفتاح في البيئة بنتجاهل بهدوء.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { ensureServerAdmin } = require("./lib/server-admin");
    ensureServerAdmin();
    console.log("[instrumentation] firebase-admin ready");
  } catch (e: any) {
    console.error("[instrumentation] firebase-admin init failed:", e?.message || e);
  }
}
