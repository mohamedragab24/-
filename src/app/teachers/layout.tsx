import type { Metadata } from 'next';

export const metadata: Metadata = {
  keywords: 'مفهمون, مدرسين أونلاين, دروس خصوصية أونلاين, معلمين عرب, online tutors Arabic',
  title: 'المفهمون | منصة فهمت',
  description: 'تعرف على المفهمين المعتمدين على منصة فهمت واختر الأنسب لشرح ما تحتاجه.',
  alternates: { canonical: '/teachers' },
  openGraph: { title: 'المفهمون | منصة فهمت', description: 'تعرف على المفهمين المعتمدين على منصة فهمت واختر الأنسب لشرح ما تحتاجه.', url: '/teachers', type: 'website', locale: 'ar_EG', siteName: 'فهمت' },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
