import type { Metadata } from 'next';

export const metadata: Metadata = {
  keywords: 'دعم فهمت, أسئلة شائعة فهمت, Fahemt support, مشاكل الدفع والسحب',
  title: 'الدعم والأسئلة الشائعة | منصة فهمت',
  description: 'إجابات الأسئلة الشائعة عن الدفع والسحب والكورسات والجلسات على منصة فهمت، وطرق التواصل مع الدعم.',
  alternates: { canonical: '/support' },
  openGraph: { title: 'الدعم والأسئلة الشائعة | منصة فهمت', description: 'إجابات الأسئلة الشائعة عن الدفع والسحب والكورسات والجلسات على منصة فهمت، وطرق التواصل مع الدعم.', url: '/support', type: 'website', locale: 'ar_EG', siteName: 'فهمت' },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
