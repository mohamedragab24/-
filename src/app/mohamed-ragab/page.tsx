import type { Metadata } from 'next';
import Link from 'next/link';
import {
  Github,
  ExternalLink,
  Sparkles,
  Code2,
  Layers,
  Smartphone,
  Database,
  Rocket,
  GraduationCap,
} from 'lucide-react';

// رابط منصة فهمت نفسها (ثابت مهما كان دومين الصفحة الشخصية)
const ORG_SITE = 'https://www.fahemt.online';
// الصفحة مستضافة على دومين فهمت (قرار محمد: https://www.fahemt.online/mohamed-ragab).
// لو اتنقلت لدومين شخصي بعدين، بيتظبط من غير كود: NEXT_PUBLIC_PERSONAL_SITE_URL=https://<domain>
const PAGE_SITE = (process.env.NEXT_PUBLIC_PERSONAL_SITE_URL || ORG_SITE).replace(/\/+$/, '');
const PAGE_PATH = '/mohamed-ragab';
const PAGE_URL = `${PAGE_SITE}${PAGE_PATH}`;
const GITHUB_URL = 'https://github.com/mohamedragab24';

const TITLE = 'MOHAMED RAGAB | محمد رجب — مبرمج ومطوّر منصة فهمت';
const DESCRIPTION =
  'محمد رجب (MOHAMED RAGAB) مبرمج ومطوّر تطبيقات ومنصات، ومؤسس منصة فهمت للتعليم الذكي. أول إنجازاته منصة فهمت، بجانب مشاريع ويب وموبايل ولوحات تحكم.';
const OG_IMAGE = `${ORG_SITE}/icon-512.png`;

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  keywords:
    'MOHAMED RAGAB, محمد رجب, محمد رجب مبرمج, مبرمج ومطور تطبيقات, مطور منصات, مؤسس منصة فهمت, Mohamed Ragab developer, fahemt founder, Next.js developer, Flutter developer',
  alternates: { canonical: PAGE_URL },
  robots: { index: true, follow: true },
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    url: PAGE_URL,
    type: 'profile',
    locale: 'ar_EG',
    siteName: 'فهمت',
    images: [{ url: OG_IMAGE, width: 512, height: 512, alt: 'MOHAMED RAGAB' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: TITLE,
    description: DESCRIPTION,
    images: [OG_IMAGE],
  },
};

const SKILLS = [
  'TypeScript',
  'JavaScript',
  'React',
  'Next.js',
  'Node.js',
  'Firebase',
  'Firestore',
  'Tailwind CSS',
  'Dart / Flutter',
  'Kotlin (Android)',
  'REST APIs',
  'MySQL / Drizzle',
  'تكامل الذكاء الاصطناعي (Gemini / Genkit)',
  'الدفع الإلكتروني',
  'استضافة Vercel وCloudflare R2',
];

const PROJECTS = [
  {
    name: 'رِفاد | RIFAD',
    tagline: 'منصة خدمات منزلية وتجارية في المملكة العربية السعودية: كتالوج خدمات، طلب محفوظ في قاعدة البيانات، متابعة خاصة بالطلب، وحسابات للعميل والمندوب والإدارة.',
    stack: ['TypeScript', 'MySQL', 'Drizzle', 'pnpm'],
    url: 'https://github.com/mohamedragab24/rifad',
  },
  {
    name: 'سكة | sikka',
    tagline: 'لوحة تحكم لتشغيل خدمة توصيل: الرحلات المباشرة، إدارة الرحلات والسائقين والمستخدمين، التحقق من المستندات، التسعير والمناطق على الخريطة، والمدفوعات والتقارير.',
    stack: ['JavaScript', 'Firebase', 'Node.js'],
    url: 'https://github.com/mohamedragab24/sikka_admin',
  },
  {
    name: 'تطبيقات موبايل',
    tagline: 'تطبيقات أندرويد وFlutter لخدمات التوصيل وسجل المدفوعات، بجانب لوحات الإدارة المرتبطة بها.',
    stack: ['Dart / Flutter', 'Kotlin'],
    url: 'https://github.com/mohamedragab24?tab=repositories',
  },
];

