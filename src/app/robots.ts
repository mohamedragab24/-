import type { MetadataRoute } from 'next';

const SITE = 'https://www.fahemt.online';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'Google-Extended', 'PerplexityBot', 'Perplexity-User', 'ClaudeBot', 'Claude-User', 'anthropic-ai', 'CCBot', 'Applebot-Extended', 'Bingbot'],
        allow: ['/', '/llms.txt'],
        disallow: ['/api/', '/admin', '/profile', '/payments', '/messages', '/notifications', '/login', '/checkout', '/order-complete', '/order-success', '/meeting', '/sessions', '/verify-identity', '/forgot-password', '/welcome', '/create-request', '/offers', '/join', '/rec', '/download'],
      },
      {
        userAgent: '*',
        allow: '/',
        disallow: [
          '/api/', '/admin', '/profile', '/payments', '/messages', '/notifications', '/login',
          '/checkout', '/order-complete', '/order-success', '/meeting', '/sessions', '/verify-identity',
          '/forgot-password', '/welcome', '/create-request', '/offers', '/join', '/rec', '/download',
        ],
      },
    ],
    sitemap: `${SITE}/sitemap.xml`,
    host: SITE,
  };
}
