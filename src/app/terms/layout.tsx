import type { Metadata } from 'next';

export const metadata: Metadata = {
  keywords: 'شروط فهمت, الشروط والأحكام, Fahemt terms',
  title: 'الشروط والأحكام | منصة فهمت',
  description: 'الشروط والأحكام الخاصة باستخدام منصة فهمت للمفهمين والمستفهمين.',
  alternates: { canonical: '/terms' },
  openGraph: { title: 'الشروط والأحكام | منصة فهمت', description: 'الشروط والأحكام الخاصة باستخدام منصة فهمت للمفهمين والمستفهمين.', url: '/terms', type: 'website', locale: 'ar_EG', siteName: 'فهمت' },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
