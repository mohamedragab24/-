import { NextRequest, NextResponse } from "next/server";
import { ensureServerAdmin } from "@/lib/server-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * ب-٩: تذكير الحذف (٢٤ ساعة) + الحذف النهائي بعد مهلة ١٤ يوم.
 * بيتنادى من .github/workflows/cron-tick.yml كل ساعة (خطة Vercel Hobby بتمنع cron أكتر من مرة في اليوم).
 * محمي بـCRON_SECRET زي باقي مسارات الكرون.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    // firebase-admin لازم يتهيّأ قبل تحميل index.js (الموديول بينادي admin.firestore() وهو بيتحمّل)
    ensureServerAdmin();
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const fns = require("../../../../server/functions/index.js");
    const result = await fns._purgeScheduledDeletions();
    return NextResponse.json(result);
  } catch (e: any) {
    console.error("purge deletions failed", e);
    return NextResponse.json({ ok: false, error: String(e?.message || e) }, { status: 500 });
  }
}
