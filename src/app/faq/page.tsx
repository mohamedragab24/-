import { FAQ } from './faq-data';

export default function FaqPage() {
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    inLanguage: 'ar',
    mainEntity: FAQ.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
  };
  return (
    <div className="p-6 md:p-10 max-w-4xl mx-auto space-y-8 mb-20 text-right" dir="rtl">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
      <h1 className="text-3xl md:text-5xl font-black text-zinc-900">الأسئلة الشائعة عن منصة فهمت</h1>
      <p className="text-zinc-600 text-lg font-bold leading-relaxed">
        فهمت (Fahemt) منصة عربية للتعلم الذكي والشرح الفوري والكورسات أونلاين. هنا أجوبة مختصرة عن أكثر ما يُسأل عن المنصة وتطبيق فهمت.
      </p>
      <div className="space-y-4">
        {FAQ.map((f) => (
          <section key={f.q} className="bg-white border-2 rounded-2xl p-6">
            <h2 className="text-xl font-black text-zinc-800 mb-2">{f.q}</h2>
            <p className="text-zinc-600 font-bold leading-relaxed whitespace-pre-line">{f.a}</p>
          </section>
        ))}
      </div>
    </div>
  );
}
