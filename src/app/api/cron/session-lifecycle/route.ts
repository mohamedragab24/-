import { NextRequest, NextResponse } from "next/server";
import { ensureServerAdmin } from "@/lib/server-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * SHR-02 · SHR-07 · SHR-08 — مهام دورية كل 6 ساعات:
 *  - حذف تسجيلات الاستفهام بعد 35 يومًا من ended_at (تسجيلات المجموعات مستثناة — SHR-31).
 *  - تحرير حصص المفهمين المستحقة (14 يومًا من ended_at، وبسقف 35 يومًا لو فيه شكوى مفتوحة).
 *  - تنبيه الإدارة على أي استرداد عدّى مهلة 7 أيام.
 *  - تعبئة offersCount المخزّن لصفحة /browse (SHR-03) — بحد أقصى 50 مستند لكل تشغيل.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    ensureServerAdmin();
    const fns = require("../../../../server/functions/index.js");
    const [cleanup, earnings, refunds, offers] = await Promise.all([
      fns._cleanupExpiredRecordings().catch((e: any) => ({ error: String(e?.message || e) })),
      fns._releaseDueEarnings().catch((e: any) => ({ error: String(e?.message || e) })),
      fns._sweepRefundSla().catch((e: any) => ({ error: String(e?.message || e) })),
      // SHR-03: تعبئة offersCount المخزّن عشان /browse ما يعملش count لكل صف
      fns._backfillOffersCounts(50).catch((e: any) => ({ error: String(e?.message || e) })),
    ]);
    // W-12: تحرير حصص الكورسات بعد مدة الحجز
    const courseEarnings = await fns._releaseDueCourseEarnings().catch((e: any) => ({ error: String(e?.message || e) }));
    return NextResponse.json({ ok: true, cleanup, earnings, refunds, offers, courseEarnings });
  } catch (e: any) {
    console.error("session-lifecycle cron failed", e);
    return NextResponse.json({ ok: false, error: String(e?.message || e) }, { status: 500 });
  }
}
