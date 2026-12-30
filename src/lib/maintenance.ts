/**
 * وضع الصيانة — مصدر واحد لحساب «هل الموقع تحت الصيانة دلوقتي؟».
 * الإعداد محفوظ في Firestore: settings/maintenance
 *
 *   { enabled, startsAtMs, endsAtMs, message, updatedAt }
 *
 * - `enabled` = التشغيل/الإيقاف من الأدمن.
 * - `startsAtMs` = وقت البداية (0 أو فاضي = يبدأ فورًا).
 * - `endsAtMs` = وقت النهاية (0 أو فاضي = لحد ما الأدمن يوقفها).
 * الموقع بيرجع لوحده لما الوقت يخلص، من غير أي كرون: الحساب هنا بالوقت الحالي.
 */
export type MaintenanceState = {
  enabled: boolean;
  startsAtMs: number;
  endsAtMs: number;
  message: string;
  updatedAt: string;
};

export const DEFAULT_MAINTENANCE_MESSAGE =
  "فهمت بيطوّر المنصة دلوقتي عشان تبقى أسرع وأسهل. هنرجع خلال وقت قصير — شكرًا لصبرك.";

export const EMPTY_MAINTENANCE: MaintenanceState = {
  enabled: false,
  startsAtMs: 0,
  endsAtMs: 0,
  message: "",
  updatedAt: "",
};

/** تحويل أي شكل جاي من Firestore لشكل موحّد (أرقام صحيحة، رسالة نصية). */
export function normalizeMaintenance(raw: any): MaintenanceState {
  const d = raw || {};
  const num = (v: any) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  return {
    enabled: d.enabled === true,
    startsAtMs: num(d.startsAtMs),
    endsAtMs: num(d.endsAtMs),
    message: String(d.message || "").slice(0, 400),
    updatedAt: String(d.updatedAt || ""),
  };
}

/** هل الصيانة شغالة الآن؟ (بتحسب النافذة الزمنية) */
export function isMaintenanceActive(state: Partial<MaintenanceState> | null | undefined, now = Date.now()): boolean {
  if (!state || state.enabled !== true) return false;
  const start = Number(state.startsAtMs || 0);
  const end = Number(state.endsAtMs || 0);
  if (start && now < start) return false;
  if (end && now >= end) return false;
  return true;
}

/** الوقت المتبقي بالميلي ثانية (0 لو مفيش نهاية أو خلصت). */
export function maintenanceRemainingMs(state: Partial<MaintenanceState> | null | undefined, now = Date.now()): number {
  const end = Number(state?.endsAtMs || 0);
  if (!end) return 0;
  return Math.max(0, end - now);
}

/** نص العدّاد: «ساعة و٢٣ دقيقة» / «١٢ دقيقة» / «أقل من دقيقة». */
export function formatRemaining(ms: number): string {
  if (ms <= 0) return "";
  const totalMin = Math.floor(ms / 60000);
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  const secs = Math.floor((ms % 60000) / 1000);
  if (days > 0) return `${days} يوم و${hours} ساعة`;
  if (hours > 0) return `${hours} ساعة و${mins} دقيقة`;
  if (mins > 0) return `${mins} دقيقة و${secs} ثانية`;
  return `${secs} ثانية`;
}
