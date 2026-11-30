import type { Metadata, Viewport } from 'next';
import './globals.css';
import { ClientWrapper } from '@/components/layout/client-wrapper';

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  themeColor: '#29B6F6',
};

export const metadata: Metadata = {
  metadataBase: new URL('https://www.fahemt.online'),
  title: { default: 'فهمت - منصة التعلم الذكي والشرح الفوري', template: '%s' },
  description: 'فهمت هي أول منصة عربية لخدمات الشرح الفوري والربط المباشر بين المفهمين والمستفهمين لتبادل المعرفة بأمان وجودة عالية.',
  keywords: 'تعلم, شرح فوري, دروس خصوصية, تعليم اونلاين, فهمت, منصة فهمت, خبير تعليمي',
  manifest: '/site.webmanifest', 
  icons: {
    icon: [{ url: '/favicon.ico' }, { url: '/icon-192.png', sizes: '192x192', type: 'image/png' }],
    shortcut: '/favicon.ico',
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180' }],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'فهمت',
  },
  robots: { index: true, follow: true },
  openGraph: {
    title: 'فهمت - منصة التعلم الذكي',
    description: 'انضم لمنصة فهمت، أول منصة عربية لخدمات الشرح الفوري والربط المباشر بين المفهمين والمستفهمين.',
    type: 'website',
    locale: 'ar_EG',
    siteName: 'فهمت',
    url: '/',
    images: [{ url: '/icon-512.png', width: 512, height: 512, alt: 'فهمت' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'فهمت - منصة التعلم الذكي',
    description: 'فهمت تربطك بأفضل الخبراء لشرح أي معلومة تحتاجها في جلسات مباشرة.',
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ar" dir="rtl" suppressHydrationWarning>
      <head>
        {/* منع متصفحات أندرويد/WebView من قلب الألوان تلقائياً (إصلاح الشاشة السوداء داخل التطبيق) */}
        <meta name="facebook-domain-verification" content="0agwmzf6r6zbnjsn4juw95228z87on" />
        <meta name="color-scheme" content="only light" />
        <link rel="manifest" href="/site.webmanifest" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify({ '@context': 'https://schema.org', '@graph': [ { '@type': 'Organization', name: 'فهمت', url: 'https://www.fahemt.online', logo: 'https://www.fahemt.online/icon-512.png', email: 'support@fahemt.online' }, { '@type': 'WebSite', name: 'فهمت', url: 'https://www.fahemt.online', inLanguage: 'ar' } ] }) }} />
      </head>
      <body className="font-body antialiased">
        <ClientWrapper>
          {children}
        </ClientWrapper>
      </body>
    </html>
  );
}
