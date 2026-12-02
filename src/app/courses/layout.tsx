import type { Metadata } from 'next';

export const metadata: Metadata = {
  keywords: 'كورسات أونلاين, كورسات اونلاين بالعربي, كورسات مسجلة, شهادة إتمام, Arabic online courses, فهمت كورسات',
  title: 'كورسات أونلاين بالعربي | منصة فهمت',
  description: 'تصفح كورسات أونلاين بالعربي يقدمها مفهمون معتمدون على منصة فهمت. اشترِ الكورس وتابع دروسه وتقدمك من التطبيق.',
  alternates: { canonical: '/courses' },
  openGraph: { title: 'كورسات أونلاين بالعربي | منصة فهمت', description: 'تصفح كورسات أونلاين بالعربي يقدمها مفهمون معتمدون على منصة فهمت. اشترِ الكورس وتابع دروسه وتقدمك من التطبيق.', url: '/courses', type: 'website', locale: 'ar_EG', siteName: 'فهمت' },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
