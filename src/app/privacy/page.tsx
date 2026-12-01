import { redirect } from "next/navigation";

/** سياسة الخصوصية الموحدة موجودة في /privacy-policy (النسخة القديمة هنا اتشالت). */
export default function PrivacyPage() {
  redirect("/privacy-policy");
}
