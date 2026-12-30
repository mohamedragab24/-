import { redirect } from "next/navigation";

// الصفحة القديمة للتسجيل اتحوّلت لصفحة الدخول/التسجيل الموحّدة.
export default function SignupRedirect() {
  redirect("/login?mode=signup");
}
