import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { verifyIngestSecret } = require("../../../../server/payments/ingest-auth.js");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const admin = require("firebase-admin");

/**
 * POST /api/payments/ingest   Header: x-ingest-secret: <سر>
 * Body: { text } أو { txId, amount, phone, provider, at, text, id }
 *
 * بعد فصل بوت «فهمت بايمنت»: المسار ده **مش بيفعّل أي حاجة**. بيسجّل إيصال
 * تحويل في paymentReceipts للمراجعة فقط، والاعتماد بيتم من شاشة «مراجعة العمليات»
 * في لوحة التحكم (وبعدها بس يتكتب سطر الدفتر ويتفعّل الاستحقاق).
 *
 * قبول أكتر من سر: السر الحالي + أي سر قديم معلَّم deprecated، عشان تدوير
 * PAYMENT_INGEST_SECRET (اتكشف في APK عام) يحصل من غير تعطيل أي عميل.
 * مفيش أي إشعار تليجرام ولا اعتماد تلقائي.
 */
export async function POST(req: NextRequest) {
  const given = req.headers.get("x-ingest-secret") || "";
  let check: any;
  try {
    check = await verifyIngestSecret(given);
  } catch (e: any) {
    return NextResponse.json({ ok: false, error: "config/settings-read-failed", message: String(e?.message || e) }, { status: 500 });
  }
  if (!check.ok) {
    const status = check.reason === "config/no-secrets" ? 503 : check.reason === "disabled" ? 503 : 401;
    const messages: Record<string, string> = {
      "config/no-secrets": "مفيش أي سر مضبوط لمسار ingest في إعدادات الدفع",
      disabled: "مسار ingest متوقف من إعدادات الدفع",
      "missing/secret": "الطلب لم يرسل x-ingest-secret",
      "auth/bad-secret": "السر المرسل لا يطابق أي سر مفعّل",
    };
    return NextResponse.json({ ok: false, error: check.reason, message: messages[check.reason] || "غير مصرح" }, { status });
  }

  let body: any = {};
  try { body = await req.json(); } catch (_) { return NextResponse.json({ ok: false, error: "invalid/json" }, { status: 400 }); }

  const text = String(body?.text || "").slice(0, 2000);
  const txId = String(body?.txId || "").trim().slice(0, 120);
  if (!text && !txId) return NextResponse.json({ ok: false, error: "invalid/body", message: "text أو txId مطلوب" }, { status: 400 });

  const db = admin.firestore();
  const id = String(body?.id || "").trim() || crypto.createHash("sha256").update(`${txId}|${text}`).digest("hex").slice(0, 32);
  const ref = db.collection("paymentReceipts").doc(`ing_${id}`);
  const existing = await ref.get();
  if (existing.exists) {
    return NextResponse.json({ ok: true, duplicate: true, recorded: false, review: "pending", deprecatedSecret: check.deprecated === true });
  }

  await ref.set({
    source: "ingest",
    secretId: String(check.secretId || ""),
    deprecatedSecret: check.deprecated === true,
    text,
    txId,
    amount: body?.amount === undefined || body?.amount === null ? null : Number(body.amount),
    phone: String(body?.phone || "").slice(0, 30),
    provider: String(body?.provider || "").slice(0, 60),
    atMs: Number(body?.at) || Date.now(),
    status: "pending_review",
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  });

  return NextResponse.json({
    ok: true,
    recorded: true,
    duplicate: false,
    review: "pending",
    deprecatedSecret: check.deprecated === true,
    message: "تم تسجيل الإيصال للمراجعة. التفعيل بيتم من شاشة مراجعة العمليات بعد الاعتماد.",
  });
}
