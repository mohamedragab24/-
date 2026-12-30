import { NextRequest, NextResponse } from "next/server";

/**
 * فرض وضع الصيانة على مستوى الموقع كله (مش صفحة صفحة).
 *
 * - الحالة بتتقرا من /api/maintenance/state (السيرفر بيقراها من Firestore بـadmin SDK).
 * - كاش قصير (١٥ ثانية) لكل نسخة من الـmiddleware عشان مفيش نداء شبكة على كل طلب.
 * - لو النداء فشل أو لسه مفيش حالة معروفة: **بنكمّل عادي** (fail open) — الصيانة
 *   عمرها ما تقفل الموقع بالغلط بسبب مشكلة في قراءة الإعداد.
 * - مستثنى دايمًا: /api (عشان التطبيق ما يقعش)، /admin و/adr (الأدمن يفضل قادر يدخل)،
 *   /login (عشان الأدمن يقدر يسجل دخول)، /maintenance نفسها، وملفات /_next والستاتيك.
 */

const CACHE_TTL_MS = 15_000;
let cache: { at: number; active: boolean } = { at: 0, active: false };

async function isActive(origin: string): Promise<boolean> {
  if (Date.now() - cache.at < CACHE_TTL_MS) return cache.active;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
    const res = await fetch(`${origin}/api/maintenance/state`, {
      signal: controller.signal,
      cache: "no-store",
      headers: { "x-maintenance-probe": "1" },
    });
    clearTimeout(timer);
    if (!res.ok) return cache.active;
    const data: any = await res.json();
    cache = { at: Date.now(), active: data?.active === true };
    return cache.active;
  } catch {
    return cache.active;
  }
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (pathname === "/maintenance") return NextResponse.next();
  const active = await isActive(req.nextUrl.origin);
  if (!active) return NextResponse.next();
  const url = req.nextUrl.clone();
  url.pathname = "/maintenance";
  url.search = "";
  return NextResponse.rewrite(url);
}

export const config = {
  // كل الصفحات ما عدا: الـAPI، لوحة التحكم، تسجيل الدخول، صفحة الصيانة، أصول Next، وأي ملف بامتداد
  matcher: [
    "/((?!api|_next/static|_next/image|admin|adr|login|maintenance|favicon\\.ico|.*\\.[a-zA-Z0-9]+$).*)",
  ],
};
