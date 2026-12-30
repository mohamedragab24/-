import { NextRequest, NextResponse } from "next/server";
import { ensureServerAdmin } from "@/lib/server-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Cron المجموعات: ?job=usage|warnings|billing|freeze|subscriptions (&dry=1 تشغيل تجريبي بدون كتابة). billing/freeze متوقفين إلا بـ GROUP_BILLING_ENABLED=1. */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const job = String(req.nextUrl.searchParams.get("job") || "");
  const dry = req.nextUrl.searchParams.get("dry") === "1";
  if (!["usage", "warnings", "billing", "freeze", "subscriptions"].includes(job)) {
    return NextResponse.json({ error: "unknown job" }, { status: 400 });
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    ensureServerAdmin();
    require("../../../../server/functions/index.js");
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const groups = require("../../../../server/functions/groups.js");
    const out = await groups._runGroupJob(job, { dry });
    return NextResponse.json(out);
  } catch (e: any) {
    console.error("group cron failed", job, e);
    return NextResponse.json({ ok: false, error: String(e?.message || e) }, { status: 500 });
  }
}
