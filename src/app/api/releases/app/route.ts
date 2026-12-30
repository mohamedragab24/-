import { NextRequest, NextResponse } from "next/server";
import { ensureServerAdmin } from "@/lib/server-admin";
import crypto from "crypto";
import * as r2 from "@/server/functions/r2";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * استقبال إصدار تطبيق من الـCI.
 *
 * POST /api/releases/app
 * Authorization: Bearer <APP_RELEASE_SECRET أو CRON_SECRET>
 * body: { platform: "android"|"windows", version: "1.1.116", versionCode?: 116, sourceUrl: "https://...", notes?: "" }
 *
 * بيعمل: تنزيل الملف → تخزينه في R2 بتاع المنصة → تحديث appReleases/{platform}.
 * بعد كده التحميل من /api/app-download بيرجع رابطًا موقّعًا قصير، ومفيش أي مسار بيروح على GitHub.
 */

const PLATFORMS: Record<string, { key: string; contentType: string }> = {
  android: { key: "apps/fahemt-android.apk", contentType: "application/vnd.android.package-archive" },
  windows: { key: "apps/fahemt-windows.exe", contentType: "application/octet-stream" },
};

export async function POST(req: NextRequest) {
  try { ensureServerAdmin(); } catch (e: any) { console.error("[releases/app] admin init", e?.message || e); }
  const secret = process.env.APP_RELEASE_SECRET || process.env.CRON_SECRET || "";
  const auth = req.headers.get("authorization") || "";
  if (!secret || auth !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  let body: any = {};
  try { body = await req.json(); } catch { return NextResponse.json({ error: "invalid json" }, { status: 400 }); }

  const platform = String(body.platform || "").toLowerCase();
  const meta = PLATFORMS[platform];
  if (!meta) return NextResponse.json({ error: "platform غير معروف" }, { status: 400 });

  const version = String(body.version || "").trim().slice(0, 40);
  if (!version) return NextResponse.json({ error: "version مطلوب" }, { status: 400 });

  const sourceUrl = String(body.sourceUrl || "").trim();
  if (!/^https:\/\//i.test(sourceUrl)) return NextResponse.json({ error: "sourceUrl مطلوب (https)" }, { status: 400 });

  let buf: Buffer;
  try {
    const res = await fetch(sourceUrl, { redirect: "follow" });
    if (!res.ok) return NextResponse.json({ error: `تعذر تحميل الملف (${res.status})` }, { status: 502 });
    buf = Buffer.from(await res.arrayBuffer());
  } catch (e: any) {
    return NextResponse.json({ error: `تعذر تحميل الملف: ${e?.message || e}` }, { status: 502 });
  }
  if (buf.length < 1024 * 1024) return NextResponse.json({ error: "حجم الملف صغير بشكل غير متوقع" }, { status: 400 });

  const sha256 = crypto.createHash("sha256").update(buf).digest("hex");

  try {
    await (r2 as any).putObject(meta.key, buf, meta.contentType);
  } catch (e: any) {
    return NextResponse.json({ error: `تعذر التخزين: ${e?.message || e}` }, { status: 500 });
  }

  const publishedAt = new Date().toISOString();
  // خريطة الملفات لكل معمارية (اختيارية): { "arm64-v8a": {url,size,sha256,name}, ... }
  // بتتسجل مع الإصدار عشان اللوحة/التقارير تشوف حجم وبصمة كل ملف، مش الملف الأساسي بس.
  const apks: Record<string, any> | null =
    body && typeof body.apks === "object" && !Array.isArray(body.apks) && Object.keys(body.apks).length
      ? body.apks
      : null;
  try {
    const { getFirestore } = await import("firebase-admin/firestore");
    await getFirestore().collection("appReleases").doc(platform).set({
      platform,
      version,
      versionCode: Number(body.versionCode || 0),
      r2Key: meta.key,
      size: buf.length,
      sha256,
      contentType: meta.contentType,
      notes: String(body.notes || "").slice(0, 1500),
      publishedAt,
      publishedBy: "ci",
      source: "ci_upload",
      updatedAt: new Date(),
      ...(apks ? { apks } : {}),
    }, { merge: true });
  } catch (e: any) {
    return NextResponse.json({ error: `تم التخزين بس تعذر تحديث السجل: ${e?.message || e}` }, { status: 500 });
  }

  return NextResponse.json({ ok: true, platform, version, size: buf.length, sha256, publishedAt, ...(apks ? { apks: Object.keys(apks) } : {}) });
}
