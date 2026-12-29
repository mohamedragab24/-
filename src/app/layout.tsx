import type { Metadata, Viewport } from 'next';
import './globals.css';
import { ClientWrapper } from '@/components/layout/client-wrapper';
import { SUPPORT_EMAIL } from '@/lib/contact';

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  themeColor: '#29B6F6',
};

export const metadata: Metadata = {
  metadataBase: new URL('https://www.fahemt.online'),
  title: { default: 'فهمت | منصة فهمت للتعلم الذكي والشرح الفوري والكورسات أونلاين', template: '%s' },
  alternates: { canonical: './' },
  applicationName: 'فهمت',
  description: 'فهمت (Fahemt) منصة عربية للتعلم الذكي: شرح فوري في جلسات مباشرة مع مفهّمين موثقين، كورسات أونلاين بالعربي، مجموعات دراسة وشهادات إتمام، وتطبيق فهمت للأندرويد.',
  keywords: 'فهمت, منصة فهمت, موقع فهمت, تطبيق فهمت, fahemt, Fahemt platform, fahemt.online, تعلم ذكي, شرح فوري, الشرح الفوري, مفهّم, مفهم, استفهام, مستفهم, كورسات أونلاين, كورسات اونلاين بالعربي, دروس خصوصية أونلاين, دروس خصوصية, مجموعات دراسة, شهادات إتمام, شهادة إتمام كورس, تعليم أونلاين, منصة تعليمية عربية, online learning Egypt, Arabic online courses, live tutoring Arabic, online tutoring Egypt, instant explanation',
  manifest: '/site.webmanifest', 
  icons: {
    icon: [{ url: '/favicon.ico', sizes: 'any' }, { url: '/favicon-48x48.png', sizes: '48x48', type: 'image/png' }, { url: '/favicon-96x96.png', sizes: '96x96', type: 'image/png' }, { url: '/favicon-192x192.png', sizes: '192x192', type: 'image/png' }, { url: '/icon-512.png', sizes: '512x512', type: 'image/png' }],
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
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify({ '@context': 'https://schema.org', '@graph': [ { '@type': 'Organization', '@id': 'https://www.fahemt.online/#org', name: 'فهمت', legalName: 'منصة فهمت', alternateName: ['منصة فهمت', 'موقع فهمت', 'Fahemt', 'Fahemt platform', 'fahemt.online'], description: 'منصة عربية للتعلم الذكي والشرح الفوري والكورسات أونلاين ومجموعات الدراسة.', knowsAbout: ['التعلم الذكي', 'الشرح الفوري', 'الدروس الخصوصية أونلاين', 'الكورسات أونلاين بالعربي', 'مجموعات الدراسة', 'شهادات إتمام الكورسات', 'Online learning', 'Online tutoring', 'Arabic e-learning'], areaServed: ['EG', 'Arab world'], sameAs: ['https://t.me/FAHEMNY', 'https://www.facebook.com/profile.php?id=61581756573184', 'https://www.linkedin.com/company/111977425/', 'https://youtube.com/channel/UCd5XJWKfw-bOBpvjlW-ML2w'], url: 'https://www.fahemt.online', logo: 'https://www.fahemt.online/icon-512.png', email: SUPPORT_EMAIL, contactPoint: { '@type': 'ContactPoint', contactType: 'customer support', email: SUPPORT_EMAIL, availableLanguage: ['ar', 'en'] } }, { '@type': 'WebSite', '@id': 'https://www.fahemt.online/#website', name: 'فهمت', alternateName: ['منصة فهمت', 'Fahemt'], url: 'https://www.fahemt.online', inLanguage: 'ar', publisher: { '@id': 'https://www.fahemt.online/#org' } }, { '@type': 'MobileApplication', name: 'تطبيق فهمت', alternateName: 'Fahemt app', operatingSystem: 'Android', applicationCategory: 'EducationalApplication', url: 'https://www.fahemt.online/app', downloadUrl: 'https://www.fahemt.online/app', inLanguage: 'ar', publisher: { '@id': 'https://www.fahemt.online/#org' }, offers: { '@type': 'Offer', price: '0', priceCurrency: 'EGP' } } ] }) }} />
      </head>
      <body className="font-body antialiased">
        <ClientWrapper>
          {children}
        </ClientWrapper>
      </body>
    </html>
  );
}
