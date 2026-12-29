import { NextRequest, NextResponse } from "next/server";
import * as paymentsReconcile from "../payments-reconcile/route";
import * as sessionLifecycle from "../session-lifecycle/route";
import * as checkAppRelease from "../check-app-release/route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * نقطة الكرون الوحيدة المسجلة في vercel.json (كل ساعة).
 *
 * السبب: خطة Vercel Hobby بتسمح بعدد محدود من الـcrons، فبدل ٤ مداخل بنسجّل واحد
 * وبوّابة زمنية جوه الراوت بتقرر مين بيتنفذ في الساعة دي. المنطق نفسه ما اتغيّرش:
 * كل job بيتنفذ عن طريق نفس الـroute بتاعه (نفس الدالة، نفس الـCRON_SECRET، نفس النتيجة).
 *
 * الجدول (UTC):
 *  - payments-reconcile : كل ساعة.
 *  - session-lifecycle  : كل ٦ ساعات عند الساعات 0/6/12/18.
 *  - check-app-release  : كل ٦ ساعات عند الساعات 3/9/15/21 (متفرّقة عن الجلسات عشان الحمل).
 *  - cleanup-recordings : مش مجدول — دالة _cleanupExpiredRecordings نفسها بتنفذ جوه session-lifecycle،
 *    فجدولتها لوحدها كانت هتكرر نفس الشغل. الراوت باقي للاستخدام اليدوي.
 *
 * تشغيل يدوي: /api/cron/tick?job=payments|sessions|release|all  (بيتخطى بوّابة الوقت، مش الـsecret).
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const hour = new Date().getUTCHours();
  const forced = String(req.nextUrl.searchParams.get("job") || "").trim();
  const force = req.nextUrl.searchParams.get("force") === "1" || !!forced;

  const due = (name: string): boolean => {
    if (forced && forced !== "all") return forced === name;
    if (force) return true;
    if (name === "payments") return true;                 // كل ساعة
    if (name === "sessions") return hour % 6 === 0;        // 0/6/12/18
    if (name === "release") return hour % 6 === 3;         // 3/9/15/21
    return false;
  };

  const jobs: { name: string; run: (r: NextRequest) => Promise<Response> }[] = [
    { name: "payments", run: paymentsReconcile.GET },
    { name: "sessions", run: sessionLifecycle.GET },
    { name: "release", run: checkAppRelease.GET },
  ];

  const auth = req.headers.get("authorization") || "";
  const ran: any[] = [];
  const skipped: string[] = [];

  for (const job of jobs) {
    if (!due(job.name)) { skipped.push(job.name); continue; }
    const started = Date.now();
    let status = 0;
    let body: any = null;
    try {
      const inner = new NextRequest(new URL(`/api/cron/${job.name}`, req.nextUrl.origin), {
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
    console.log(`[cron/tick] ${job.name} status=${status} ${ms}ms`, JSON.stringify(body)?.slice(0, 800));
    ran.push({ job: job.name, status, ms, ok: status >= 200 && status < 300, result: body });
  }

  console.log(`[cron/tick] hour=${hour} ran=${ran.map((r) => r.job).join(",") || "-"} skipped=${skipped.join(",") || "-"}`);
  return NextResponse.json({
    ok: ran.every((r) => r.ok),
    hour,
    ran,
    skipped,
  });
}
