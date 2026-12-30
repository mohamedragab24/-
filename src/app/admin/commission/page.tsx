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
const DEFAULTS = { sessionMufhimPercent: 80, sessionPlatformPercent: 20, courseMufhimPercent: 85, coursePlatformPercent: 15 };

export default function AdminCommissionPage() {
  const firestore = useFirestore();
  const ref = useMemoFirebase(() => (firestore ? doc(firestore, "settings", "legal") : null), [firestore]);
  const { data } = useDoc(ref);
  const num = (v: any, d: number) => (Number.isFinite(Number(v)) ? Number(v) : d);
  const sMuf = num(data?.sessionMufhimPercent, DEFAULTS.sessionMufhimPercent);
  const sPlat = num(data?.sessionPlatformPercent, DEFAULTS.sessionPlatformPercent);
  const cMuf = num(data?.courseMufhimPercent, DEFAULTS.courseMufhimPercent);
  const cPlat = num(data?.coursePlatformPercent, DEFAULTS.coursePlatformPercent);

  return (
    <div className="p-6 max-w-2xl mx-auto space-y-6 text-right" dir="rtl">
      <h1 className="text-3xl font-black flex items-center gap-2"><Percent /> نسب المفهم والمنصة</h1>
      <Card className="rounded-3xl border-2"><CardContent className="p-6 space-y-6">
        <p className="text-sm font-bold text-zinc-600">
          النسب معتمدة في الإعدادات القانونية (settings/legal) وتُقرأ منها مباشرة. المستفهم يدفع السعر المعلن فقط،
          ومفيش أي نسبة أو رسوم عليه، وتكلفة وسيلة الدفع على المنصة.
        </p>
        <div className="grid sm:grid-cols-2 gap-4">
          <div className="rounded-2xl border-2 p-5 space-y-2">
            <p className="font-black text-lg">جلسة التفهيم</p>
            <p className="text-sm font-bold text-zinc-600">المفهم {sMuf}% · المنصة {sPlat}%</p>
            <p className="text-xs font-bold text-zinc-500">تُخصم من حصة المفهم. مثال: جلسة 100 ج.م ← المفهم 80 ج.م والمنصة 20 ج.م، والمستفهم دفع 100 ج.م.</p>
          </div>
          <div className="rounded-2xl border-2 p-5 space-y-2">
            <p className="font-black text-lg">الكورس الجاهز</p>
            <p className="text-sm font-bold text-zinc-600">المفهم {cMuf}% · المنصة {cPlat}%</p>
            <p className="text-xs font-bold text-zinc-500">تُخصم من حصة المفهم. مثال: كورس 100 ج.م ← المفهم 85 ج.م والمنصة 15 ج.م، والمستفهم دفع 100 ج.م.</p>
          </div>
        </div>
        <p className="text-[11px] text-zinc-500 font-bold">
          أي تغيير في النسب يتم من الإعدادات القانونية ومحتاج قرار مالك موثّق — مفيش تعديل مباشر من هنا.
        </p>
      </CardContent></Card>
    </div>
  );
}
