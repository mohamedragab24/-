import { NextRequest, NextResponse } from "next/server";
import { ensureServerAdmin } from "@/lib/server-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * تحديث مانيفست إصدار تطبيق من الـCI (بدون رفع الملف — الملف بيترفع على R2 من الـCI).
 *
 * POST /api/admin/manifests
 * Authorization: Bearer <APP_RELEASE_SECRET أو CRON_SECRET>
 * body: { platform: "android"|"windows", version, versionCode?, size?, sha256?, r2Key?|url?, notes?, publishedAt?, apks? }
 *
 * بيكتب مستند appReleases/{platform} — اللي /api/app-download و/api/app/manifest بيقروا منه.
 * الفرق عن /api/releases/app: ده مش بيرفع الملف، بيسجّل بيانات إصدار اترفع خلاص.
 */

const PLATFORMS: Record<string, string> = { android: "android", windows: "windows" };

function keyFromUrl(url: string): string {
  const u = String(url || "").trim();
  if (!u) return "";
  try {
    const p = new URL(u).pathname.replace(/^\/+/, "");
    return decodeURIComponent(p);
  } catch {
    return "";
  }
}

export async function POST(req: NextRequest) {
  try { ensureServerAdmin(); } catch (e: any) { console.error("[admin/manifests] admin init", e?.message || e); }
  const secret = process.env.APP_RELEASE_SECRET || process.env.CRON_SECRET || "";
  const auth = req.headers.get("authorization") || "";
  if (!secret || auth !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  let body: any = {};
  try { body = await req.json(); } catch { return NextResponse.json({ error: "invalid json" }, { status: 400 }); }

  const platform = String(body.platform || "").toLowerCase();
  if (!PLATFORMS[platform]) return NextResponse.json({ error: "platform غير معروف" }, { status: 400 });
  const version = String(body.version || body.versionName || "").trim().slice(0, 40);
  if (!version) return NextResponse.json({ error: "version مطلوب" }, { status: 400 });

  const r2Key = String(body.r2Key || body.key || "").trim() || keyFromUrl(body.url || body.sourceUrl || "");
  const sha256 = String(body.sha256 || "").trim().toLowerCase();
  const size = Number(body.size || 0) || 0;
  const versionCode = Number(body.versionCode || 0) || 0;
  const publishedAt = String(body.publishedAt || "").trim() || new Date().toISOString();
  const apks = body && typeof body.apks === "object" && !Array.isArray(body.apks) && Object.keys(body.apks).length ? body.apks : null;

  const patch: Record<string, any> = {
    platform,
    version,
    versionCode,
    publishedAt,
    notes: String(body.notes || "").slice(0, 1500),
    publishedBy: String(body.publishedBy || "ci_manifest"),
    source: "ci_manifest",
    updatedAt: new Date(),
  };
  if (r2Key) patch.r2Key = r2Key;
  if (sha256) patch.sha256 = sha256;
  if (size > 0) patch.size = size;
  if (apks) patch.apks = apks;

  try {
    const { getFirestore } = await import("firebase-admin/firestore");
    await getFirestore().collection("appReleases").doc(platform).set(patch, { merge: true });
  } catch (e: any) {
    return NextResponse.json({ error: `تعذر تحديث السجل: ${e?.message || e}` }, { status: 500 });
  }

  return NextResponse.json({ ok: true, platform, version, versionCode, size, sha256, r2Key, publishedAt, ...(apks ? { apks: Object.keys(apks) } : {}) });
}

export async function GET() {
  return NextResponse.json({ error: "استخدم POST" }, { status: 405 });
}
