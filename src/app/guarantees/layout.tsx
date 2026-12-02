import type { Metadata } from 'next';

export const metadata: Metadata = {
  keywords: 'ضمانات فهمت, حماية الأموال, وساطة مالية, Fahemt guarantees',
  title: 'ضمانات منصة فهمت',
  description: 'تعرف على ضمانات منصة فهمت لحماية أموالك وجودة الشرح وخصوصيتك.',
  alternates: { canonical: '/guarantees' },
  openGraph: { title: 'ضمانات منصة فهمت', description: 'تعرف على ضمانات منصة فهمت لحماية أموالك وجودة الشرح وخصوصيتك.', url: '/guarantees', type: 'website', locale: 'ar_EG', siteName: 'فهمت' },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
