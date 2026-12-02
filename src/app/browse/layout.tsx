import type { Metadata } from 'next';

export const metadata: Metadata = {
  keywords: 'استفهامات, طلبات شرح, مفهّم, وظائف تدريس أونلاين, Fahemt questions',
  title: 'تصفح الاستفهامات | منصة فهمت',
  description: 'تصفح طلبات الشرح المفتوحة على منصة فهمت وقدّم عرضك كمفهّم لمساعدة الطلاب.',
  alternates: { canonical: '/browse' },
  openGraph: { title: 'تصفح الاستفهامات | منصة فهمت', description: 'تصفح طلبات الشرح المفتوحة على منصة فهمت وقدّم عرضك كمفهّم لمساعدة الطلاب.', url: '/browse', type: 'website', locale: 'ar_EG', siteName: 'فهمت' },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
