import { NextRequest, NextResponse } from "next/server";
import { ensureServerAdmin } from "@/lib/server-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Cron يومي: يفحص Releases مستودع التطبيق ويعمل مسودة تحديث بانتظار موافقة الأدمن (لا ينشر شيئًا). */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    ensureServerAdmin();
    const fns = require("../../../../server/functions/index.js");
    const result = await fns._checkRegistryRelease();
    return NextResponse.json(result);
  } catch (e: any) {
    console.error("release check failed", e);
    return NextResponse.json({ ok: false, error: String(e?.message || e) }, { status: 500 });
  }
}
