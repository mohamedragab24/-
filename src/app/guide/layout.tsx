import type { Metadata } from 'next';

export const metadata: Metadata = {
  keywords: 'دليل استخدام فهمت, كيف أستخدم منصة فهمت, how to use Fahemt, طلب استفهام, حجز جلسة شرح',
  title: 'دليل استخدام منصة فهمت',
  description: 'دليل خطوة بخطوة لاستخدام منصة فهمت: طلب استفهام، حجز جلسة شرح، شراء كورس، وإنشاء مجموعة.',
  alternates: { canonical: '/guide' },
  openGraph: { title: 'دليل استخدام منصة فهمت', description: 'دليل خطوة بخطوة لاستخدام منصة فهمت: طلب استفهام، حجز جلسة شرح، شراء كورس، وإنشاء مجموعة.', url: '/guide', type: 'website', locale: 'ar_EG', siteName: 'فهمت' },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
