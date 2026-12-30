"use client";
import { doc } from "firebase/firestore";
import { Card, CardContent } from "@/components/ui/card";
import { useDoc, useFirestore, useMemoFirebase } from "@/firebase";
import { Percent } from "lucide-react";

/**
 * #28 — نسب المفهم والمنصة: صفحة عرض للقراءة فقط.
 *
 * النسب المعتمدة ثابتة في الإعدادات القانونية (settings/legal) ومفيش خانة إدخال هنا،
 * ومفيش أي نسبة أو رسوم على المستفهم: هو يدفع السعر المعلن فقط.
 *   جلسة التفهيم: المفهم 80% والمنصة 20% — تُخصم من حصة المفهم.
 *   الكورس الجاهز: المفهم 85% والمنصة 15% — تُخصم من حصة المفهم.
 */
export default function AdminCommissionPage() {
  const firestore = useFirestore();
  const legalRef = useMemoFirebase(() => (firestore ? doc(firestore, "settings", "legal") : null), [firestore]);
  const legacyRef = useMemoFirebase(() => (firestore ? doc(firestore, "settings", "platformCommission") : null), [firestore]);
  const { data } = useDoc(legalRef);
  const { data: legacy } = useDoc(legacyRef);
  // نفس ترتيب قراءة السيرفر: settings/legal ثم الإعداد القديم. مفيش نسبة مكتوبة هنا.
  const num = (v: any): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  const sPlat = num(data?.sessionPlatformPercent) ?? num(legacy?.teacherPct);
  const sMuf = num(data?.sessionMufhimPercent) ?? (sPlat != null ? 100 - sPlat : null);
  const cPlat = num(data?.coursePlatformPercent);
  const cMuf = num(data?.courseMufhimPercent) ?? (cPlat != null ? 100 - cPlat : null);
  const pct = (v: number | null) => (v == null ? "—" : `${v}%`);

  return (
    <div className="p-6 max-w-2xl mx-auto space-y-6 text-right" dir="rtl">
      <h1 className="text-3xl font-black flex items-center gap-2"><Percent /> نسبة المنصة ومستحقات المفهم</h1>
      <Card className="rounded-3xl border-2"><CardContent className="p-6 space-y-6">
        <p className="text-sm font-bold text-zinc-600">بتتخصم من حصة المفهم، وبتتحسب على المبلغ المدفوع بعد أي خصم. المستفهم بيدفع السعر المعلن زي ما هو.</p>
        <div className="grid sm:grid-cols-2 gap-4">
          <div className="rounded-2xl border-2 p-5 space-y-2">
            <p className="font-black text-lg">جلسة التفهيم</p>
            <p className="text-sm font-bold text-zinc-600">نسبة المنصة {pct(sPlat)} · مستحقات المفهم {pct(sMuf)}</p>
          </div>
          <div className="rounded-2xl border-2 p-5 space-y-2">
            <p className="font-black text-lg">الكورس الجاهز</p>
            <p className="text-sm font-bold text-zinc-600">نسبة المنصة {pct(cPlat)} · مستحقات المفهم {pct(cMuf)}</p>
          </div>
        </div>
      </CardContent></Card>
    </div>
  );
}
