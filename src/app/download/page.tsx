import { redirect } from "next/navigation";

/**
 * صفحة التحميل القديمة كانت بتوعد بمتاجر تطبيقات (App Store / Google Play).
 * قرار محمد: مفيش متاجر ولا منصات توزيع تانية — التوزيع من الموقع بس.
 * فالصفحة بتحوّل لـ/install اللي فيها APK وexe فقط.
 */
export default function DownloadPage() {
  redirect("/install");
}
