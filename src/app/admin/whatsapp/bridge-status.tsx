"use client";

import { useEffect, useState } from "react";
import { getFunctions, httpsCallable } from "@/lib/fn-client";

export default function BridgeStatusCard() {
  const [st, setSt] = useState<any>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const r: any = await httpsCallable(getFunctions(), "getBridgeStatus")({});
        if (alive) { setSt(r.data); setErr(""); }
      } catch (e: any) { if (alive) setErr(e?.message || "تعذر قراءة حالة البوت"); }
    };
    load();
    const t = setInterval(load, 4000);
    return () => { alive = false; clearInterval(t); };
  }, []);
  if (!st) return err ? <div className="rounded-xl border p-3 text-sm text-red-600" dir="rtl">{err}</div> : null;
  if (st.up) return (
    <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-800" dir="rtl">
      ● بوت واتساب متصل وشغال.
    </div>
  );
  return (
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
    </div>
  );
}
