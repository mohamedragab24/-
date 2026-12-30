import { NextRequest, NextResponse } from "next/server";
import { ensureServerAdmin } from "@/lib/server-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// eslint-disable-next-line @typescript-eslint/no-var-requires
const adapter = require("../../../../server/payments/adapter.js");

/**
 * GET /api/cron/payments-reconcile — Vercel Cron (Authorization: Bearer CRON_SECRET).
 * شبكة أمان: يسأل باي موب عن العمليات المعلّقة اللي الـwebhook بتاعها ممكن يكون ضاع،
 * ويحوّل القديم لـexpired. مش بيعتمد أي تحويل يدوي — ده من شاشة المراجعة بس.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    ensureServerAdmin();
    const reconcile = await adapter.reconcilePending({ limit: 25 });
    const expire = await adapter.expireStalePayments({ olderThanMinutes: 90 });
    return NextResponse.json({ ok: true, reconcile, expire });
  } catch (e: any) {
    console.error("payments reconcile failed", e);
    return NextResponse.json({ ok: false, error: String(e?.message || e) }, { status: 500 });
  }
}
