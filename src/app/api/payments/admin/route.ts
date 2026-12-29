import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// eslint-disable-next-line @typescript-eslint/no-var-requires
const adapter = require("../../../../server/payments/adapter.js");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const settingsAdmin = require("../../../../server/payments/settings-admin.js");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const entitlements = require("../../../../server/payments/entitlements.js");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { requireAdmin, AuthError } = require("../../../../server/payments/auth.js");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const admin = require("firebase-admin");

const fail = (e: any) => {
  if (e instanceof AuthError) {
    return NextResponse.json({ ok: false, error: e.code, message: e.message }, { status: e.code === "permission-denied" ? 403 : 401 });
  }
  const code = String(e?.code || "internal");
  const status = code.startsWith("config/") ? 503 : code === "not-found" ? 404 : code.startsWith("invalid/") || code.startsWith("failed") ? 400 : 500;
  return NextResponse.json({ ok: false, error: code, message: String(e?.message || e) }, { status });
};

/**
 * GET /api/payments/admin?view=settings|payments|ledger|receipts
 * لوحة التحكم فقط (أدمن أو موظف قسم المالية).
 */
export async function GET(req: NextRequest) {
  try {
    await requireAdmin(req);
    const view = String(req.nextUrl.searchParams.get("view") || "payments");
    if (view === "settings") return NextResponse.json(await settingsAdmin.getAdminSettings());

    if (view === "ledger") {
      const rows = await adapter.ledger.listAll({
        uid: req.nextUrl.searchParams.get("uid") || undefined,
        kind: req.nextUrl.searchParams.get("kind") || undefined,
        status: req.nextUrl.searchParams.get("status") || undefined,
        limit: Number(req.nextUrl.searchParams.get("limit") || 100),
      });
      return NextResponse.json({ ok: true, count: rows.length, rows });
    }

    if (view === "receipts") {
      const snap = await admin.firestore().collection("paymentReceipts").orderBy("createdAt", "desc").limit(100).get();
      return NextResponse.json({ ok: true, count: snap.size, receipts: snap.docs.map((d: any) => ({ id: d.id, ...d.data() })) });
    }

    const rows = await adapter.listPayments({
      status: req.nextUrl.searchParams.get("status") || undefined,
      service: req.nextUrl.searchParams.get("service") || undefined,
      provider: req.nextUrl.searchParams.get("provider") || undefined,
      uid: req.nextUrl.searchParams.get("uid") || undefined,
      limit: Number(req.nextUrl.searchParams.get("limit") || 50),
    });
    return NextResponse.json({ ok: true, count: rows.length, payments: rows });
  } catch (e: any) {
    return fail(e);
  }
}

/**
 * POST /api/payments/admin
 * actions:
 *   approve             {paymentId, providerTxId?, note?}
 *   reject              {paymentId, reason}
 *   refund              {paymentId, amount?, reason, skipProvider?}
 *   record-manual       {uid, service, refId, meta?, amount, method, txId?, note?}
 *   save-settings       {patch}
 *   rotate-ingest       {newSecret, keepOld?}
 *   retry-entitlement   {paymentId}
 *   expire-stale        {}
 */
export async function POST(req: NextRequest) {
  try {
    const user = await requireAdmin(req);
    const body = await req.json().catch(() => ({} as any));
    const action = String(body?.action || "").trim();

    if (action === "save-settings") return NextResponse.json(await settingsAdmin.saveAdminSettings(body?.patch || {}, user.uid));
    if (action === "rotate-ingest") return NextResponse.json(await settingsAdmin.rotateIngestSecret({ newSecret: body?.newSecret, actorUid: user.uid, keepOld: body?.keepOld !== false }));
    if (action === "approve") return NextResponse.json(await adapter.approvePayment({ paymentId: body?.paymentId, providerTxId: body?.providerTxId, amount: body?.amount, actorUid: user.uid, note: body?.note }));
    if (action === "reject") return NextResponse.json(await adapter.rejectPayment({ paymentId: body?.paymentId, actorUid: user.uid, reason: body?.reason }));
    if (action === "refund") return NextResponse.json(await adapter.refundPayment({ paymentId: body?.paymentId, amount: body?.amount, reason: body?.reason, actorUid: user.uid, skipProvider: body?.skipProvider === true }));
    if (action === "record-manual") {
      return NextResponse.json(await adapter.recordManualTransfer({
        actorUid: user.uid, uid: body?.uid, service: body?.service, refId: body?.refId,
        meta: body?.meta || {}, amount: body?.amount, method: body?.method, txId: body?.txId, note: body?.note,
        customer: body?.customer || {},
      }));
    }
    if (action === "retry-entitlement") return NextResponse.json(await entitlements.retryEntitlement(body?.paymentId));
    if (action === "expire-stale") return NextResponse.json(await adapter.expireStalePayments({ olderThanMinutes: Number(body?.olderThanMinutes || 60) }));

    return NextResponse.json({ ok: false, error: "invalid/action", message: `إجراء غير معروف: ${action}` }, { status: 400 });
  } catch (e: any) {
    return fail(e);
  }
}
