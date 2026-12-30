import { NextRequest, NextResponse } from "next/server";
import { ensureServerAdmin } from "@/lib/server-admin";
import * as sessionLifecycle from "../session-lifecycle/route";
import * as checkAppRelease from "../check-app-release/route";
import * as supportEmailTest from "../support-email-test/route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * كرون كل ٦ ساعات (vercel.json: 0 3,9,15,21 * * *) — المهام الثقيلة، متفرّقة عن كرون الساعة:
 *  - session-lifecycle: كل تشغيل. جواه: حذف تسجيلات الاستفهام بعد ٣٥ يوم، تحرير حصص المفهمين،
 *    وتنبيه الاسترداد اللي عدّى مهلة. وبيعمل كمان _cleanupExpiredRecordings، عشان كده
 *    /api/cron/cleanup-recordings مش مجدول (كان هيكرر نفس الشغل) وباقي للاستخدام اليدوي.
 *  - check-app-release: مرة واحدة في اليوم بس، عند الساعة 3 UTC — بيعمل مسودة تحديث بانتظار موافقة الأدمن.
 *  - support-email-test (WEB-16): مرة واحدة في اليوم بس، عند الساعة 3 UTC — بيبعت رسالة اختبار
 *    على بريد الدعم ويسجل النتيجة في systemChecks/supportEmail. جوه tick6 عشان حد Vercel Hobby
 *    بيسمح بكرونين بس.
 *
 * المنطق ما اتغيّرش: كل job بيتنفذ عن طريق نفس الراوت بتاعه (نفس الدالة، نفس CRON_SECRET).
 * تشغيل يدوي: /api/cron/tick6?job=sessions|release|email|all
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  try { ensureServerAdmin(); } catch (e: any) { console.error("[cron/tick6] admin init failed", e?.message || e); }

  const hour = new Date().getUTCHours();
  const forced = String(req.nextUrl.searchParams.get("job") || "").trim();

  const jobs: { name: string; path: string; run: (r: NextRequest) => Promise<Response>; due: boolean }[] = [
    { name: "sessions", path: "/api/cron/session-lifecycle", run: sessionLifecycle.GET, due: true },
    { name: "release", path: "/api/cron/check-app-release", run: checkAppRelease.GET, due: hour === 3 },
    { name: "email", path: "/api/cron/support-email-test", run: supportEmailTest.GET, due: hour === 3 },
  ];

  const auth = req.headers.get("authorization") || "";
  const ran: any[] = [];
  const skipped: string[] = [];

  for (const job of jobs) {
    const shouldRun = forced === "all" ? true : forced ? forced === job.name : job.due;
    if (!shouldRun) { skipped.push(job.name); continue; }
    const started = Date.now();
    let status = 0;
    let body: any = null;
    try {
      const inner = new NextRequest(new URL(job.path, req.nextUrl.origin), {
        headers: { authorization: auth },
      });
      const res = await job.run(inner);
      status = res.status;
      const text = await res.text();
      try { body = JSON.parse(text); } catch { body = text.slice(0, 800); }
    } catch (e: any) {
      status = 0;
      body = { error: String(e?.message || e) };
    }
    const ms = Date.now() - started;
    console.log(`[cron/tick6] ${job.name} status=${status} ${ms}ms`, JSON.stringify(body)?.slice(0, 800));
    ran.push({ job: job.name, status, ms, ok: status >= 200 && status < 300, result: body });
  }

  console.log(`[cron/tick6] hour=${hour} ran=${ran.map((r) => r.job).join(",") || "-"} skipped=${skipped.join(",") || "-"}`);
  return NextResponse.json({ ok: ran.every((r) => r.ok), hour, ran, skipped });
}
