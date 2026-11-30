import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'التحقق من شهادة | منصة فهمت',
  description: 'تحقق من صحة شهادة إتمام كورس صادرة من منصة فهمت.',
  robots: { index: false, follow: false },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
