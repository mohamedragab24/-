import type { Metadata } from 'next';

export const metadata: Metadata = {
  keywords: 'وظائف فهمت, وظائف تعليم أونلاين, Fahemt jobs',
  title: 'وظائف في منصة فهمت',
  description: 'انضم لفريق منصة فهمت. اطلع على الفرص والوظائف المتاحة.',
  alternates: { canonical: '/jobs' },
  openGraph: { title: 'وظائف في منصة فهمت', description: 'انضم لفريق منصة فهمت. اطلع على الفرص والوظائف المتاحة.', url: '/jobs', type: 'website', locale: 'ar_EG', siteName: 'فهمت' },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
