"use client";

/**
 * عرض الصحاب — معاينة كود من ناحية الطالب.
 * الدالة: previewCourseGroupCode — بترجّع تفاصيل العرض أو سبب واضح (كود غلط/موقوف/منتهي/استنفد).
 * مفيش زرار شراء أو دفع هنا: الشراء الجماعي لسه مش متفعّل على السيرفر (group_purchase_not_enabled).
 */
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Loader2, Ticket, Users, AlertTriangle, CheckCircle2, Clock } from "lucide-react";
import { callGroupFn, fnErrorMessage } from "@/lib/groups";

const egp = (n: number) => `${(Math.round(Number(n || 0) * 100) / 100).toLocaleString("ar-EG")} ج.م`;
const dateAr = (ms: number) => (ms ? new Date(ms).toLocaleDateString("ar-EG", { dateStyle: "medium", timeZone: "Africa/Cairo" }) : "بدون انتهاء");

type Preview = {
  ok: boolean;
  code: string;
  courseId: string;
  courseTitle: string;
  coursePrice: number;
  courseCoverUrl: string;
  memberCount: number;
  totalPrice: number;
  perMember: number;
  floor: number;
  seatsLeft: number | null;
  usedCount: number;
  maxUses: number;
  expiresAtMs: number;
  note: string;
  reason: string;
};

export default function CourseGroupOfferPage() {
  const params = useParams<{ code: string }>();
  const initial = String(params?.code || "").toUpperCase();
  const [code, setCode] = useState(initial);
  const [data, setData] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");

  const check = useCallback(async (value: string) => {
    const c = String(value || "").trim().toUpperCase();
    if (!c) { setErr("اكتب كود العرض الأول"); return; }
    setLoading(true); setErr(""); setData(null);
    try {
      const r = await callGroupFn<Preview>("previewCourseGroupCode", { code: c });
      setData(r);
      if (!r?.ok) setErr(r?.reason || "العرض مش مفعّل");
    } catch (e: any) {
      setErr(fnErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (initial) void check(initial);
  }, [initial, check]);

  // بعض الأكواد القديمة اتكتبت من غير perMember — بنحسبه من الإجمالي ÷ العدد (نفس معادلة السيرفر)
  const perMember = data ? (Number(data.perMember) > 0 ? Number(data.perMember) : (Number(data.memberCount) > 0 ? Math.round((Number(data.totalPrice) / Number(data.memberCount)) * 100) / 100 : 0)) : 0;
  const saving = data && data.coursePrice > 0 && perMember > 0 ? Math.round((data.coursePrice - perMember) * 100) / 100 : 0;

  return (
    <div className="p-6 md:p-10 max-w-3xl mx-auto space-y-6 mb-20" dir="rtl">
      <div className="border-r-8 border-primary pr-6 space-y-1">
        <h1 className="text-3xl md:text-4xl font-black font-headline flex items-center gap-2"><Ticket size={28} /> عرض الصحاب</h1>
        <p className="font-bold text-muted-foreground">كود عرض الصحاب بيدي مجموعة طلاب سعر خاص على كورس. اكتب الكود وشوف السعر.</p>
      </div>

      <div className="flex gap-3 flex-wrap items-end">
        <div className="flex-1 min-w-[220px] space-y-2">
          <label className="font-black text-sm">كود العرض</label>
          <Input
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="مثال: AB12CD34"
            className="h-12 rounded-xl font-black font-mono tracking-widest text-center"
            maxLength={16}
          />
        </div>
        <Button onClick={() => void check(code)} disabled={loading} className="rounded-2xl font-black px-8 h-12">
          {loading ? <Loader2 className="animate-spin" size={18} /> : "اعرض العرض"}
        </Button>
      </div>

      {err && (
        <p className="rounded-2xl bg-red-50 border-2 border-red-200 p-4 font-black text-red-700 flex items-center gap-2">
          <AlertTriangle size={18} /> {err}
        </p>
      )}

      {data && data.ok && (
        <Card className="rounded-3xl border-2 overflow-hidden">
          {data.courseCoverUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={data.courseCoverUrl} alt={data.courseTitle} className="w-full h-48 object-cover" />
          ) : null}
          <CardContent className="p-5 space-y-4">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <h2 className="text-2xl font-black">{data.courseTitle || "كورس"}</h2>
              <Badge className="bg-emerald-100 text-emerald-700 font-black flex items-center gap-1"><CheckCircle2 size={14} /> عرض شغال</Badge>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-2xl bg-zinc-50 border-2 p-4">
                <p className="text-xs font-black text-zinc-500">سعر الفرد في العرض</p>
                <p className="text-2xl font-black text-primary">{egp(perMember)}</p>
                {saving > 0 && <p className="text-xs font-bold text-emerald-700">توفير {egp(saving)} عن سعر الكورس</p>}
              </div>
              <div className="rounded-2xl bg-zinc-50 border-2 p-4">
                <p className="text-xs font-black text-zinc-500">إجمالي العرض</p>
                <p className="text-2xl font-black">{egp(data.totalPrice)}</p>
                <p className="text-xs font-bold text-zinc-600 flex items-center gap-1"><Users size={13} /> لـ{data.memberCount} طالب</p>
              </div>
            </div>

            <div className="grid gap-2 sm:grid-cols-2 text-sm font-bold text-zinc-700">
              {data.coursePrice > 0 && <p>سعر الكورس الأصلي: {egp(data.coursePrice)}</p>}
              {Number(data.maxUses) > 0 && data.seatsLeft !== null && <p>الأماكن المتبقية: {data.seatsLeft}</p>}
              <p className="flex items-center gap-1"><Clock size={14} /> ينتهي: {dateAr(data.expiresAtMs)}</p>
              {data.note && <p className="sm:col-span-2">ملاحظة المفهم: {data.note}</p>}
            </div>

            <p className="rounded-2xl bg-amber-50 border-2 border-amber-200 p-4 text-sm font-black text-amber-800">
              الشراء الجماعي على الويب لسه مش متفعّل. العرض ده معاينة للسعر والشروط، والدفع هيتفتح لما بوابة الدفع الخاصة بالعرض تتحدد.
            </p>

            <Button asChild variant="outline" className="rounded-2xl font-black"><Link href={`/courses/${data.courseId}`}>صفحة الكورس</Link></Button>
          </CardContent>
        </Card>
      )}

      {data && !data.ok && (
        <Card className="rounded-3xl border-2">
          <CardContent className="p-5 space-y-2">
            <p className="font-black text-lg">العرض مش متاح</p>
            <p className="font-bold text-zinc-600">{data.reason || "الكود مش مفعّل حاليًا"}</p>
            {data.courseTitle && <p className="text-sm font-bold text-zinc-500">الكورس: {data.courseTitle}</p>}
          </CardContent>
        </Card>
      )}

      <p className="text-sm font-bold text-zinc-500">
        عندك كود ومش عارف تستخدمه؟ <Link href="/support" className="text-primary underline">كلّم الدعم الفني</Link>
      </p>
    </div>
  );
}
