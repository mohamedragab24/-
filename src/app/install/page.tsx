"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Download, Smartphone, Monitor, ShieldCheck, Info } from "lucide-react";

/**
 * WEB-05 — صفحة /install.
 * الصفحة بتقول الحقيقة: المشاهدة الكاملة جوه التطبيقات، ونسخة الويب للتصفح والشراء بس.
 * مفيش أي وعد بتشغيل الفيديو من المتصفح.
 */

const ANDROID_REPO = "minostore/mp42";
const WINDOWS_REPO = "mohamedragab24/mp42";

// نسخ احتياطية لو تعذر قراءة آخر إصدار من GitHub
const ANDROID_FALLBACK = {
  version: "1.1.115",
  url: `https://github.com/${ANDROID_REPO}/releases/download/build-115/app-arm64-v8a-release.apk`,
  size: 73685530,
};
const WINDOWS_FALLBACK = {
  version: "1.1.141",
  url: `https://github.com/${WINDOWS_REPO}/releases/download/build-1141-windows/FahemtSetup-1.1.141.exe`,
  size: 75028451,
};

type Pkg = { version: string; url: string; size: number };

const mb = (n: number) => (n ? `${(n / 1048576).toFixed(0)} م.ب` : "");

export default function InstallPage() {
  const [android, setAndroid] = useState<Pkg>(ANDROID_FALLBACK);
  const [windows, setWindows] = useState<Pkg>(WINDOWS_FALLBACK);

  useEffect(() => {
    (async () => {
      try {
        const r = await fetch(`https://api.github.com/repos/${ANDROID_REPO}/releases/latest`, { headers: { Accept: "application/vnd.github+json" } });
        if (r.ok) {
          const rel = await r.json();
          const a = (rel.assets || []).find((x: any) => /^(app|fahemt)-arm64-v8a-release\.apk$/.test(String(x.name)));
          const v = /(\d+(?:\.\d+){1,3})/.exec(String(rel.name || "")) || /(\d+(?:\.\d+){1,3})/.exec(String(rel.tag_name || ""));
          if (a) setAndroid({ version: v ? v[1] : ANDROID_FALLBACK.version, url: String(a.browser_download_url), size: Number(a.size || 0) });
        }
      } catch (_) {}
      try {
        const r = await fetch(`https://api.github.com/repos/${WINDOWS_REPO}/releases?per_page=30`, { headers: { Accept: "application/vnd.github+json" } });
        if (r.ok) {
          const list = await r.json();
          const rel = (list || []).find((x: any) => /-windows$/.test(String(x.tag_name || "")));
          const a = rel && (rel.assets || []).find((x: any) => /\.exe$/i.test(String(x.name)));
          const v = rel ? /(\d+(?:\.\d+){1,3})/.exec(String(rel.name || "")) : null;
          if (a) setWindows({ version: v ? v[1] : WINDOWS_FALLBACK.version, url: String(a.browser_download_url), size: Number(a.size || 0) });
        }
      } catch (_) {}
    })();
  }, []);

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
          <Card className="rounded-3xl border-2 border-primary/20 shadow-xl">
            <CardHeader className="space-y-2">
              <Smartphone className="text-primary" size={36} />
              <CardTitle className="text-2xl font-black">أندرويد</CardTitle>
              <p className="text-sm font-bold text-muted-foreground">الإصدار {android.version} — ملف APK</p>
            </CardHeader>
            <CardContent className="space-y-3">
              <a href={android.url} download className="block">
                <Button className="w-full h-14 rounded-2xl text-lg font-black gap-2">
                  <Download size={22} /> تحميل APK {android.size ? `· ${mb(android.size)}` : ""}
                </Button>
              </a>
              <Link href="/app" className="block text-center text-sm font-black text-primary underline">
                خطوات التثبيت بالتفصيل
              </Link>
            </CardContent>
          </Card>

          <Card className="rounded-3xl border-2 border-primary/20 shadow-xl">
            <CardHeader className="space-y-2">
              <Monitor className="text-primary" size={36} />
              <CardTitle className="text-2xl font-black">ويندوز</CardTitle>
              <p className="text-sm font-bold text-muted-foreground">الإصدار {windows.version} — ملف تثبيت مباشر</p>
            </CardHeader>
            <CardContent className="space-y-3">
              <a href={windows.url} download className="block">
                <Button className="w-full h-14 rounded-2xl text-lg font-black gap-2">
                  <Download size={22} /> تحميل ملف exe {windows.size ? `· ${mb(windows.size)}` : ""}
                </Button>
              </a>
            </CardContent>
          </Card>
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
            وأي نسخة من مكان تاني مش مسؤولية المنصة.
          </p>
        </div>

        <p className="flex items-center justify-center gap-2 text-xs font-bold text-muted-foreground">
          <ShieldCheck size={16} /> الملفات رسمية من فهمت. حمّلها من هذه الصفحة فقط.
        </p>
      </div>
    </div>
  );
}
