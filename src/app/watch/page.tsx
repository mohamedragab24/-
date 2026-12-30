"use client";

/**
 * /watch — مشاهدة على اللابتوب (نسخة مؤقتة).
 *
 * التشغيل من المتصفح لسه مش متاح: المشغّل المحمي ودوال التشغيل
 * (`desktop-video-player` + روابط موقّعة قصيرة العمر) بيتنقلوا مع
 * خط إنتاج الديسكتوب، مش هنا. الصفحة بتقول للمستخدم الحالة وبتوجّهه
 * لصفحة التحميل بدل ما تضرب خطأ.
 */

import { Suspense } from "react";
import Link from "next/link";
import { Laptop, Download, ArrowRight, Loader2 } from "lucide-react";

function WatchInner() {
  return (
    <main className="min-h-screen bg-zinc-50" dir="rtl">
      <div className="max-w-3xl mx-auto px-4 py-10 space-y-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <div className="w-10 h-10 rounded-2xl bg-primary/10 flex items-center justify-center">
              <Laptop className="w-5 h-5 text-primary" />
            </div>
            <div>
              <h1 className="text-lg font-black text-zinc-900">مشاهدة على اللابتوب</h1>
              <p className="text-xs font-bold text-zinc-500">فهمت · نسخة المتصفح المحمية</p>
            </div>
          </div>
          <Link href="/courses" className="text-xs font-bold text-zinc-500 hover:text-primary flex items-center gap-1">
            <ArrowRight className="w-3.5 h-3.5" /> رجوع
          </Link>
        </div>

        <div className="rounded-3xl border-2 border-dashed border-zinc-300 bg-white p-8 text-center space-y-3">
          <Download className="w-10 h-10 text-zinc-400 mx-auto" />
          <h2 className="text-xl font-black text-zinc-800">التشغيل من المتصفح مش متاح حاليًا</h2>
          <p className="text-sm text-zinc-500 leading-relaxed">
            المحتوى بيتشغّل من تطبيق فهمت على اللابتوب. حمّل التطبيق وافتح نفس حسابك، وهتلاقي الكورسات
            والجلسات المسجّلة زي ما هي.
          </p>
          <Link
            href="/download"
            className="inline-block rounded-xl bg-primary text-white px-5 py-2 text-sm font-bold"
          >
            تحميل التطبيق
          </Link>
        </div>

        <p className="text-[11px] text-zinc-400 leading-relaxed">
          لو فتحت الرابط من داخل التطبيق، حدّث التطبيق لآخر نسخة من صفحة التحميل.
        </p>
      </div>
    </main>
  );
}

export default function WatchPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center">
          <Loader2 className="w-8 h-8 animate-spin text-zinc-400" />
        </div>
      }
    >
      <WatchInner />
    </Suspense>
  );
}
