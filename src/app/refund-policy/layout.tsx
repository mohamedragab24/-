import type { Metadata } from 'next';

export const metadata: Metadata = {
  keywords: 'استرداد كورس, سياسة الاسترداد فهمت, Fahemt refund',
  title: 'سياسة الاسترداد | منصة فهمت',
  description: 'سياسة الاسترداد في منصة فهمت: استرداد الكورسات خلال 14 يومًا بشروط التقدم، وضوابط الجلسات.',
  alternates: { canonical: '/refund-policy' },
  openGraph: { title: 'سياسة الاسترداد | منصة فهمت', description: 'سياسة الاسترداد في منصة فهمت: استرداد الكورسات خلال 14 يومًا بشروط التقدم، وضوابط الجلسات.', url: '/refund-policy', type: 'website', locale: 'ar_EG', siteName: 'فهمت' },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
