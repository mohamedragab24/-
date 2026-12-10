import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { diagnose } = require("../../../../server/diagnostics.js");

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * يبعت إشعار تليجرام لأول معرّف في TELEGRAM_ALLOWED_CHAT_IDS بعد أي دفعة تصل من التطبيق.
 * أي فشل هنا (توكن/شبكة/تليجرام) بيتكتب في اللوج وبيتجاهل — نتيجة الـingest وردّها مايتأثروش.
 */
async function notifyPayment(pv: any, result: any) {
  try {
    const ids = String(process.env.TELEGRAM_ALLOWED_CHAT_IDS || "8848955240")
      .split(",").map((s) => s.trim()).filter(Boolean);
    const chatId = ids[0];
    if (!chatId || !process.env.TELEGRAM_BOT_TOKEN) return;

    const p = result?.parsed || {};
    const lines: string[] = ["💳 دفعة وصلت من التطبيق"];
    if (p.amount != null && p.amount !== "") lines.push(`المبلغ: ${p.amount}`);
    if (p.phone) lines.push(`الرقم: ${p.phone}`);
    if (p.txId) lines.push(`رقم العملية: ${p.txId}`);
    if (result?.provider) lines.push(`المزود: ${result.provider}`);

    if (Array.isArray(result?.confirmed) && result.confirmed.length) {
      const orders = Array.isArray(result?.orders) ? result.orders.filter(Boolean) : [];
      lines.push(`✅ اتأكد طلب${orders.length ? `: ${orders.join(", ")}` : ""}`);
    } else if (result?.providerMismatchRejected) {
      lines.push("⚠️ مرفوضة: طريقة الدفع مش مطابقة للطلب");
    } else if (result?.rejectedDuplicate) {
      lines.push("🔁 العملية مستخدمة قبل كده — مش هتتأكد تاني");
    } else if (result?.ignored) {
      lines.push(`⚠️ مرفوضة: ${result.reason || "غير مقبولة"}`);
    } else if (result?.parseOk === false) {
      lines.push("⚠️ مش قادر أقرا المبلغ/الرقم/الوقت من الرسالة");
    } else {
      lines.push("⏳ مستنية طلب مطابق");
    }

    await pv.telegramReply(chatId, lines.join("\n"));
  } catch (e: any) {
    console.error("ingest notify failed", e);
  }
}

/**
 * مدخل بديل مباشر: لو تطبيق قراءة الرسائل (sms-payment) يستطيع إرسال POST مباشرة بدل تليجرام.
 * POST /api/payments/ingest   Header: x-ingest-secret: <PAYMENT_INGEST_SECRET>
 * Body: { "text": "نص رسالة التحويل", "id": "معرّف فريد اختياري" }
 */
export async function POST(req: NextRequest) {
  const secret = process.env.PAYMENT_INGEST_SECRET;
  const given = req.headers.get("x-ingest-secret") || "";
  if (!secret) {
    return NextResponse.json({ ok: false, error: "config/ingest-secret-missing", message: "PAYMENT_INGEST_SECRET غير مضبوط على السيرفر", cause: "المتغير غير موجود في Vercel أو لم تعمل Redeploy.", fix: "أضف PAYMENT_INGEST_SECRET في Vercel بنفس القيمة الموجودة في تطبيق البوابة (الإعدادات)، ثم Redeploy." }, { status: 500 });
  }
  const ok = given.length === secret.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(secret));
  if (!ok) {
    return NextResponse.json({ ok: false, error: "auth/bad-secret", message: given ? "السر المرسل من التطبيق لا يطابق السر على السيرفر" : "التطبيق لم يرسل السر", cause: "قيمة PAYMENT_INGEST_SECRET في Vercel تختلف عن القيمة المخزنة في تطبيق البوابة.", fix: "اجعل القيمة واحدة في الاثنين: تطبيق البوابة ← الإعدادات ← سر الربط، و Vercel ← PAYMENT_INGEST_SECRET (ثم Redeploy)." }, { status: 401 });
  }

  const body = await req.json().catch(() => ({} as any));
  const text = String(body?.text || "");
  if (!text) return NextResponse.json({ ok: false, error: "text is required" }, { status: 400 });

  try {
    require("../../../../server/functions/index.js");
    const pv = require("../../../../server/functions/payment-verify.js");
    const id = String(body?.id || crypto.createHash("sha256").update(text).digest("hex").slice(0, 32));
    const result = await pv.ingestPaymentMessage({ text, docId: `ing_${id}`, dateMs: Date.now(), source: "ingest" });
    // نفس الرسالة لو وصلت مرتين، ingestPaymentMessage بيرجع duplicate — فمفيش إشعار مكرر.
    if (!result?.duplicate) await notifyPayment(pv, result);
    return NextResponse.json({ ok: true, ...result });
  } catch (e: any) {
    console.error("ingest failed", e);
    const d = diagnose(e, { stage: "init" });
    return NextResponse.json({ ok: false, error: d.code, message: d.message, cause: d.cause, fix: d.fix, technical: d.technical }, { status: 500 });
  }
}
