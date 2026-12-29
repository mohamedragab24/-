import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

// eslint-disable-next-line @typescript-eslint/no-var-requires
const adapter = require("../../../../server/payments/adapter.js");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { requireUser, AuthError } = require("../../../../server/payments/auth.js");

/**
 * POST /api/payments/intent
 * Authorization: Bearer <Firebase ID token>
 * Body: { service, refId, meta?, method?, source?, idempotencyKey? }
 *
 * المبلغ بيتحدد على السيرفر — أي مبلغ في الـbody بيتجاهل.
 */
export async function POST(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const body = await req.json().catch(() => ({} as any));
    const service = String(body?.service || "").trim();
    const refId = String(body?.refId || "").trim();
    if (!service) return NextResponse.json({ ok: false, error: "invalid/service", message: "الخدمة مطلوبة" }, { status: 400 });

    const res = await adapter.createIntent({
      uid: user.uid,
      service,
      refId,
      meta: body?.meta && typeof body.meta === "object" ? body.meta : {},
      method: String(body?.method || "card"),
      source: String(body?.source || "web"),
      idempotencyKey: String(body?.idempotencyKey || ""),
      customer: {
        name: body?.customer?.name || user.token?.name || "",
        email: body?.customer?.email || user.token?.email || "",
        phone: body?.customer?.phone || "",
      },
    });
    return NextResponse.json({ ok: true, ...res });
  } catch (e: any) {
    if (e instanceof AuthError) return NextResponse.json({ ok: false, error: e.code, message: e.message }, { status: 401 });
    const code = String(e?.code || "internal");
    const status = code.startsWith("config/") ? 503 : code === "not-found" ? 404 : code.startsWith("invalid/") || code.startsWith("failed") ? 400 : code === "permission-denied" ? 403 : 500;
    return NextResponse.json({ ok: false, error: code, message: String(e?.message || e), detail: e?.detail || null }, { status });
  }
}
