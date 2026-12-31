import { NextRequest, NextResponse } from "next/server";
import { ensureServerAdmin } from "@/lib/server-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * مهام الصيانة المجدولة — بديل Cloud Functions schedules اللي عمرها ما اتنشرت.
 * ?job=notifications|bans|uploads|entitlements
 * كل المهام idempotent: بتعدّي على المستندات اللي حالتها لسه محتاجة شغل بس.
 *
 * الجدولة الأصلية:
 *   notifications  كل دقيقة   (الحد الأدنى في GitHub Actions ٥ دقايق، فالجدولة الفعلية كل ٥ دقايق)
 *   bans           كل ١٥ دقيقة
 *   uploads        كل ٣٠ دقيقة
 *   entitlements   كل ٦ ساعات
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const job = String(req.nextUrl.searchParams.get("job") || "");
  const allowed = ["notifications", "bans", "uploads", "entitlements"];
  if (!allowed.includes(job)) {
    return NextResponse.json({ error: "unknown job", allowed }, { status: 400 });
  }
  const startedAt = Date.now();
  try {
    ensureServerAdmin();
    const fns = require("../../../../server/functions/index.js");
    let out: any = null;
    if (job === "notifications" || job === "bans") {
      out = await fns._runMaintenanceJob(job);
    } else if (job === "uploads") {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const storage = require("../../../../server/functions/group-storage.js");
      out = { ok: true, job, ...(await storage._storage.sweepUploads()) };
    } else if (job === "entitlements") {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const video = require("../../../../server/functions/video-access.js");
      out = { ok: true, job, ...(await video._video.sweepEntitlementExpiry()) };
    }
    return NextResponse.json({ ...out, ms: Date.now() - startedAt });
  } catch (e: any) {
    console.error("maintenance cron failed", job, e);
    return NextResponse.json({ ok: false, job, error: String(e?.message || e) }, { status: 500 });
  }
}
