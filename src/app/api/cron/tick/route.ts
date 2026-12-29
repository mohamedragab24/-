import { NextRequest, NextResponse } from "next/server";
import * as paymentsReconcile from "../payments-reconcile/route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * كرون كل ساعة (vercel.json) — مهمة واحدة بس عشان كل استدعاء يفضل قصير
 * ويشتغل جوه حدود خطة Vercel Hobby كمان:
 *  - payments-reconcile: يسأل باي موب عن العمليات المعلّقة ويحوّل القديم لـexpired.
 *
 * المنطق ما اتغيّرش: بيتنفذ عن طريق نفس راوت payments-reconcile (نفس الدالة، نفس CRON_SECRET).
 * باقي المهام الدورية في /api/cron/tick6.
 * تشغيل يدوي: /api/cron/tick?force=1
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const started = Date.now();
  let status = 0;
  let body: any = null;
  try {
    const inner = new NextRequest(new URL("/api/cron/payments-reconcile", req.nextUrl.origin), {
      headers: { authorization: req.headers.get("authorization") || "" },
    });
    const res = await paymentsReconcile.GET(inner);
    status = res.status;
    const text = await res.text();
    try { body = JSON.parse(text); } catch { body = text.slice(0, 800); }
  } catch (e: any) {
    status = 0;
    body = { error: String(e?.message || e) };
  }
  const ms = Date.now() - started;
  const ok = status >= 200 && status < 300;
  console.log(`[cron/tick] payments status=${status} ${ms}ms`, JSON.stringify(body)?.slice(0, 800));
  return NextResponse.json({ ok, ran: [{ job: "payments", status, ms, ok, result: body }] });
}
