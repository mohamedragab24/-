import type { MetadataRoute } from 'next';

const SITE = 'https://www.fahemt.online';
const PROJECT = 'studio-7708799057-99672';

export const revalidate = 3600;

const STATIC_PAGES: { path: string; priority: number; freq: 'daily' | 'weekly' | 'monthly' }[] = [
  { path: '', priority: 1, freq: 'daily' },
  { path: '/courses', priority: 0.9, freq: 'daily' },
  { path: '/browse', priority: 0.8, freq: 'daily' },
  { path: '/teachers', priority: 0.7, freq: 'weekly' },
  { path: '/about', priority: 0.6, freq: 'monthly' },
  { path: '/mohamed-ragab', priority: 0.6, freq: 'monthly' },
  { path: '/app', priority: 0.6, freq: 'monthly' },
  { path: '/faq', priority: 0.7, freq: 'monthly' },
  { path: '/guide', priority: 0.6, freq: 'monthly' },
  { path: '/guarantees', priority: 0.5, freq: 'monthly' },
  { path: '/support', priority: 0.5, freq: 'monthly' },
  { path: '/contact-us', priority: 0.5, freq: 'monthly' },
  { path: '/jobs', priority: 0.4, freq: 'monthly' },
  { path: '/terms', priority: 0.3, freq: 'monthly' },
  { path: '/privacy-policy', priority: 0.3, freq: 'monthly' },
  { path: '/refund-policy', priority: 0.3, freq: 'monthly' },
  { path: '/delete-account', priority: 0.2, freq: 'monthly' },
];

async function publishedCourses(): Promise<{ id: string; updated?: string }[]> {
  try {
    const res = await fetch(
      `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents:runQuery`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: 'courses' }],
            where: { fieldFilter: { field: { fieldPath: 'isPublished' }, op: 'EQUAL', value: { booleanValue: true } } },
            limit: 500,
          },
        }),
        next: { revalidate: 3600 },
      }
    );
    if (!res.ok) return [];
    const rows: any[] = await res.json();
    return rows
      .filter((r) => r.document)
      .map((r) => ({
        id: String(r.document.name).split('/').pop() as string,
        updated: r.document.fields?.updatedAt?.timestampValue || r.document.updateTime,
      }));
  } catch {
    return [];
  }
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  const pages: MetadataRoute.Sitemap = STATIC_PAGES.map((p) => ({
    url: `${SITE}${p.path}`,
    lastModified: now,
    changeFrequency: p.freq,
    priority: p.priority,
  }));
  const courses = await publishedCourses();
  for (const c of courses) {
    pages.push({
      url: `${SITE}/courses/${c.id}`,
      lastModified: c.updated ? new Date(c.updated) : now,
      changeFrequency: 'weekly',
      priority: 0.8,
    });
  }
  return pages;
}
