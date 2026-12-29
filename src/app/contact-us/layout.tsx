import type { Metadata } from 'next';
import { SUPPORT_EMAIL } from '@/lib/contact';

export const metadata: Metadata = {
  keywords: `تواصل مع فهمت, ${SUPPORT_EMAIL}, Fahemt contact`,
  title: 'تواصل معنا | منصة فهمت',
  description: `تواصل مع فريق منصة فهمت على ${SUPPORT_EMAIL} لأي استفسار أو مشكلة.`,
  alternates: { canonical: '/contact-us' },
  openGraph: { title: 'تواصل معنا | منصة فهمت', description: `تواصل مع فريق منصة فهمت على ${SUPPORT_EMAIL} لأي استفسار أو مشكلة.`, url: '/contact-us', type: 'website', locale: 'ar_EG', siteName: 'فهمت' },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
