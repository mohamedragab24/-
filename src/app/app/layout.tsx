import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'تحميل تطبيق فهمت للأندرويد',
  description: 'حمّل تطبيق فهمت لأندرويد (APK) وتابع كورساتك وجلساتك ومجموعاتك بأمان من جوالك.',
  alternates: { canonical: '/app' },
  openGraph: { title: 'تحميل تطبيق فهمت', description: 'حمّل تطبيق فهمت لأندرويد وتابع كورساتك وجلساتك.', url: '/app', type: 'website', locale: 'ar_EG', siteName: 'فهمت' },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
