import { redirect } from "next/navigation";

/**
 * طرق الدفع القديمة (فودافون كاش/تحويل يدوي بإيصال) اتشالت بالكامل.
 * باي موب هي الوسيلة الوحيدة، وإعداداتها في «إعدادات الدفع».
 */
export default function AdminPaymentMethodsPage() {
  redirect("/admin/payment-settings");
}
