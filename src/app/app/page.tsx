"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Download, ShieldCheck, Settings, Smartphone, CheckCircle2 } from "lucide-react";

/**
 * WEB-05 — صفحة تحميل التطبيقات (أندرويد APK + ويندوز exe).
 * الملف من R2 بتاع المنصة عبر /api/app-download (رابط موقّع ١٥ دقيقة)،
 * ومفيش أي قراءة من GitHub ولا أي متجر خارجي.
 */

type Release = { available: boolean; version?: string; size?: number };

const mb = (n?: number) => (n ? `${(n / 1048576).toFixed(0)} م.ب` : "");

export default function AppDownloadPage() {
  const [rel, setRel] = useState<Release | null>(null);
  const [win, setWin] = useState<Release | null>(null);

  useEffect(() => {
    let ok = true;
    fetch("/api/app-download?platform=android&meta=1", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { available: false }))
      .then((d) => { if (ok) setRel(d); })
      .catch(() => { if (ok) setRel({ available: false }); });
    fetch("/api/app-download?platform=windows&meta=1", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { available: false }))
      .then((d) => { if (ok) setWin(d); })
      .catch(() => { if (ok) setWin({ available: false }); });
    return () => { ok = false; };
  }, []);

  const steps = [
    { icon: Download, title: "نزّل الملف", desc: "اضغط زر التحميل. الملف بيتنزّل من سيرفرات فهمت مباشرة." },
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
          <p className="font-black text-lg">
            {rel?.available ? `الإصدار ${rel.version || "—"} لأندرويد` : "جارٍ التحقق من الإصدار…"}
          </p>
          {rel && !rel.available ? (
            <p className="text-sm font-black text-amber-700 bg-amber-50 rounded-xl p-3">الإصدار مش متاح للتحميل حاليًا.</p>
          ) : (
            <a href="/api/app-download?platform=android" download>
              <Button className="w-full h-16 rounded-2xl text-xl font-black gap-2 shadow-lg" disabled={!rel?.available}>
                <Download size={24} /> تحميل التطبيق (APK) {rel?.size ? `· ${mb(rel.size)}` : ""}
              </Button>
            </a>
          )}
        </div>

        <div className="bg-white rounded-3xl border-2 border-primary/20 shadow-xl p-6 space-y-4 text-center">
          <p className="font-black text-lg">
            {win?.available ? `الإصدار ${win.version || "—"} لويندوز` : "تطبيق ويندوز"}
          </p>
          {win && !win.available ? (
            <p className="text-sm font-black text-amber-700 bg-amber-50 rounded-xl p-3">إصدار ويندوز مش متاح للتحميل حاليًا.</p>
          ) : (
            <a href="/api/app-download?platform=windows" download>
              <Button variant="outline" className="w-full h-16 rounded-2xl text-xl font-black gap-2" disabled={!win?.available}>
                <Download size={24} /> تحميل تطبيق ويندوز (exe) {win?.size ? `· ${mb(win.size)}` : ""}
              </Button>
            </a>
          )}
          <p className="text-xs font-bold text-muted-foreground">بعد التحميل افتح الملف وثبّته، وبعدها سجّل الدخول بنفس حسابك على الموقع.</p>
        </div>

        <div className="space-y-4">
          <h2 className="text-2xl font-black text-center">خطوات تثبيت تطبيق أندرويد</h2>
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
          <ShieldCheck size={16} /> الملف رسمي من فهمت وبيتنزّل من سيرفرات المنصة فقط.
        </p>
      </div>
    </div>
  );
}
