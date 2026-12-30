import { redirect } from "next/navigation";

// قرار محمد (٣١ ديسمبر): مفيش محفظة ولا دفع من رصيد — الدفع عبر بوابة الدفع.
// الصفحة القديمة بتتحول على «مدفوعاتي».
export default function WalletPage() {
  redirect("/payments");
}
