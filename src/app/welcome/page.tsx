"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CheckCircle2, Smartphone, Globe } from "lucide-react";

/** شاشة بعد نجاح إنشاء الحساب: المتابعة في التطبيق أو في المتصفح. */
export default function WelcomePage() {
  const router = useRouter();
  const [android, setAndroid] = useState(false);
  useEffect(() => { setAndroid(/android/i.test(navigator.userAgent)); }, []);

  const openApp = () => {
    if (android) {
      // يفتح التطبيق لو منزّل، وإلا يرجع لصفحة التحميل
      const fallback = encodeURIComponent("https://www.fahemt.online/app");
      window.location.href = `intent://open#Intent;scheme=fahmny;package=com.Fahmani;S.browser_fallback_url=${fallback};end`;
    } else {
      router.push("/app");
    }
  };

  return (
    <div className="min-h-[70vh] flex items-center justify-center p-6" dir="rtl">
      <Card className="rounded-[2.5rem] border-2 p-8 md:p-12 max-w-lg w-full text-center space-y-8">
        <CheckCircle2 className="mx-auto text-emerald-500" size={64} />
        <div className="space-y-2">
          <h1 className="text-3xl font-black">تم إنشاء حسابك بنجاح</h1>
          <p className="text-zinc-500 font-bold">اختر كيف تحب تكمل:</p>
        </div>
        <div className="space-y-4">
          <Button onClick={openApp} className="w-full h-14 rounded-2xl font-black text-lg gap-2"><Smartphone size={22} /> المتابعة في التطبيق</Button>
          <Button onClick={() => router.push("/profile")} variant="outline" className="w-full h-14 rounded-2xl font-black text-lg gap-2 border-2"><Globe size={22} /> المتابعة في المتصفح</Button>
        </div>
        {!android && <p className="text-xs text-zinc-400 font-bold">التطبيق متاح لأندرويد. اضغط "المتابعة في التطبيق" لصفحة التحميل.</p>}
      </Card>
    </div>
  );
}
