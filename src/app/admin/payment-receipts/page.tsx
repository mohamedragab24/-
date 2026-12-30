import { redirect } from "next/navigation";

/**
 * الشاشة دي كانت لمراجعة التحويلات اليدوية/الإيصالات — الطريقة دي اتشالت بالكامل.
 * الدفع كله بقى عبر باي موب، وإعداداته في «إعدادات الدفع»، ومطابقة العمليات في «مراجعة المدفوعات».
 */
export default function LegacyManualPaymentsPage() {
  redirect("/admin/payment-settings");
}
