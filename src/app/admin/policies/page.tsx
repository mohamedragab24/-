"use client";

import { useEffect, useState } from "react";
import { doc, getDoc, setDoc, serverTimestamp } from "firebase/firestore";
import { useFirestore, useUser } from "@/firebase";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";

/**
 * #50 — إعدادات السياسة: المدد التي تُطبّق فعليًا على السيرفر، من مكان واحد.
 *
 * الصفحة بتقرأ وتكتب `settings/legal` (كتابة الأدمن مسموحة في القواعد)، وكل رقم هنا
 * بيُقرأ منه على السيرفر وقت التنفيذ: نوافذ الشكوى، حجز الحصة، احتفاظ التسجيل،
 * مدد المجموعة (سماح/قراءة فقط/احتفاظ/استرداد المجموعة الفاضية)، ونافذة استرداد الكورس.
 * مفيش رقم مكتوب في الكود بيتغيّر من هنا — اللي بيتغيّر هو اللي بيتقرأ.
 */
const FIELDS: { key: string; label: string; unit: string; hint: string }[] = [
  { key: "sessionComplaintWindowHours", label: "نافذة الشكوى على الجلسة", unit: "ساعة", hint: "الشكوى على الجودة أو غياب المفهم بعد انتهاء الجلسة" },
  { key: "earningsHoldDays", label: "حجز حصة المفهم", unit: "يوم", hint: "من انتهاء الجلسة، لو مفيش شكوى" },
  { key: "earningsHoldMaxDaysWithComplaint", label: "سقف الحجز مع شكوى", unit: "يوم", hint: "أقصى مدة تفضل محجوزة لو فيه شكوى مفتوحة" },
  { key: "sessionRecordingRetentionDays", label: "احتفاظ تسجيل الاستفهام", unit: "يوم", hint: "من انتهاء الجلسة، وبعدها يُحذف تلقائيًا" },
  { key: "courseRefundWindowDays", label: "نافذة استرداد الكورس", unit: "يوم", hint: "من تاريخ الشراء" },
  { key: "groupGraceDays", label: "سماح المجموعة", unit: "يوم", hint: "بعد انتهاء الاشتراك" },
  { key: "groupReadOnlyDays", label: "قراءة فقط للمجموعة", unit: "يوم", hint: "بعد فترة السماح" },
  { key: "groupSuspendRetentionDays", label: "احتفاظ المجموعة الموقوفة", unit: "يوم", hint: "قبل الحذف النهائي" },
  { key: "groupEmptyRefundDays", label: "استرداد المجموعة الفاضية", unit: "يوم", hint: "من بداية الاشتراك" },
];

export default function AdminPoliciesPage() {
  const firestore = useFirestore();
  const { user } = useUser();
  const { toast } = useToast();
  const [values, setValues] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!firestore) return;
    (async () => {
      try {
        const d = (await getDoc(doc(firestore, "settings", "legal"))).data() || {};
        const v: Record<string, string> = {};
        for (const f of FIELDS) v[f.key] = d[f.key] != null ? String(d[f.key]) : "";
        setValues(v);
      } catch (e: any) {
        toast({ variant: "destructive", title: "تعذر تحميل الإعدادات", description: e?.message });
      } finally { setLoading(false); }
    })();
  }, [firestore, toast]);

  const save = async () => {
    if (!firestore) return;
    setBusy(true);
    try {
      const patch: Record<string, any> = { updatedAtMs: Date.now(), updatedBy: user?.uid || "" };
      for (const f of FIELDS) {
        const raw = String(values[f.key] || "").trim();
        if (!raw) continue;
        const n = Number(raw);
        if (!Number.isFinite(n) || n < 0) { toast({ variant: "destructive", title: `قيمة غير صحيحة في «${f.label}»` }); setBusy(false); return; }
        patch[f.key] = n;
      }
      await setDoc(doc(firestore, "settings", "legal"), { ...patch, updatedAt: serverTimestamp() }, { merge: true });
      toast({ title: "تم حفظ إعدادات السياسة", description: "الأرقام دي هي اللي السيرفر بيقرأها وقت التنفيذ." });
    } catch (e: any) {
      toast({ variant: "destructive", title: "تعذر الحفظ", description: e?.message });
    } finally { setBusy(false); }
  };

  return (
    <div className="p-6 md:p-10 max-w-3xl mx-auto space-y-6" dir="rtl">
      <div className="border-r-8 border-primary pr-6">
        <h1 className="text-3xl font-black">إعدادات السياسة</h1>
        <p className="text-muted-foreground">كل المدد اللي بتُطبّق فعليًا على السيرفر — من مكان واحد، بدون نشر.</p>
      </div>
      <Card className="rounded-3xl border-2"><CardContent className="p-6 space-y-5">
        {loading ? <p className="font-bold opacity-60">جارٍ التحميل…</p> : (
          <div className="grid sm:grid-cols-2 gap-4">
            {FIELDS.map((f) => (
              <div key={f.key} className="space-y-1">
                <Label className="font-black text-sm">{f.label} ({f.unit})</Label>
                <Input type="number" min={0} value={values[f.key] || ""} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} className="h-12 rounded-xl border-2 font-bold" />
                <p className="text-[11px] text-zinc-500 font-bold">{f.hint}</p>
              </div>
            ))}
          </div>
        )}
        <Button onClick={save} disabled={busy || loading} className="w-full h-12 rounded-xl font-black">{busy ? "جارٍ الحفظ…" : "حفظ الإعدادات"}</Button>
        <p className="text-[11px] text-zinc-500 font-bold">التغيير بيسري على العمليات الجديدة. العمليات اللي بدأت قبل الحفظ بتحتفظ بمدتها المحسوبة وقت بدايتها.</p>
      </CardContent></Card>
    </div>
  );
}
