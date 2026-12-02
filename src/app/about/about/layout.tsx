import type { Metadata } from 'next';

export const metadata: Metadata = {
  keywords: 'من نحن فهمت, ما هي منصة فهمت, Fahemt about, منصة تعليمية عربية, شرح فوري, مفهّم ومستفهم',
  title: 'عن منصة فهمت | منصة الشرح الفوري والكورسات',
  description: 'تعرف على منصة فهمت: أول منصة عربية تربط بين المفهمين والمستفهمين لشرح أي معلومة في جلسات مباشرة وكورسات مسجلة بأمان وجودة عالية.',
  alternates: { canonical: '/about' },
  openGraph: { title: 'عن منصة فهمت | منصة الشرح الفوري والكورسات', description: 'تعرف على منصة فهمت: أول منصة عربية تربط بين المفهمين والمستفهمين لشرح أي معلومة في جلسات مباشرة وكورسات مسجلة بأمان وجودة عالية.', url: '/about', type: 'website', locale: 'ar_EG', siteName: 'فهمت' },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
