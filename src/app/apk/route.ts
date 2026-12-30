import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * /apk — لينك التحميل المباشر للتطبيق.
 *
 * القرار (محمد): التحميل من R2 بتاع المنصة، مش من GitHub Releases.
 * فبنحوّل على /api/app-download?platform=android اللي بيرجّع رابطًا موقّعًا
 * قصير العمر من R2. ولو مفيش إصدار مرفوع على R2 لسه، بنحوّل على صفحة /download
 * بدل ما نرجع 404 جاف.
 */
export async function GET(req: Request) {
  const origin = new URL(req.url).origin;
  try {
    const { getFirestore } = await import("firebase-admin/firestore");
    const snap = await getFirestore().collection("appReleases").doc("android").get();
    const rel: any = snap.exists ? snap.data() : null;
    if (rel?.r2Key) return NextResponse.redirect(`${origin}/api/app-download?platform=android`, 302);
  } catch (e: any) {
    console.error("[apk] read release failed", e?.message || e);
  }
  return NextResponse.redirect(`${origin}/download`, 302);
}
