import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * إغلاق محادثة واتساب من لوحة التحكم (/admin/whatsapp) مع تسجيل تقييمها.
 * الحماية: توكن Firebase ID في هيدر Authorization + التأكد أن المستخدم أدمن
 * (نفس فحص /api/whatsapp/send). الكتابة بتتم من السيرفر بـ Admin SDK،
 * فقواعد Firestore ما بتسمحش للمتصفح بكتابة التقييم.
 *
 * body: { waId, stars (0..5), note, askCustomer (bool), close (bool, default true) }
 *  - close=false: تسجيل/تحديث التقييم بس من غير تغيير حالة المحادثة.
 *  - askCustomer=true: يبعت للعميل طلب تقييم على واتساب، وردّه بيتسجل تقييم عميل.
 */
async function requireAdmin(req: NextRequest) {
  const header = req.headers.get("authorization") || "";
  if (!header.startsWith("Bearer ")) return { error: "unauthenticated" as const };
  const admin = require("firebase-admin");
  let decoded: any;
  try {
    decoded = await admin.auth().verifyIdToken(header.slice(7));
  } catch {
    return { error: "unauthenticated" as const };
  }
  const snap = await admin.firestore().collection("users").doc(decoded.uid).get();
  const profile = snap.exists ? snap.data() || {} : {};
  const isAdmin = decoded.admin === true || profile.isAdmin === true || profile.role === "admin";
  if (!isAdmin) return { error: "permission-denied" as const };
  return { uid: decoded.uid, fullName: profile.fullName || decoded.name || decoded.email || "" };
}

export async function POST(req: NextRequest) {
  try {
    require("../../../../server/functions/index.js");
  } catch (e: any) {
    console.error("whatsapp close init failed", e);
    return NextResponse.json({ ok: false, error: "server not configured" }, { status: 500 });
  }

  const auth = await requireAdmin(req);
  if ("error" in auth) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.error === "permission-denied" ? 403 : 401 });
  }

  let body: any = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const waId = String(body?.waId || "").trim();
  if (!waId) return NextResponse.json({ ok: false, error: "invalid-argument" }, { status: 400 });

  const stars = Number(body?.stars || 0);
  const note = String(body?.note || "").trim();
  const askCustomer = body?.askCustomer === true;
  const close = body?.close !== false;

  try {
    const wa = require("../../../../server/functions/whatsapp.js");
    const out = await wa.closeConversation({
      waId,
      stars,
      note,
      askCustomer,
      close,
      actor: { uid: auth.uid, fullName: auth.fullName },
    });
    return NextResponse.json({ ok: true, ...out });
  } catch (e: any) {
    const code = String(e?.code || "internal");
    const message =
      code === "not-found"
        ? "المحادثة مش موجودة — حدّث الصفحة وجرب تاني."
        : String(e?.message || e);
    console.error("whatsapp close failed", e?.message);
    return NextResponse.json({ ok: false, error: code, message }, { status: code === "not-found" ? 404 : 500 });
  }
}
