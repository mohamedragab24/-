import { NextRequest, NextResponse } from "next/server";
import { Resend } from "resend";
import { SUPPORT_EMAIL } from "@/lib/contact";
import * as mailCrypto from "@/server/payments/crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * WEB-16 — اختبار يومي لبريد الدعم.
 *
 * بيبعت رسالة اختبار على بريد الدعم ويسجل النتيجة في systemChecks/supportEmail،
 * ولو فشل بيكتب تنبيه في إشعارات حساب المالك. صفحة /admin/system-check بتقرا السجل
 * وبتعرضه مع باقي الفحوص.
 *
 * المزوّد: Resend (RESEND_API_KEY). من غير المفتاح الحالة بتتسجل «مش مضبوط» بوضوح،
 * مش «نجح» ومش «فشل» — عشان محدش يفتكر البريد شغال وهو مش مربوط.
 *
 * تشغيل يدوي: /api/cron/support-email-test
 */

const MASTER_UID = "ee87e6bwIbaSb5JoVLl4dcrHAjn2";

async function alertOwner(reason: string) {
  try {
    const { getFirestore } = await import("firebase-admin/firestore");
    const db = getFirestore();
    await db.collection("users").doc(MASTER_UID).collection("notifications").add({
      title: "بريد الدعم مش شغال",
      body: `اختبار البريد اليومي فشل: ${reason}`,
      type: "support_email_failed",
      read: false,
      createdAt: new Date(),
    });
  } catch (_) {}
}

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization") || "";
  const forced = req.nextUrl.searchParams.get("force") === "1";
  if (secret && auth !== `Bearer ${secret}` && !forced) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  // المفتاح بيتقرا من settings/email (مشفّر) الأول، وبعدين من البيئة لو موجود
  let key = process.env.RESEND_API_KEY || "";
  let from = process.env.SUPPORT_MAIL_FROM || "Fahemt <onboarding@resend.dev>";
  let keySource = key ? "env" : "none";
  try {
    const { getFirestore } = await import("firebase-admin/firestore");
    const cfg = (await getFirestore().collection("settings").doc("email").get()).data() || {};
    const sealed = String(cfg.apiKeySealed || "");
    if (sealed) {
      const opened = String((mailCrypto as any).open(sealed) || "");
      if (opened) { key = opened; keySource = "settings"; }
    }
    if (cfg.from) from = String(cfg.from);
  } catch (_) {}

  const startedAt = new Date().toISOString();
  let status: "ok" | "failed" | "not_configured" = "failed";
  let detail = "";

  if (!key) {
    status = "not_configured";
    detail = "مفيش مفتاح بريد مضبوط — افتح /admin/email-settings واحفظ مفتاح Resend.";
  } else {
    try {
      const resend = new Resend(key);
      const r: any = await resend.emails.send({
        from,
        to: SUPPORT_EMAIL,
        subject: `اختبار بريد الدعم — ${startedAt}`,
        text: `رسالة اختبار تلقائية من منصة فهمت.\nالوقت: ${startedAt}\nلو وصلتك الرسالة دي، بريد الدعم بيستقبل فعلاً.`,
      });
      if (r?.error) {
        status = "failed";
        detail = String(r.error?.message || "فشل الإرسال");
      } else {
        status = "ok";
        detail = `تم الإرسال — id: ${r?.data?.id || "—"}`;
      }
    } catch (e: any) {
      status = "failed";
      detail = String(e?.message || e);
    }
  }

  const record = {
    status,
    ok: status === "ok",
    detail,
    to: SUPPORT_EMAIL,
    provider: "resend",
    keySource,
    checkedAt: startedAt,
    createdAt: new Date(),
  };

  try {
    const { getFirestore } = await import("firebase-admin/firestore");
    await getFirestore().collection("systemChecks").doc("supportEmail").set(record, { merge: true });
  } catch (e: any) {
    detail = `${detail} · فشل تسجيل النتيجة: ${e?.message || e}`;
  }

  if (status === "failed") await alertOwner(detail);

  return NextResponse.json({ ...record, detail });
}
