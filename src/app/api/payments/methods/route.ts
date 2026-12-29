import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { loadPaymentSettings, publicPaymentConfig, paymobReadiness } = require("../../../../server/payments/settings.js");

/** إعدادات الدفع العامة للواجهة: وسائل الدفع المتاحة + المفتاح العام فقط (بلا أي سر). */
export async function GET() {
  try {
    const cfg = await loadPaymentSettings();
    const ready = paymobReadiness(cfg);
    return NextResponse.json({ ok: true, ...publicPaymentConfig(cfg), missing: ready.missing });
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: String(e?.message || e) }, { status: 500 });
  }
}
