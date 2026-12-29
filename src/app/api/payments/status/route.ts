import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

// eslint-disable-next-line @typescript-eslint/no-var-requires
const adapter = require("../../../../server/payments/adapter.js");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { requireUser, AuthError } = require("../../../../server/payments/auth.js");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { verifyIngestSecret } = require("../../../../server/payments/ingest-auth.js");

const LEGACY: Record<string, string> = { pending: "pending", paid: "done", refunded: "not_done", failed: "not_done", expired: "not_done", not_found: "not_found" };

/**
 * POST /api/payments/status
 *  1) المستخدم: Authorization: Bearer <Firebase ID token> + {paymentId} أو {orderNumber}
 *  2) توافق قديم (مهجور): x-ingest-secret + {paymentId|orderNumber|txId}
 */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({} as any));
  const paymentId = String(body?.paymentId || "").trim();
  const orderNumber = String(body?.orderNumber || "").trim();
  if (!paymentId && !orderNumber) return NextResponse.json({ ok: false, error: "invalid/body", message: "paymentId أو orderNumber مطلوب" }, { status: 400 });

  const authHeader = req.headers.get("authorization") || "";
  if (authHeader.startsWith("Bearer ")) {
    try {
      const user = await requireUser(req);
      const res = await adapter.getStatus({ paymentId, orderNumber, uid: user.uid });
      if (res.status === "forbidden") return NextResponse.json({ ok: false, error: "permission-denied" }, { status: 403 });
      if (res.status === "not_found") return NextResponse.json({ ok: false, error: "not-found" }, { status: 404 });
      return NextResponse.json({ ok: true, ...res });
    } catch (e: any) {
      if (e instanceof AuthError) return NextResponse.json({ ok: false, error: e.code, message: e.message }, { status: 401 });
      return NextResponse.json({ ok: false, error: String(e?.code || "internal"), message: String(e?.message || e) }, { status: 500 });
    }
  }

  // مسار قديم بسر مشترك — مقبول للتدوير، لكن بلا أي بيانات حساسة وبيعلّم الرد deprecated.
  const check = await verifyIngestSecret(req.headers.get("x-ingest-secret") || "");
  if (!check.ok) return NextResponse.json({ ok: false, error: check.reason }, { status: 401 });
  const res = await adapter.getStatus({ paymentId, orderNumber });
  if (!res.ok) return NextResponse.json({ ok: false, status: res.status, legacyStatus: LEGACY[res.status] || "not_found", deprecated: true });
  return NextResponse.json({
    ok: true, deprecated: true, deprecatedSecret: check.deprecated === true,
    paymentId: res.paymentId, orderNumber: res.orderNumber, status: res.status,
    legacyStatus: LEGACY[res.status] || res.status, amount: res.amount, service: res.service,
  });
}
