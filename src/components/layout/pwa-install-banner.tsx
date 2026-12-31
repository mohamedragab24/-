
"use client";

import { useState, useEffect } from "react";
import { Download, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useDoc, useFirestore, useMemoFirebase } from "@/firebase";
import { doc } from "firebase/firestore";
import { usePathname } from "next/navigation";

/**
 * بانر تثبيت التطبيق — شريط في تدفق الصفحة تحت الهيدر (مش عائم).
 * كان عائم (fixed) وبيغطي العناوين والأزرار في كل الصفحات، فبقى جزء من التخطيط:
 * المحتوى بينزل تحته ومش بيحصل أي تغطية. و«ليس الآن» بتتفتكر ٧ أيام.
 */
export function PWAInstallBanner() {
  const pathname = usePathname();
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [showBanner, setShowBanner] = useState(false);
  const [isMounted, setIsMounted] = useState(false);
  const DISMISS_KEY = "pwa_install_dismissed_at";
  const DISMISS_DAYS = 7;
  const firestore = useFirestore();

  const settingsRef = useMemoFirebase(() => {
    if (!firestore) return null;
    return doc(firestore, "settings", "general");
  }, [firestore]);

  const { data: settings } = useDoc(settingsRef);

  const isExcludedPath = pathname === "/login" || pathname === "/forgot-password" || pathname === "/signup";

  useEffect(() => {
    setIsMounted(true);

    const isStandalone = window.matchMedia('(display-mode: standalone)').matches 
      || (window.navigator as any).standalone;

    if (isStandalone) return;

    // لو المستخدم قال «ليس الآن» نسيبه في حاله ٧ أيام
    let dismissedRecently = false;
    try {
      const at = Number(localStorage.getItem(DISMISS_KEY) || 0);
      dismissedRecently = at > 0 && Date.now() - at < DISMISS_DAYS * 86400000;
    } catch (_) {}

    // إظهار الشريط بعد ثانيتين من التحميل
    const showTimer = setTimeout(() => {
      if (!isExcludedPath && !dismissedRecently) {
        setShowBanner(true);
      }
    }, 2000);

    const handleBeforeInstallPrompt = (e: any) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);

    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
      clearTimeout(showTimer);
    };
  }, [isExcludedPath]);

  const dismiss = () => {
    try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch (_) {}
    setShowBanner(false);
  };

  const handleInstallClick = async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === "accepted") {
        try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch (_) {}
        setShowBanner(false);
        setDeferredPrompt(null);
      }
    } else {
      alert("يرجى الضغط على زر الخيارات في متصفحك واختيار 'إضافة إلى الشاشة الرئيسية' أو 'تثبيت التطبيق'.");
      dismiss();
    }
  };

  // نفس مصدر لوجو الهيدر: اللوجو الصغير من إعدادات الموقع، وإلا /logo.png.
  // مفيش روابط صور خارجية في الواجهة: لو الرابط المرفوع في الإعدادات مكسور، بنرجع للملف المحلي.
  const bannerLogo = String(settings?.miniIconUrl || settings?.logoUrl || "").trim() || "/logo.png";

  if (!isMounted || !showBanner || isExcludedPath) return null;

  return (
    <div className="w-full px-3 pt-3" dir="rtl">
      <div className="max-w-[1200px] mx-auto bg-white border-2 border-primary/20 shadow-sm rounded-2xl px-3 py-2 flex items-center justify-between gap-3 flex-wrap sm:flex-nowrap">
        <div className="flex items-center gap-3 flex-1 min-w-0">
          <div className="w-10 h-10 flex items-center justify-center shrink-0 overflow-hidden bg-transparent">
            <img
              src={bannerLogo}
              className="w-full h-full object-contain"
              alt="Logo"
              onError={(e) => { const el = e.currentTarget as HTMLImageElement; if (!el.dataset.fb) { el.dataset.fb = "1"; el.src = "/logo.png"; } }}
            />
          </div>
          <div className="text-right truncate">
            <h4 className="font-black text-zinc-900 text-sm leading-tight truncate">تثبيت تطبيق {String(settings?.siteTitle || "فهمت").replace("فهمني", "فهمت")}</h4>
            <div className="flex items-center gap-1.5 mt-0.5">
              <div className="flex">
                {[1,2,3,4,5].map(s => <Star key={s} size={10} className="fill-yellow-400 text-yellow-400" />)}
              </div>
              <p className="text-[10px] text-zinc-400 font-bold truncate">أسرع وأخف على هاتفك</p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            onClick={handleInstallClick}
            className="h-10 px-5 rounded-xl font-black text-sm bg-primary hover:bg-primary/90 text-white"
          >
            <Download size={16} className="ml-1.5" /> تثبيت
          </Button>
          <Button
            variant="ghost"
            onClick={dismiss}
            className="h-10 px-3 rounded-xl font-black text-sm text-zinc-500 hover:text-zinc-700"
          >
            ليس الآن
          </Button>
        </div>
      </div>
    </div>
  );
}
