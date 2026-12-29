import type {NextConfig} from 'next';

const nextConfig: NextConfig = {
  // API POST endpoints must not be redirected (308 can break callable requests).
  trailingSlash: false,
  // رابط ثابت لآخر نسخة APK (arm64) من آخر إصدار مستقر على GitHub
  async redirects() {
    return [
      // كل نطاقات *.vercel.app (الأسماء البديلة والمعاينات) تحوّل للنطاق الرسمي، بدون /api عشان الـcron والـwebhooks
      { source: '/:path((?!api/|_next/).*)', has: [{ type: 'host', value: '(?<h>.+\\.vercel\\.app)' }], destination: 'https://www.fahemt.online/:path', permanent: true },
      { source: '/', has: [{ type: 'host', value: '(?<h>.+\\.vercel\\.app)' }], destination: 'https://www.fahemt.online/', permanent: true },
      // WEB-01: صفحة المحفظة القديمة بقت «مدفوعاتي/مستحقاتي» — تحويل دائم
      { source: '/wallet', destination: '/payments', permanent: true },
      { source: '/wallet/:path*', destination: '/payments', permanent: true },
      { source: '/apk', destination: 'https://github.com/minostore/mp42/releases/latest/download/app-arm64-v8a-release.apk', permanent: false },
    ];
  },
  skipTrailingSlashRedirect: true,
  /* config options here */
  typescript: {
    ignoreBuildErrors: true,
  },
  eslint: {
    ignoreDuringBuilds: true,
  },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'placehold.co',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'images.unsplash.com',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'picsum.photos',
        port: '',
        pathname: '/**',
      },
      {
        protocol: 'https',
        hostname: 'i.ibb.co',
        port: '',
        pathname: '/**',
      },
    ],
  },
};

export default nextConfig;
