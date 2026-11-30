"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Download, ShieldCheck, Settings, Smartphone, CheckCircle2, AlertTriangle } from "lucide-react";

const REPO = "minostore/mp42";
// نسخة احتياطية لو تعذر قراءة آخر إصدار من GitHub (1.1.48 / build-48)
const FALLBACK = {
  version: "1.1.48",
  arm64: { url: `https://github.com/${REPO}/releases/download/build-48/app-arm64-v8a-release.apk`, size: 70187691 },
  arm32: { url: `https://github.com/${REPO}/releases/download/build-48/app-armeabi-v7a-release.apk`, size: 57419947 },
};

type Apk = { url: string; size: number };
type Info = { version: string; arm64: Apk | null; arm32: Apk | null };

const mb = (n: number) => (n ? `${(n / 1048576).toFixed(0)} م.ب` : "");

export default function AppDownloadPage() {
  const [info, setInfo] = useState<Info>(FALLBACK);
  const [isAndroid, setIsAndroid] = useState(true);

  useEffect(() => {
    setIsAndroid(/android/i.test(navigator.userAgent));
    (async () => {
      try {
        const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: "application/vnd.github+json" } });
        if (!r.ok) return;
        const rel = await r.json();
        const find = (re: RegExp): Apk | null => {
          const a = (rel.assets || []).find((x: any) => re.test(String(x.name)));
          return a ? { url: String(a.browser_download_url), size: Number(a.size || 0) } : null;
        };
        const arm64 = find(/^app-arm64-v8a-release\.apk$/);
        const arm32 = find(/^app-armeabi-v7a-release\.apk$/);
        const v = /(\d+(?:\.\d+){1,3})/.exec(String(rel.name || ""));
        if (arm64 || arm32) setInfo({ version: v ? v[1] : String(rel.tag_name || ""), arm64: arm64 || FALLBACK.arm64, arm32: arm32 || FALLBACK.arm32 });
      } catch (_) {}
    })();
  }, []);

  const steps = [
    { icon: Download, title: "نزّل الملف", desc: "اضغط زر التحميل الأخضر. لو جوالك حديث (أغلب الأجهزة) اختر النسخة الأساسية." },
    { icon: Settings, title: "اسمح بالتثبيت", desc: "لو ظهرت رسالة أمان، اضغط «الإعدادات» وفعّل «السماح من هذا المصدر» للمتصفح." },
    { icon: Smartphone, title: "افتح الملف وثبّت", desc: "افتح ملف الـ APK من الإشعارات أو من مجلد التنزيلات واضغط «تثبيت»." },
    { icon: CheckCircle2, title: "سجّل الدخول", desc: "افتح تطبيق فهمت وادخل بنفس حسابك على الموقع." },
  ];

  return (
    <div className="min-h-screen bg-gradient-to-b from-primary/10 to-white p-6 md:p-10" dir="rtl">
      <div className="max-w-2xl mx-auto space-y-8">
        <div className="text-center space-y-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="فهمت" className="h-20 w-auto mx-auto" />
          <h1 className="text-3xl md:text-5xl font-black font-headline">حمّل تطبيق فهمت</h1>
          <p className="text-muted-foreground text-lg font-bold leading-relaxed">
            الكورسات والمجموعات وجلسات الاستفهام بتتم داخل التطبيق. التحميل مجاني وبياخد دقيقة.
          </p>
        </div>

        <div className="bg-white rounded-3xl border-2 border-primary/20 shadow-xl p-6 space-y-4 text-center">
          <p className="font-black text-lg">الإصدار {info.version} لأندرويد</p>
          {info.arm64 && (
            <a href={info.arm64.url} download>
              <Button className="w-full h-16 rounded-2xl text-xl font-black gap-2 shadow-lg">
                <Download size={24} /> تحميل التطبيق (APK) {info.arm64.size ? `· ${mb(info.arm64.size)}` : ""}
              </Button>
            </a>
          )}
          {info.arm32 && (
            <a href={info.arm32.url} download className="block">
              <Button variant="outline" className="w-full h-12 rounded-xl font-black">
                جوال قديم (32 بت) {info.arm32.size ? `· ${mb(info.arm32.size)}` : ""}
              </Button>
            </a>
          )}
          {!isAndroid && (
            <p className="flex items-center justify-center gap-2 text-sm font-bold text-amber-700 bg-amber-50 rounded-xl p-3">
              <AlertTriangle size={18} /> ملف التحميل المباشر بيشتغل على أندرويد فقط. افتح الصفحة دي من جوال أندرويد.
            </p>
          )}
        </div>

        <div className="space-y-4">
          <h2 className="text-2xl font-black text-center">خطوات التثبيت</h2>
          {steps.map((s, i) => (
            <div key={i} className="flex items-start gap-4 bg-white rounded-2xl border p-4 shadow-sm">
              <div className="bg-primary/10 text-primary w-11 h-11 rounded-xl flex items-center justify-center shrink-0">
                <s.icon size={22} />
              </div>
              <div>
                <p className="font-black">{i + 1}. {s.title}</p>
                <p className="text-sm text-muted-foreground font-medium leading-relaxed">{s.desc}</p>
              </div>
            </div>
          ))}
        </div>

        <p className="flex items-center justify-center gap-2 text-xs font-bold text-muted-foreground">
          <ShieldCheck size={16} /> الملف رسمي من فهمت. حمّله من هذه الصفحة فقط.
        </p>
      </div>
    </div>
  );
}
