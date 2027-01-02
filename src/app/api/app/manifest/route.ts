import { NextRequest, NextResponse } from "next/server";
import { ensureServerAdmin } from "@/lib/server-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * مانيفست الإصدار العام — اللي التطبيقات بتقراه عشان تعرف فيه تحديث.
 *
 * GET /api/app/manifest?platform=android|windows  (الافتراضي android)
 * بيرجّع: { versionCode, versionName, url, sha256, size, notes, mandatory, apks? }
 *
 * المصدر: مستند appReleases/{platform} + رابط R2 العام. مفيش أي قراءة من GitHub.
 */

const PUBLIC_BASE = process.env.R2_PUBLIC_BASE_URL || "https://fahmny-r2.mohamedragabewiess.workers.dev";
const FALLBACK_KEY: Record<string, string> = {
  android: "apps/fahemt-android.apk",
  windows: "apps/fahemt-windows.exe",
};

function publicUrl(key: string): string {
  const k = String(key || "").replace(/^\/+/, "");
  return k ? `${PUBLIC_BASE.replace(/\/+$/, "")}/${k}` : "";
}

export async function GET(req: NextRequest) {
  try { ensureServerAdmin(); } catch (e: any) { console.error("[app/manifest] admin init", e?.message || e); }
  const platform = String(req.nextUrl.searchParams.get("platform") || "android").toLowerCase();
  if (!FALLBACK_KEY[platform]) return NextResponse.json({ error: "platform غير معروف" }, { status: 400 });

  let rel: any = null;
  try {
    const { getFirestore } = await import("firebase-admin/firestore");
    const snap = await getFirestore().collection("appReleases").doc(platform).get();
    rel = snap.exists ? (snap.data() as any) : null;
  } catch (e: any) {
    return NextResponse.json({ error: "تعذر قراءة سجل الإصدارات" }, { status: 500 });
  }
  if (!rel?.version) {
    return NextResponse.json({ available: false, platform, message: "الإصدار مش متاح حاليًا" }, { status: 404 });
  }

  const key = String(rel.r2Key || FALLBACK_KEY[platform]);
  const apks = rel.apks && typeof rel.apks === "object" ? rel.apks : null;
  const body: Record<string, any> = {
    versionCode: Number(rel.versionCode || 0),
    versionName: String(rel.version || ""),
    url: publicUrl(key),
    sha256: String(rel.sha256 || ""),
    size: Number(rel.size || 0),
    notes: String(rel.notes || ""),
    mandatory: rel.mandatory === true,
    publishedAt: String(rel.publishedAt || ""),
  };
  if (apks) body.apks = apks;
  return NextResponse.json(body, { headers: { "cache-control": "public, max-age=60, stale-while-revalidate=300" } });
}
