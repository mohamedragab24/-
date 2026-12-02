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
  title: { default: 'فهمت | منصة فهمت للتعلم الذكي والشرح الفوري', template: '%s' },
  alternates: { canonical: './' },
  applicationName: 'فهمت',
  description: 'فهمت هي أول منصة عربية لخدمات الشرح الفوري والربط المباشر بين المفهمين والمستفهمين لتبادل المعرفة بأمان وجودة عالية.',
  keywords: 'فهمت, منصة فهمت, موقع فهمت, fahemt, تعلم, شرح فوري, دروس خصوصية, تعليم اونلاين, كورسات اونلاين, خبير تعليمي',
  manifest: '/site.webmanifest', 
  icons: {
    icon: [{ url: '/favicon.ico', sizes: 'any' }, { url: '/icon-192.png', sizes: '192x192', type: 'image/png' }, { url: '/icon-512.png', sizes: '512x512', type: 'image/png' }],
    shortcut: '/favicon.ico',
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180' }],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'فهمت',
  },
  robots: { index: true, follow: true },
  verification: process.env.GOOGLE_SITE_VERIFICATION ? { google: process.env.GOOGLE_SITE_VERIFICATION } : undefined,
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
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify({ '@context': 'https://schema.org', '@graph': [ { '@type': 'Organization', name: 'فهمت', alternateName: ['منصة فهمت', 'Fahemt', 'fahemt.online'], sameAs: ['https://t.me/FAHEMNY', 'https://www.facebook.com/profile.php?id=61581756573184', 'https://www.linkedin.com/company/111977425/', 'https://youtube.com/channel/UCd5XJWKfw-bOBpvjlW-ML2w'], url: 'https://www.fahemt.online', logo: 'https://www.fahemt.online/icon-512.png', email: 'support@fahemt.online' }, { '@type': 'WebSite', name: 'فهمت', alternateName: ['منصة فهمت', 'Fahemt'], url: 'https://www.fahemt.online', inLanguage: 'ar' } ] }) }} />
      </head>
      <body className="font-body antialiased">
        <ClientWrapper>
          {children}
        </ClientWrapper>
      </body>
    </html>
  );
}
