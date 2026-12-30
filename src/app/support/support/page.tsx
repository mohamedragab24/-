import { redirect } from 'next/navigation';

// نسخة قديمة من صفحة الدعم كانت بتعرض عمولات ونسب غير الحالية
export default function OldSupportPage() {
  redirect('/support');
}
