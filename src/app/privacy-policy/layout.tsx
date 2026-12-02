import type { Metadata } from 'next';

export const metadata: Metadata = {
  keywords: 'سياسة خصوصية فهمت, Fahemt privacy',
  title: 'سياسة الخصوصية | منصة فهمت',
  description: 'سياسة الخصوصية في منصة فهمت: كيف نجمع بياناتك ونحميها ونستخدمها.',
  alternates: { canonical: '/privacy-policy' },
  openGraph: { title: 'سياسة الخصوصية | منصة فهمت', description: 'سياسة الخصوصية في منصة فهمت: كيف نجمع بياناتك ونحميها ونستخدمها.', url: '/privacy-policy', type: 'website', locale: 'ar_EG', siteName: 'فهمت' },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
