import { redirect } from 'next/navigation';

// نسخة قديمة من صفحة الدعم كانت بتعرض نسب غير الحالية
export default function OldSupportPage() {
  redirect('/support');
}
