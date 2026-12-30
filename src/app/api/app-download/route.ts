import { NextRequest, NextResponse } from "next/server";
import { ensureServerAdmin } from "@/lib/server-admin";
import crypto from "crypto";
import * as r2 from "@/server/functions/r2";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * WEB-05 — تحميل التطبيق من المنصة نفسها.
 *
 * GET /api/app-download?platform=android|windows
 *   - meta=1  → JSON ببيانات الإصدار (نسخة/حجم/بصمة) بدون رابط
 *   - غير كده → 302 على رابط R2 موقّع صالح 15 دقيقة
 *
 * مفيش أي رابط لموقع أو متجر خارجي، ومفيش قراءة من GitHub API.
 */

const PLATFORMS = {
  android: { key: "apps/fahemt-android.apk", label: "أندرويد (APK)" },
  windows: { key: "apps/fahemt-windows.exe", label: "ويندوز (exe)" },
};

async function readRelease(platform: string) {
  const { getFirestore } = await import("firebase-admin/firestore");
  const snap = await getFirestore().collection("appReleases").doc(platform).get();
  return snap.exists ? (snap.data() as any) : null;
}

export async function GET(req: NextRequest) {
  try { ensureServerAdmin(); } catch (e: any) { console.error("[app-download] admin init", e?.message || e); }
  const platform = String(req.nextUrl.searchParams.get("platform") || "").toLowerCase();
  const meta = PLATFORMS[platform as keyof typeof PLATFORMS];
  if (!meta) return NextResponse.json({ error: "platform غير معروف" }, { status: 400 });

  let rel: any = null;
  try { rel = await readRelease(platform); } catch (e: any) {
    return NextResponse.json({ error: "تعذر قراءة سجل الإصدارات" }, { status: 500 });
  }

  if (!rel?.r2Key) {
    return NextResponse.json(
      { available: false, platform, label: meta.label, message: "الإصدار مش متاح للتحميل حاليًا" },
      { status: 404 },
    );
  }

  if (req.nextUrl.searchParams.get("meta") === "1") {
    return NextResponse.json({
      available: true,
      platform,
      label: meta.label,
      version: rel.version || "",
      size: Number(rel.size || 0),
      sha256: rel.sha256 || "",
      publishedAt: rel.publishedAt || "",
    });
  }

  const expiresSeconds = 900;
  let url = "";
  try {
    const signed = (r2 as any).presignedUrl({ method: "GET", key: rel.r2Key, expiresSeconds });
    // presignedUrl بيرجّع { url, contentType, expiresAtMs } — مش string
    url = typeof signed === "string" ? signed : String(signed?.url || "");
  } catch (e: any) {
    const msg = String(e?.message || e);
    console.error("[app-download] presign failed:", msg);
    const missing = ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"].filter((k) => !process.env[k]);
    return NextResponse.json({ error: "إعدادات التخزين غير مكتملة", missing, reason: msg.slice(0, 120) }, { status: 500 });
  }

  let res: NextResponse;
  try {
    res = NextResponse.redirect(url, 302);
  } catch (e: any) {
    const msg = String(e?.message || e);
    console.error("[app-download] redirect failed:", msg, "urlLen", String(url).length);
    return NextResponse.json({ error: "تعذر إنشاء رابط التحميل", reason: msg.slice(0, 120), urlLen: String(url).length, urlHead: String(url).slice(0, 60) }, { status: 500 });
  }
  res.headers.set("Cache-Control", "no-store");
  res.headers.set("X-App-Version", String(rel.version || ""));
  if (rel.sha256) res.headers.set("X-App-Sha256", String(rel.sha256));
  res.headers.set("X-Expires-In", String(expiresSeconds));
  // بصمة عشوائية صغيرة عشان كل تحميل ياخد رابط موقّع جديد
  res.headers.set("X-Download-Id", crypto.randomBytes(6).toString("hex"));
  return res;
}
