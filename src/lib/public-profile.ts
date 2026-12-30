"use client";

/**
 * N7: البروفايل العام للمفهم.
 *
 * مجموعة `profiles/{uid}` فيها بيانات عرض عامة فقط، ومقروءة للزائر بدون تسجيل دخول.
 * ممنوع يدخلها أي حقل خاص: لا إيميل، لا موبايل، لا هوية، لا توثيق، لا رصيد، لا محفظة.
 *
 * المصدر الوحيد للكتابة: المفهم نفسه من صفحة /profile، أو الإدارة عند اعتماد الصورة
 * أو من صفحة المفهمين (مزامنة). مجموعة `users` تبقى للمالك والأدمن فقط.
 */
import { doc, setDoc } from "firebase/firestore";

/** الحقول المسموح ظهورها للعامة — أي حقل غير موجود هنا لا يُنسخ أبدًا. */
export const PUBLIC_PROFILE_FIELDS = [
  "fullName",
  "profilePictureUrl",
  "specialization",
  "bio",
  "gender",
  "isVerified",
  "rating",
  "ratingCount",
  "followersCount",
] as const;

export type PublicProfile = {
  uid: string;
  publicId: string;
  publicIdStr: string;
  role: "mufhem";
  updatedAt: string;
} & Partial<Record<(typeof PUBLIC_PROFILE_FIELDS)[number], any>>;

const isMufhem = (u: any) => !!u && (u.role === "mufhem" || u.mode === "mofahhem");

/** يبني مستند البروفايل العام من بيانات الحساب، أو null لو الحساب مش مفهم. */
export function buildPublicProfile(uid: string, u: any): PublicProfile | null {
  if (!uid || !isMufhem(u)) return null;
  const out: any = {
    uid,
    publicId: u.publicId ?? "",
    publicIdStr: u.publicId != null ? String(u.publicId) : "",
    role: "mufhem",
    updatedAt: new Date().toISOString(),
  };
  for (const k of PUBLIC_PROFILE_FIELDS) {
    if (u[k] !== undefined) out[k] = u[k];
  }
  return out as PublicProfile;
}

/**
 * يكتب/يحدّث البروفايل العام. بيفشل بهدوء لو القواعد لسه ما نشرتش
 * (الكتابة بترجع permission-denied) — الصفحة العامة عندها مسار احتياطي.
 */
export async function syncPublicProfile(firestore: any, uid: string, u: any): Promise<boolean> {
  const payload = buildPublicProfile(uid, u);
  if (!firestore || !payload) return false;
  try {
    await setDoc(doc(firestore, "profiles", uid), payload, { merge: true });
    return true;
  } catch (_) {
    return false;
  }
}

/** رابط البروفايل العام للمفهم */
export function publicProfileHref(publicId: string | number | null | undefined): string | null {
  const id = publicId == null ? "" : String(publicId).trim();
  return id ? `/mufhem/${encodeURIComponent(id)}` : null;
}
