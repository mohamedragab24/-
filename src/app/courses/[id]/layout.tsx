import type { Metadata } from 'next';

const SITE = 'https://www.fahemt.online';
const PROJECT = 'studio-7708799057-99672';

async function getCourse(id: string) {
  try {
    const res = await fetch(
      `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/courses/${encodeURIComponent(id)}`,
      { next: { revalidate: 3600 } }
    );
    if (!res.ok) return null;
    const f = (await res.json()).fields || {};
    if (!f.isPublished?.booleanValue) return null;
    return {
      title: String(f.title?.stringValue || ''),
      description: String(f.description?.stringValue || ''),
      instructor: String(f.instructorName?.stringValue || ''),
      price: f.price?.integerValue ?? f.price?.doubleValue ?? null,
    };
  } catch {
    return null;
  }
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const c = await getCourse(id);
  if (!c || !c.title) return { title: 'كورس | منصة فهمت', robots: { index: false, follow: true } };
  const desc = (c.description || `كورس ${c.title} على منصة فهمت`).replace(/\s+/g, ' ').slice(0, 160);
  const title = `${c.title} | كورس على منصة فهمت`;
  return {
    title,
    description: desc,
    alternates: { canonical: `/courses/${id}` },
    openGraph: { title, description: desc, url: `/courses/${id}`, type: 'website', locale: 'ar_EG', siteName: 'فهمت' },
  };
}

export default async function CourseLayout({ children, params }: { children: React.ReactNode; params: Promise<{ id: string }> }) {
  const { id } = await params;
  const c = await getCourse(id);
  const ld = c && c.title
    ? {
        '@context': 'https://schema.org',
        '@type': 'Course',
        name: c.title,
        description: (c.description || c.title).slice(0, 300),
        url: `${SITE}/courses/${id}`,
        inLanguage: 'ar',
        provider: { '@type': 'Organization', name: 'فهمت', sameAs: SITE },
        ...(c.instructor ? { instructor: { '@type': 'Person', name: c.instructor } } : {}),
      }
    : null;
  return (
    <>
      {ld && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, '\\u003c') }} />}
      {children}
    </>
  );
}
