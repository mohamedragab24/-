"use client";

import { useEffect, useState } from "react";
import { useUser } from "@/firebase";
import { getFunctions, httpsCallable } from "@/lib/fn-client";

export default function BridgeStatusCard() {
  const [st, setSt] = useState<any>(null);
  const [err, setErr] = useState("");
  const { user } = useUser();
  const uid = user?.uid || "";
  useEffect(() => {
    if (!uid) return;
    let alive = true;
    let fails = 0;
    const load = async () => {
      try {
        try { await user?.getIdToken(); } catch (_) {}
        const r: any = await httpsCallable(getFunctions(), "getBridgeStatus")({});
        fails = 0;
        if (alive) { setSt(r.data); setErr(""); }
      } catch (e: any) {
        fails++;
        if (alive && fails >= 3 && !st) setErr("تعذر قراءة حالة البوت، هنحاول تاني.");
      }
    };
    load();
    const t = setInterval(load, 5000);
    return () => { alive = false; clearInterval(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid]);
  const setR = async (hours: number) => { try { await httpsCallable(getFunctions(), "setBridgeRestriction")({ hours }); } catch (e: any) { setErr(e?.message || "فشل"); } };
  if (!st) return err ? <div className="rounded-xl border p-3 text-sm text-red-600" dir="rtl">{err}</div> : null;
  const restrictedBox = st.restrictedUntil ? (
    <div className="rounded-xl border-2 border-red-400 bg-red-50 p-3 text-sm text-red-800 space-y-2" dir="rtl">
      <div className="font-bold">⛔ رقم البوت مقيّد من واتساب (مسجّل لحد {new Date(st.restrictedUntil).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" })}).</div>
      <div>الحملات والتجربة متوقفة (ممنوع محادثات جديدة). ردود البوت على المحادثات الموجودة شغالة. كود OTP لرقم جديد ممكن ميوصلش لحد ما القيد ينتهي.</div>
      <button className="underline" onClick={() => setR(0)}>القيد خلص، رجّع الإرسال</button>
    </div>
  ) : (
    <button className="text-xs underline text-muted-foreground" dir="rtl" onClick={() => setR(5)}>واتساب قيّد الرقم؟ سجّل قيد 5 ساعات (بيوقف الحملات)</button>
  );
  if (st.up) return (
    <div className="space-y-2">{restrictedBox}
    <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-800" dir="rtl">
      ● بوت واتساب متصل وشغال.
    </div></div>
  );
  return (
    <div className="space-y-2">{restrictedBox}
    <div className="rounded-xl border-2 border-amber-400 bg-amber-50 p-4 space-y-3" dir="rtl">
      <div className="font-bold text-amber-900">بوت واتساب مش متصل دلوقتي، فمفيش رسايل بتتبعت (ولا كود OTP ولا حملات).</div>
      {st.pairingCode ? (
        <div className="space-y-2">
          <div className="text-sm">اربطه من موبايل رقم البوت {st.phone ? `(${st.phone})` : ""}: واتساب ← الإعدادات ← الأجهزة المرتبطة ← ربط جهاز ← «الربط برقم الهاتف بدلاً من ذلك» ← اكتب الكود ده:</div>
          <div dir="ltr" className="text-center text-4xl font-black tracking-[0.3em] select-all bg-white rounded-lg py-3 border">{String(st.pairingCode).replace(/(.{4})(.{4})/, "$1-$2")}</div>
          <div className="text-xs text-amber-800">الكود بيتغير كل شوية وبيخلص بسرعة، لو قالك غلط استنى كود جديد يظهر هنا (بيتحدث لوحده) واكتبه بسرعة. عمرك الحالي: {st.pairingAgeSec} ثانية.</div>
        </div>
      ) : (
        <div className="text-sm">بيجهّز كود ربط جديد... استنى لحد 30 ثانية وهيظهر هنا. {st.seenAgoSec != null ? `(آخر إشارة من البوت من ${st.seenAgoSec} ثانية)` : "(البوت مبعتش أي إشارة)"}</div>
      )}
    </div></div>
  );
}
