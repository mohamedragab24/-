"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Wrench, Loader2, RefreshCw, Home } from "lucide-react";
import { DEFAULT_MAINTENANCE_MESSAGE, formatRemaining, maintenanceRemainingMs } from "@/lib/maintenance";

type State = {
  active: boolean;
  enabled: boolean;
  startsAtMs: number;
  endsAtMs: number;
  message: string;
  serverNowMs: number;
};

/**
 * صفحة «الموقع تحت الصيانة» العامة.
 * بتقرا الحالة من /api/maintenance/state، وبتعرض العدّاد لو النهاية محددة،
 * وبتعيد المحاولة لوحدها لحد ما الصيانة تخلص — من غير ما الزائر يعمل أي حاجة.
 */
export default function MaintenanceView() {
  const [state, setState] = useState<State | null>(null);
  const [now, setNow] = useState(Date.now());
  const [checking, setChecking] = useState(false);
  const skew = useRef(0); // فرق ساعة السيرفر عن ساعة المتصفح

  const load = useCallback(async () => {
    setChecking(true);
    try {
      const res = await fetch("/api/maintenance/state", { cache: "no-store" });
      if (res.ok) {
        const data: State = await res.json();
        skew.current = Number(data.serverNowMs || Date.now()) - Date.now();
        setState(data);
        setNow(Date.now() + skew.current);
      }
    } catch { /* الشبكة وقعت — نحاول تاني بعد شوية */ }
    finally { setChecking(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  // عدّاد كل ثانية
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() + skew.current), 1000);
    return () => clearInterval(t);
  }, []);

  // إعادة قراءة الحالة كل ٣٠ ثانية، ولما الوقت يخلص نرجّع الزائر للموقع لوحده
  const finished = state?.endsAtMs ? now >= state.endsAtMs : false;
  useEffect(() => {
    if (!state) return;
    const t = setInterval(() => void load(), 30000);
    return () => clearInterval(t);
  }, [state, load]);

  useEffect(() => {
    if (!finished) return;
    const go = () => window.location.replace("/");
    go();
  }, [finished]);

  const remaining = state ? maintenanceRemainingMs(state, now) : 0;
  const message = (state?.message || "").trim() || DEFAULT_MAINTENANCE_MESSAGE;

  return (
    <div dir="rtl" className="min-h-[100dvh] w-full bg-gradient-to-b from-sky-50 via-white to-sky-100 flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-xl text-center space-y-6">
        <div className="flex justify-center">
          <div className="h-24 w-24 rounded-3xl bg-white shadow-xl shadow-sky-200/60 grid place-items-center overflow-hidden">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.png" alt="فهمت" className="h-16 w-16 object-contain" />
          </div>
        </div>

        <div className="space-y-2">
          <p className="inline-flex items-center gap-2 rounded-full bg-primary/10 text-primary px-4 py-1.5 text-sm font-black">
            <Wrench size={16} /> صيانة مؤقتة
          </p>
          <h1 className="text-3xl md:text-4xl font-black text-zinc-900 font-headline">فهمت تحت الصيانة دلوقتي</h1>
          <p className="text-zinc-600 font-bold text-base md:text-lg leading-relaxed">{message}</p>
        </div>

        {remaining > 0 ? (
          <div className="rounded-3xl bg-white border-2 border-sky-100 shadow-lg shadow-sky-100/60 p-6 space-y-2">
            <p className="text-xs font-black text-zinc-500">الوقت المتبقي للرجوع</p>
            <p className="text-3xl md:text-4xl font-black text-primary tabular-nums">{formatRemaining(remaining)}</p>
            <p className="text-[11px] font-bold text-zinc-400">
              الصفحة هتفتح لوحدها أول ما الصيانة تخلص — مش محتاج تعمل أي حاجة.
            </p>
          </div>
        ) : (
          <div className="rounded-3xl bg-white border-2 border-sky-100 shadow-lg shadow-sky-100/60 p-6 flex items-center justify-center gap-2 text-zinc-600 font-black">
            {checking ? <Loader2 size={18} className="animate-spin text-primary" /> : <RefreshCw size={18} className="text-primary" />}
            بنجهّز الموقع… هنرجع في لحظات
          </div>
        )}

        <div className="flex items-center justify-center gap-3 pt-2">
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-2 rounded-xl bg-primary text-white px-5 py-2.5 text-sm font-black shadow-lg shadow-primary/30 hover:opacity-95"
          >
            {checking ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />} تحقق من الحالة
          </button>
          <a
            href="/"
            className="inline-flex items-center gap-2 rounded-xl bg-white border px-5 py-2.5 text-sm font-black text-zinc-700 hover:bg-zinc-50"
          >
            <Home size={15} /> جرّب الموقع
          </a>
        </div>

        <p className="text-[11px] font-bold text-zinc-400 pt-4">
          للاستفسار العاجل: فريق دعم فهمت جاهز على واتساب من داخل التطبيق بعد الرجوع.
        </p>
      </div>
    </div>
  );
}
