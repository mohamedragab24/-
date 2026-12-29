import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

// eslint-disable-next-line @typescript-eslint/no-var-requires
const adapter = require("../../../../../server/payments/adapter.js");

/** GET /api/payments/paymob/return — صفحة رجوع باي موب (كل البيانات في الـquery + hmac). */
export async function GET(req: NextRequest) {
  const params: Record<string, string> = {};
  req.nextUrl.searchParams.forEach((v, k) => { if (k !== "hmac") params[k] = v; });
  const hmac = req.nextUrl.searchParams.get("hmac") || "";
  let status = "pending";
  let paymentId = "";
  try {
    const res = await adapter.handleProviderEvent({ payload: params, hmac, mode: "get" });
    paymentId = String(res?.paymentId || "");
    if (res?.paid) status = "paid";
    else if (res?.refunded) status = "refunded";
    else if (!res?.ok) status = "unverified";
  } catch (e: any) {
    console.error("paymob return failed", e);
    status = "error";
  }
  const url = new URL("/checkout/result", req.nextUrl.origin);
  if (paymentId) url.searchParams.set("paymentId", paymentId);
  url.searchParams.set("status", status);
  return NextResponse.redirect(url, { status: 303 });
}