export default function MohamedRagabPage() {
  const ld = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'ProfilePage',
        '@id': `${PAGE_URL}#page`,
        url: PAGE_URL,
        name: TITLE,
        description: DESCRIPTION,
        inLanguage: 'ar',
        isPartOf: { '@id': `${PAGE_SITE}/#website` },
        about: { '@id': `${PAGE_URL}#person` },
        mainEntity: { '@id': `${PAGE_URL}#person` },
        primaryImageOfPage: { '@type': 'ImageObject', url: OG_IMAGE },
      },
      {
        '@type': 'Person',
        '@id': `${PAGE_URL}#person`,
        name: 'MOHAMED RAGAB',
        alternateName: ['محمد رجب', 'Mohamed Ragab'],
        jobTitle: 'مبرمج ومطوّر تطبيقات ومنصات',
        description:
          'مبرمج يبني تطبيقات ويب ومنصات تعليمية وتطبيقات موبايل: واجهات Next.js وReact، خلفيات Node.js وFirebase، وتطبيقات أندرويد وFlutter. مؤسس منصة فهمت.',
        url: PAGE_URL,
        mainEntityOfPage: { '@id': `${PAGE_URL}#page` },
        sameAs: [GITHUB_URL],
        knowsLanguage: ['ar', 'en'],
        knowsAbout: [
          'تطوير الويب',
          'Next.js',
          'React',
          'TypeScript',
          'Node.js',
          'Firebase',
          'تطوير تطبيقات أندرويد',
          'Flutter',
          'منصات التعليم الإلكتروني',
          'Web development',
          'Mobile app development',
        ],
        worksFor: { '@id': `${ORG_SITE}/#org` },
        owns: { '@id': `${ORG_SITE}/#org` },
        hasOccupation: {
          '@type': 'Occupation',
          name: 'مبرمج ومطوّر تطبيقات ومنصات',
          occupationLocation: { '@type': 'Country', name: 'مصر' },
        },
      },
      {
        '@type': 'Organization',
        '@id': `${ORG_SITE}/#org`,
        name: 'فهمت',
        legalName: 'منصة فهمت',
        alternateName: ['منصة فهمت', 'موقع فهمت', 'Fahemt'],
        description: 'منصة عربية للتعليم الذكي والشرح الفوري والكورسات أونلاين ومجموعات الدراسة.',
        url: ORG_SITE,
        logo: OG_IMAGE,
        founder: { '@id': `${PAGE_URL}#person` },
        sameAs: [
          'https://t.me/FAHEMNY',
          'https://www.facebook.com/profile.php?id=61581756573184',
          'https://www.linkedin.com/company/111977425/',
          'https://youtube.com/channel/UCd5XJWKfw-bOBpvjlW-ML2w',
        ],
      },
      {
        '@type': 'WebSite',
        '@id': `${PAGE_SITE}/#website`,
        name: 'فهمت',
        alternateName: ['منصة فهمت', 'Fahemt'],
        url: PAGE_SITE,
        inLanguage: 'ar',
        publisher: { '@id': `${ORG_SITE}/#org` },
        creator: { '@id': `${PAGE_URL}#person` },
      },
    ],
  };

  return (
    <div className="p-6 md:p-10 max-w-5xl mx-auto space-y-16 mb-20 text-right" dir="rtl">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />

      <header className="relative overflow-hidden rounded-[3rem] bg-primary/10 border-2 border-primary/20 p-8 md:p-14 space-y-8">
        <div className="flex flex-col md:flex-row md:items-center gap-8">
          <div className="bg-primary text-white w-28 h-28 rounded-[2rem] flex items-center justify-center font-black text-4xl shadow-lg shrink-0">
            MR
          </div>
          <div className="space-y-4">
            <span className="inline-flex items-center gap-2 bg-white text-primary font-black text-sm px-4 py-2 rounded-full border border-primary/20">
              <Sparkles size={16} />
              مبرمج · مطوّر تطبيقات ومنصات
            </span>
            <h1 className="text-4xl md:text-7xl font-black font-headline tracking-tight text-zinc-900 leading-tight">
              MOHAMED RAGAB
            </h1>
            <p className="text-2xl md:text-3xl font-black text-zinc-700">محمد رجب</p>
          </div>
        </div>
        <p className="text-zinc-700 text-xl md:text-2xl leading-relaxed font-bold max-w-3xl">
          مبرمج يبني تطبيقات ويب ومنصات من الفكرة إلى التشغيل: واجهات بـ Next.js وReact، خلفيات بـ Node.js
          وFirebase، وتطبيقات أندرويد. أول إنجازاته منصة فهمت للتعليم الذكي.
        </p>
        <div className="flex flex-wrap gap-4 pt-2">
          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-3 bg-zinc-900 text-white font-black px-6 py-4 rounded-2xl hover:bg-zinc-800 transition-colors"
          >
            <Github size={22} />
            GitHub
          </a>
          <a
            href={ORG_SITE}
            className="inline-flex items-center gap-3 bg-white text-zinc-900 font-black px-6 py-4 rounded-2xl border-2 hover:border-primary transition-colors"
          >
            <ExternalLink size={22} className="text-primary" />
            منصة فهمت
          </a>
        </div>
      </header>

      <section className="space-y-8">
        <div className="flex items-center gap-4">
          <div className="bg-primary/10 text-primary w-14 h-14 rounded-2xl flex items-center justify-center shrink-0">
            <Rocket size={28} />
          </div>
          <h2 className="text-3xl md:text-4xl font-black text-zinc-900">أول إنجاز: منصة فهمت</h2>
        </div>
        <div className="bg-white border-2 rounded-[2.5rem] p-8 md:p-12 space-y-6 shadow-sm hover:border-primary transition-colors">
          <div className="flex flex-wrap items-center gap-3">
            <h3 className="text-2xl md:text-3xl font-black text-zinc-900">منصة فهمت (Fahemt)</h3>
            <span className="bg-accent text-white text-sm font-black px-4 py-1 rounded-full">أول إنجاز</span>
          </div>
          <p className="text-zinc-600 text-xl leading-relaxed font-bold">
            منصة عربية للتعليم الذكي تربط المستفهمين بمفهمين موثقين في جلسات شرح فوري مباشرة، مع كورسات أونلاين
            ومجموعات دراسة وشهادات إتمام، ولوحة تحكم كاملة للمنصة وتطبيق أندرويد. بُنيت المنصة من الصفر:
            الواجهة، الخلفية، نظام الحسابات والمدفوعات، والبحث بالذكاء الاصطناعي.
          </p>
          <div className="flex flex-wrap gap-2">
            {['Next.js 15', 'TypeScript', 'React', 'Firebase', 'Node.js', 'Genkit / Gemini', 'Agora', 'Cloudflare R2', 'Tailwind CSS'].map((s) => (
              <span key={s} className="bg-zinc-100 text-zinc-700 font-bold text-sm px-4 py-2 rounded-full">
                {s}
              </span>
            ))}
          </div>
          <div className="flex flex-wrap gap-4 pt-2">
            <a
              href={ORG_SITE}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 bg-primary text-white font-black px-6 py-3 rounded-xl hover:opacity-90 transition-opacity"
            >
              <ExternalLink size={18} />
              fahemt.online
            </a>
            <Link
              href="/about"
              className="inline-flex items-center gap-2 bg-zinc-50 text-zinc-800 font-black px-6 py-3 rounded-xl border-2 hover:border-primary transition-colors"
            >
              عن منصة فهمت
            </Link>
          </div>
        </div>
      </section>

      <section className="space-y-8">
        <div className="flex items-center gap-4">
          <div className="bg-primary/10 text-primary w-14 h-14 rounded-2xl flex items-center justify-center shrink-0">
            <Layers size={28} />
          </div>
          <h2 className="text-3xl md:text-4xl font-black text-zinc-900">مشاريع أخرى</h2>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
          {PROJECTS.map((p) => (
            <a
              key={p.name}
              href={p.url}
              target="_blank"
              rel="noopener noreferrer"
              className="bg-white border-2 rounded-3xl p-8 space-y-4 hover:border-primary transition-colors block"
            >
              <h3 className="text-2xl font-black text-zinc-900">{p.name}</h3>
              <p className="text-zinc-600 font-bold leading-relaxed">{p.tagline}</p>
              <div className="flex flex-wrap gap-2">
                {p.stack.map((s) => (
                  <span key={s} className="bg-zinc-100 text-zinc-700 font-bold text-xs px-3 py-1 rounded-full">
                    {s}
                  </span>
                ))}
              </div>
              <span className="inline-flex items-center gap-2 text-primary font-black text-sm">
                <Github size={16} />
                الكود على GitHub
              </span>
            </a>
          ))}
        </div>
      </section>

      <section className="space-y-8">
        <div className="flex items-center gap-4">
          <div className="bg-primary/10 text-primary w-14 h-14 rounded-2xl flex items-center justify-center shrink-0">
            <Code2 size={28} />
          </div>
          <h2 className="text-3xl md:text-4xl font-black text-zinc-900">المهارات</h2>
        </div>
        <div className="flex flex-wrap gap-3">
          {SKILLS.map((s) => (
            <span key={s} className="bg-white border-2 text-zinc-800 font-black px-5 py-3 rounded-2xl">
              {s}
            </span>
          ))}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pt-2">
          <SkillCard icon={Code2} title="تطوير الويب" desc="واجهات React وNext.js وخلفيات Node.js." />
          <SkillCard icon={Smartphone} title="تطبيقات الموبايل" desc="أندرويد بـ Kotlin، وتطبيقات Flutter." />
          <SkillCard icon={Database} title="البيانات والخدمات" desc="Firestore وMySQL وتكامل الـAPIs والدفع." />
        </div>
      </section>

      <section className="space-y-8">
        <div className="flex items-center gap-4">
          <div className="bg-primary/10 text-primary w-14 h-14 rounded-2xl flex items-center justify-center shrink-0">
            <GraduationCap size={28} />
          </div>
          <h2 className="text-3xl md:text-4xl font-black text-zinc-900">للتواصل</h2>
        </div>
        <div className="bg-zinc-50 border-2 border-dashed rounded-[2.5rem] p-8 md:p-12 space-y-6">
          <p className="text-zinc-600 text-xl font-bold leading-relaxed">
            للاطلاع على الكود والمشاريع، أو للتواصل بخصوص عمل أو تعاون، استخدم GitHub أو صفحة الدعم في منصة فهمت.
          </p>
          <div className="flex flex-col sm:flex-row sm:flex-wrap gap-4">
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex w-full max-w-full min-w-0 items-center justify-center gap-3 bg-zinc-900 text-white font-black px-6 py-4 rounded-2xl hover:bg-zinc-800 transition-colors sm:w-auto"
            >
              <Github size={22} className="shrink-0" />
              <span className="break-all">github.com/mohamedragab24</span>
            </a>
            <Link
              href="/contact-us"
              className="inline-flex w-full max-w-full min-w-0 items-center justify-center gap-3 bg-white text-zinc-900 font-black px-6 py-4 rounded-2xl border-2 hover:border-primary transition-colors sm:w-auto"
            >
              <ExternalLink size={20} className="shrink-0 text-primary" />
              <span>اتصل بنا</span>
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}

function SkillCard({ icon: Icon, title, desc }: any) {
  return (
    <div className="p-8 bg-white rounded-3xl border-2 hover:border-primary transition-all space-y-3 shadow-sm">
      <div className="bg-primary/10 w-14 h-14 rounded-2xl flex items-center justify-center text-primary">
        <Icon size={26} />
      </div>
      <h3 className="text-xl font-black text-zinc-900">{title}</h3>
      <p className="text-zinc-600 font-bold leading-relaxed">{desc}</p>
    </div>
  );
}
