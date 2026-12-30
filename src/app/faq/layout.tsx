import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'الأسئلة الشائعة عن منصة فهمت | ما هي فهمت وكيف تعمل؟',
  description: 'إجابات واضحة: ما هي منصة فهمت، كيف أبدأ كطالب أو مفهّم، نسبة المنصة، الاسترداد، مجموعات الدراسة، الشهادات وتحميل التطبيق. Fahemt FAQ.',
  keywords: 'ما هي منصة فهمت, أسئلة شائعة فهمت, Fahemt FAQ, what is Fahemt, تطبيق فهمت, شرح فوري, كورسات أونلاين',
  alternates: { canonical: '/faq' },
  openGraph: { title: 'الأسئلة الشائعة | منصة فهمت', description: 'كل ما تحتاج معرفته عن منصة فهمت.', url: '/faq', type: 'website', locale: 'ar_EG', siteName: 'فهمت' },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
