import type { MetadataRoute } from 'next';

const SITE = 'https://www.fahemt.online';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: [
          '/api/', '/admin', '/profile', '/wallet', '/messages', '/notifications', '/login',
          '/checkout', '/order-complete', '/order-success', '/meeting', '/sessions', '/verify-identity',
          '/forgot-password', '/welcome', '/create-request', '/offers', '/join', '/rec', '/download',
        ],
      },
    ],
    sitemap: `${SITE}/sitemap.xml`,
    host: SITE,
  };
}
