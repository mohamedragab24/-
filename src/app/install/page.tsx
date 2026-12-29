"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Download, Smartphone, Monitor, ShieldCheck, Info } from "lucide-react";

/**
 * WEB-05 — صفحة /install.
 *
 * التوزيع من المنصة نفسها بس: الملفات على R2 بتاع فهمت، والتحميل بيمر على
 * /api/app-download اللي بيرجع رابط موقّع قصير. مفيش GitHub ولا متاجر ولا مواقع خارجية.
 * المشاهدة الكاملة جوه التطبيقات، ونسخة الويب للتصفح والشراء بس.
 */

type Release = { available: boolean; version?: string; size?: number; publishedAt?: string };

const mb = (n?: number) => (n ? `${(n / 1048576).toFixed(0)} م.ب` : "");

function PlatformCard({
  platform,
  title,
  icon,
  buttonLabel,
}: {
  platform: "android" | "windows";
  title: string;
  icon: React.ReactNode;
  buttonLabel: string;
}) {
  const [rel, setRel] = useState<Release | null>(null);

  useEffect(() => {
    let ok = true;
    fetch(`/api/app-download?platform=${platform}&meta=1`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { available: false }))
      .then((d) => { if (ok) setRel(d); })
      .catch(() => { if (ok) setRel({ available: false }); });
    return () => { ok = false; };
  }, [platform]);

  return (
    <Card className="rounded-3xl border-2 border-primary/20 shadow-xl">
      <CardHeader className="space-y-2">
        {icon}
        <CardTitle className="text-2xl font-black">{title}</CardTitle>
        <p className="text-sm font-bold text-muted-foreground">
          {rel?.available
            ? `الإصدار ${rel.version || "—"}${rel.size ? ` · ${mb(rel.size)}` : ""}`
            : "جارٍ التحقق من الإصدار…"}
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        {rel && !rel.available ? (
          <p className="text-sm font-black text-amber-700 bg-amber-50 rounded-xl p-3">
            الإصدار مش متاح للتحميل حاليًا.
          </p>
        ) : (
          <a href={`/api/app-download?platform=${platform}`} className="block">
            <Button className="w-full h-14 rounded-2xl text-lg font-black gap-2" disabled={!rel?.available}>
              <Download size={22} /> {buttonLabel}
            </Button>
          </a>
        )}
      </CardContent>
    </Card>
  );
}

export default function InstallPage() {
  return (
    <div className="min-h-screen bg-gradient-to-b from-primary/10 to-white p-6 md:p-10" dir="rtl">
      <div className="max-w-3xl mx-auto space-y-8">
        <div className="text-center space-y-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="فهمت" className="h-20 w-auto mx-auto" />
          <h1 className="text-3xl md:text-5xl font-black font-headline">ثبّت تطبيق فهمت</h1>
          <p className="text-muted-foreground text-lg font-bold leading-relaxed">
            التطبيقات مجانية. المشاهدة الكاملة للدروس والجلسات داخل التطبيقات فقط، ونسخة الويب للتصفح والشراء وإدارة حسابك.
          </p>
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          <PlatformCard
            platform="android"
            title="أندرويد"
            icon={<Smartphone className="text-primary" size={36} />}
            buttonLabel="تحميل APK"
          />
          <PlatformCard
            platform="windows"
            title="ويندوز"
            icon={<Monitor className="text-primary" size={36} />}
            buttonLabel="تحميل ملف exe"
          />
        </div>

        <div className="rounded-2xl bg-amber-50 border-2 border-amber-200 p-5 space-y-2">
          <p className="flex items-center gap-2 font-black text-amber-900">
            <Info size={20} /> المشاهدة الكاملة داخل التطبيقات فقط
          </p>
          <p className="text-sm font-bold text-amber-900/80 leading-relaxed">
            موقع فهمت للتصفح والشراء وإدارة الحساب والمجموعات. تشغيل الدروس الكامل بيتم من تطبيق أندرويد أو تطبيق ويندوز بعد تسجيل الدخول بنفس الحساب المشتري.
          </p>
        </div>

        <div className="rounded-2xl border-2 p-5 space-y-2">
          <p className="font-black">التوزيع من موقع فهمت بس</p>
          <p className="text-sm font-bold text-muted-foreground leading-relaxed">
            مفيش متاجر تطبيقات ولا مواقع توزيع تانية. ملف الأندرويد (APK) وملف ويندوز (exe) بيتنزّلوا من هنا فقط،
            وكل تحميل بياخد رابطًا موقّعًا صالحًا ١٥ دقيقة. أي نسخة من مكان تاني مش مسؤولية المنصة.
          </p>
        </div>

        <div className="flex items-center justify-center gap-4 text-xs font-bold text-muted-foreground">
          <span className="flex items-center gap-2"><ShieldCheck size={16} /> الملفات رسمية من فهمت.</span>
          <Link href="/app" className="underline">خطوات التثبيت</Link>
        </div>
      </div>
    </div>
  );
}
