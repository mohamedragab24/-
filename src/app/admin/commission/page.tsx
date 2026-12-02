"use client";
import { useCallback, useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { initializeFirebase } from "@/firebase";
import { useToast } from "@/hooks/use-toast";
import { Loader2, Percent } from "lucide-react";

async function call(name: string, data: any = {}): Promise<any> {
  const { firebaseApp } = initializeFirebase();
  return (await httpsCallable(getFunctions(firebaseApp, "us-central1"), name)(data)).data;
}

/** عمولة المنصة على جلسات الاستفهام: نسبة من المفهم + نسبة تُضاف على المستفهم فوق السعر. */
export default function AdminCommissionPage() {
  const { toast } = useToast();
  const [t, setT] = useState("10");
  const [s, setS] = useState("10");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<boolean | null>(null);
  const load = useCallback(async () => {
    try { const r = await call("adminGetPlatformCommission"); setT(String(r.teacherPct)); setS(String(r.studentPct)); setSaved(!!r.saved); }
    catch (e: any) { toast({ variant: "destructive", title: "تعذر التحميل", description: e?.message }); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [load]);
  const save = async () => {
    setBusy(true);
    try { await call("adminSetPlatformCommission", { teacherPct: Number(t), studentPct: Number(s) }); toast({ title: "تم حفظ النسب" }); setSaved(true); }
    catch (e: any) { toast({ variant: "destructive", title: "تعذر الحفظ", description: e?.message }); }
    finally { setBusy(false); }
  };
  const ex = 100, tf = Math.round(ex * Number(t || 0)) / 100, sf = Math.round(ex * Number(s || 0)) / 100;
  return (
    <div className="p-6 max-w-2xl mx-auto space-y-6 text-right" dir="rtl">
      <h1 className="text-3xl font-black flex items-center gap-2"><Percent /> عمولة المنصة</h1>
      <Card className="rounded-3xl border-2"><CardContent className="p-6 space-y-5">
        <p className="text-sm font-bold text-zinc-600">تنطبق على جلسات الاستفهام (الاستشارات). النسبة الأولى تُخصم من أرباح المفهم، والثانية تُضاف فوق السعر ويدفعها المستفهم. الحد الأقصى لكل نسبة 50%.</p>
        {saved === false && <p className="text-xs font-black text-amber-700">لم تُحفظ نسب بعد: المعمول به حاليًا الافتراضي (10% من المفهم، 10% على المستفهم).</p>}
        <div className="grid sm:grid-cols-2 gap-4">
          <div className="space-y-1"><label className="font-black text-sm">عمولة المفهم %</label><Input type="number" min={0} max={50} step="0.5" value={t} onChange={(e) => setT(e.target.value)} className="h-12 rounded-xl border-2" /></div>
          <div className="space-y-1"><label className="font-black text-sm">رسوم المستفهم % (فوق السعر)</label><Input type="number" min={0} max={50} step="0.5" value={s} onChange={(e) => setS(e.target.value)} className="h-12 rounded-xl border-2" /></div>
        </div>
        <div className="rounded-xl bg-zinc-50 p-4 text-sm font-black space-y-1">
          <p>مثال على جلسة سعرها {ex} ج.م:</p>
          <p>المستفهم يدفع {ex + sf} ج.م ({ex} + رسوم {sf})</p>
          <p>المفهم يستلم {ex - tf} ج.م (بعد عمولة {tf})</p>
          <p>نصيب المنصة {tf + sf} ج.م</p>
        </div>
        <Button onClick={save} disabled={busy} className="rounded-xl font-black">{busy ? <Loader2 className="animate-spin" /> : "حفظ"}</Button>
        <p className="text-[11px] text-zinc-500 font-bold">التغيير يسري على الجلسات التي تُدفع بعد الحفظ فقط، والجلسات المدفوعة سابقًا تبقى بنسبها وقت الدفع.</p>
      </CardContent></Card>
    </div>
  );
}
