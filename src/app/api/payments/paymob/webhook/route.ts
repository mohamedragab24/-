import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// eslint-disable-next-line @typescript-eslint/no-var-requires
const adapter = require("../../../../../server/payments/adapter.js");

/**
 * POST /api/payments/paymob/webhook?hmac=<hmac>
 * ويب هوك باي موب (Transaction Processed Callback).
 * - التحقق من HMAC إجباري قبل أي قراءة أو كتابة.
 * - 200 يعني «استلمت» فباي موب مش هتعيد؛ 401 للـHMAC الغلط؛ 500 لنقص إعدادات.
 * - العملية idempotent على رقم عملية المزوّد.
 */
export async function POST(req: NextRequest) {
  const hmac = req.nextUrl.searchParams.get("hmac") || "";
  let payload: any = null;
  try {
    payload = await req.json();
  } catch (_) {
    return NextResponse.json({ ok: false, error: "invalid/json" }, { status: 400 });
  }
  const receivedHmac = hmac || String(payload?.hmac || "");
  try {
    const res = await adapter.handleProviderEvent({ payload, hmac: receivedHmac, mode: "post" });
    const status = res?.ok ? 200 : Number(res?.httpStatus || 400);
    return NextResponse.json(res, { status });
  } catch (e: any) {
    console.error("paymob webhook failed", e);
    return NextResponse.json({ ok: false, error: String(e?.code || "internal"), message: String(e?.message || e) }, { status: 500 });
  }
}
