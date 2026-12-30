"use client";

import { useEffect, useMemo, useState } from "react";
import { useFirestore, useDoc, useMemoFirebase } from "@/firebase";
import { doc, setDoc } from "firebase/firestore";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { Wrench, Power, Save, ExternalLink, Clock, CheckCircle2, AlertTriangle, Loader2 } from "lucide-react";
import {
  DEFAULT_MAINTENANCE_MESSAGE, formatRemaining,
  isMaintenanceActive, maintenanceRemainingMs, normalizeMaintenance,
} from "@/lib/maintenance";

/**
 * إعداد «وضع الصيانة» — بيتحفظ في settings/maintenance
 * (نفس المكان اللي السيرفر بيقراه في /api/maintenance/state والـmiddleware).
 *
 * - تشغيل/إيقاف.
 * - وقت بداية ووقت نهاية (اختياري): لو النهاية محددة الموقع بيرجع لوحده.
 * - رسالة بتظهر للزوار.
 * - الأدمن بيفضل داخل على /admin، والـAPI مفتوح عشان التطبيق ما يقعش.
 */
const toLocalInput = (ms: number) => {
  if (!ms) return "";
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const fromLocalInput = (v: string) => {
  if (!v) return 0;
  const t = new Date(v).getTime();
  return Number.isFinite(t) ? t : 0;
};

export default function AdminMaintenancePage() {
  const firestore = useFirestore();
  const { toast } = useToast();
  const ref = useMemoFirebase(() => (firestore ? doc(firestore, "settings", "maintenance") : null), [firestore]);
  const { data: raw } = useDoc(ref);

  const saved = useMemo(() => normalizeMaintenance(raw), [raw]);
  const [enabled, setEnabled] = useState(false);
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!raw || loaded) return;
    setEnabled(saved.enabled);
    setStartsAt(toLocalInput(saved.startsAtMs));
    setEndsAt(toLocalInput(saved.endsAtMs));
    setMessage(saved.message);
    setLoaded(true);
  }, [raw, saved, loaded]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const draft = {
    enabled,
    startsAtMs: fromLocalInput(startsAt),
    endsAtMs: fromLocalInput(endsAt),
    message: message.trim(),
  };
  const activeNow = isMaintenanceActive(saved, now);
  const draftActive = isMaintenanceActive(draft, now);
  const remaining = maintenanceRemainingMs(saved, now);

  const save = async (override?: Partial<{ enabled: boolean }>) => {
    if (!firestore) return;
    setSaving(true);
    try {
      const payload = {
        enabled: override?.enabled !== undefined ? override.enabled : enabled,
        startsAtMs: fromLocalInput(startsAt),
        endsAtMs: fromLocalInput(endsAt),
        message: message.trim().slice(0, 400),
        updatedAt: new Date().toISOString(),
        updatedBy: "admin-panel",
      };
      await setDoc(doc(firestore, "settings", "maintenance"), payload, { merge: true });
      if (override?.enabled !== undefined) setEnabled(override.enabled);
      toast({
        title: payload.enabled ? "وضع الصيانة اتشغّل" : "وضع الصيانة اتوقف",
        description: payload.enabled
          ? "الموقع هيقفل للزوار خلال ثواني، لوحة التحكم والـAPI شغالين زي ما هما."
          : "الموقع رجع للزوار على طول.",
      });
    } catch (e: any) {
      toast({ variant: "destructive", title: "تعذّر الحفظ", description: e?.message || "الإعداد ده محتاج صلاحية أدمن كامل." });
    } finally { setSaving(false); }
  };

  const setQuickEnd = (minutes: number) => {
    const base = fromLocalInput(startsAt) || Date.now();
    setEndsAt(toLocalInput(Math.max(Date.now(), base) + minutes * 60000));
    if (!startsAt) setStartsAt(toLocalInput(Date.now()));
  };

  return (
    <div className="p-6 md:p-10 space-y-6 text-right max-w-4xl" dir="rtl">
      <div className="border-r-8 border-primary pr-6">
        <h1 className="text-3xl md:text-4xl font-black font-headline text-zinc-900 flex items-center gap-3"><Wrench className="text-primary" /> وضع الصيانة</h1>
        <p className="text-muted-foreground text-base font-bold">
          لما تشغّله، كل صفحات الموقع بتتحوّل لصفحة «تحت الصيانة» تلقائيًا. لوحة التحكم ومسارات الـAPI بتفضل شغالة، والصفحة بترجع لوحدها أول ما الوقت يخلص.
        </p>
      </div>

      {/* حالة حالية */}
      <div className={cn("rounded-2xl border-2 p-4 flex flex-wrap items-center gap-3", activeNow ? "bg-amber-50 border-amber-200" : "bg-emerald-50 border-emerald-200")}>
        {activeNow ? <AlertTriangle className="text-amber-600" size={22} /> : <CheckCircle2 className="text-emerald-600" size={22} />}
        <div className="flex-1 min-w-[200px]">
          <p className="font-black text-zinc-900">{activeNow ? "الموقع تحت الصيانة الآن" : "الموقع شغال عادي"}</p>
          <p className="text-xs font-bold text-zinc-600">
            {activeNow && remaining > 0
              ? `هيرجع لوحده بعد ${formatRemaining(remaining)}`
              : activeNow
              ? "من غير وقت نهاية — هيفضل مقفول لحد ما توقفه من هنا."
              : saved.enabled && saved.startsAtMs && now < saved.startsAtMs
              ? `مجدولة تبدأ ${new Date(saved.startsAtMs).toLocaleString("ar-EG")}`
              : "مفيش صيانة مجدولة."}
          </p>
        </div>
        <Button
          onClick={() => void save({ enabled: !saved.enabled })}
          disabled={saving}
          className={cn("rounded-xl font-black gap-2", saved.enabled ? "bg-zinc-900" : "bg-primary")}
        >
          {saving ? <Loader2 size={16} className="animate-spin" /> : <Power size={16} />}
          {saved.enabled ? "إيقاف الصيانة" : "تشغيل الصيانة الآن"}
        </Button>
      </div>

      {/* الإعدادات */}
      <div className="rounded-2xl border-2 bg-white p-5 space-y-5">
        <div className="grid md:grid-cols-2 gap-4">
          <div className="space-y-1">
            <label className="text-xs font-black text-zinc-600 flex items-center gap-1"><Clock size={13} /> وقت البداية (اختياري)</label>
            <Input type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} className="h-11 rounded-xl font-bold" dir="ltr" />
            <p className="text-[11px] font-bold text-zinc-400">سيبه فاضي = تبدأ فورًا مع التشغيل.</p>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-black text-zinc-600 flex items-center gap-1"><Clock size={13} /> وقت النهاية (اختياري)</label>
            <Input type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} className="h-11 rounded-xl font-bold" dir="ltr" />
            <p className="text-[11px] font-bold text-zinc-400">سيبه فاضي = لحد ما توقفها بنفسك.</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-black text-zinc-500">مدة سريعة:</span>
          {[15, 30, 60, 120].map((m) => (
            <button key={m} onClick={() => setQuickEnd(m)} className="rounded-full border px-3 py-1 text-[11px] font-black text-zinc-600 hover:bg-zinc-50">
              {m < 60 ? `${m} دقيقة` : `${m / 60} ساعة`}
            </button>
          ))}
          <button onClick={() => setEndsAt("")} className="rounded-full border px-3 py-1 text-[11px] font-black text-zinc-500 hover:bg-zinc-50">بدون نهاية</button>
        </div>

        <div className="space-y-1">
          <label className="text-xs font-black text-zinc-600">الرسالة اللي تظهر للزوار</label>
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            rows={3}
            maxLength={400}
            placeholder={DEFAULT_MAINTENANCE_MESSAGE}
            className="w-full rounded-xl border px-3 py-2.5 text-sm font-bold focus:outline-none focus:ring-2 focus:ring-primary/30"
          />
          <p className="text-[11px] font-bold text-zinc-400">فاضي = الرسالة الافتراضية: «{DEFAULT_MAINTENANCE_MESSAGE}»</p>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <Button onClick={() => void save()} disabled={saving} className="rounded-xl font-black gap-2 h-11 px-6">
            {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} حفظ الإعدادات
          </Button>
          <a href="/maintenance" target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-xl border px-4 h-11 text-sm font-black text-zinc-700 hover:bg-zinc-50">
            <ExternalLink size={15} /> معاينة صفحة الصيانة
          </a>
          <Badge variant="outline" className={cn("font-black", draftActive ? "text-amber-700 border-amber-300" : "text-zinc-500")}>
            {draftActive ? "بالإعدادات دي: الموقع مقفول الآن" : "بالإعدادات دي: الموقع مفتوح الآن"}
          </Badge>
        </div>
      </div>

      <div className="rounded-2xl bg-zinc-50 border p-4 text-[12px] font-bold text-zinc-600 space-y-1">
        <p>• الفرض بيحصل على مستوى الموقع كله (middleware)، فمفيش صفحة بتنسى.</p>
        <p>• المستثنى: <span dir="ltr">/admin</span> و<span dir="ltr">/login</span> عشان الإدارة تدخل، و<span dir="ltr">/api/*</span> عشان التطبيق ما يقعش.</p>
        <p>• الصفحة بتقرا الحالة من <span dir="ltr">/api/maintenance/state</span>، وبتحدّث نفسها كل ٣٠ ثانية، وبترجع للزائر لوحده لما النهاية تعدّي.</p>
      </div>
    </div>
  );
}
