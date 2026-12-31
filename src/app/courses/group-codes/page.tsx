"use client";

/**
 * عرض الصحاب — أكواد المفهم لكورساته.
 * الدوال: createCourseGroupCode · listCourseGroupCodes · setCourseGroupCodeActive
 * القاعدة: سعر الفرد = إجمالي العرض ÷ عدد الطلاب، ولازم يكون >= أرضية شريحة سعة الكورس (السيرفر بيرفض غير كده).
 * مفيش أي جزء دفع هنا — الشراء الجماعي بيتفتح لما بوابة الدفع تتحدد.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Loader2, Copy, CheckCircle2, XCircle, Users, Ticket } from "lucide-react";
import { useUser } from "@/firebase";
import { listInstructorCourses } from "@/lib/course-service";
import { callGroupFn, fnErrorMessage } from "@/lib/groups";

const egp = (n: number) => `${(Math.round(Number(n || 0) * 100) / 100).toLocaleString("ar-EG")} ج.م`;
const dateAr = (ms: number) => (ms ? new Date(ms).toLocaleDateString("ar-EG", { dateStyle: "medium", timeZone: "Africa/Cairo" }) : "بدون انتهاء");

type CodeRow = {
  code: string;
  courseId: string;
  courseTitle: string;
  memberCount: number;
  totalPrice: number;
  perMember: number;
  floor: number;
  active: boolean;
  expired: boolean;
  exhausted: boolean;
  seatsLeft: number | null;
  maxUses: number;
  usedCount: number;
  expiresAtMs: number;
  note: string;
};

function stateOf(r: CodeRow) {
  if (r.expired) return { label: "منتهي", cls: "bg-zinc-200 text-zinc-700" };
  if (r.exhausted) return { label: "استنفد عدده", cls: "bg-amber-100 text-amber-800" };
  if (r.active) return { label: "نشط", cls: "bg-emerald-100 text-emerald-700" };
  return { label: "موقوف", cls: "bg-red-100 text-red-700" };
}

export default function CourseGroupCodesPage() {
  const { user, isUserLoading } = useUser();
  const [courses, setCourses] = useState<any[]>([]);
  const [rows, setRows] = useState<CodeRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState("");

  const [courseId, setCourseId] = useState("");
  const [memberCount, setMemberCount] = useState(2);
  const [totalPrice, setTotalPrice] = useState(0);
  const [expiresInDays, setExpiresInDays] = useState(30);
  const [maxUses, setMaxUses] = useState(0);
  const [note, setNote] = useState("");

  const perMember = useMemo(() => (memberCount > 0 ? Math.round((totalPrice / memberCount) * 100) / 100 : 0), [totalPrice, memberCount]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [mine, list] = await Promise.all([
        listInstructorCourses().catch(() => []),
        callGroupFn<{ rows: CodeRow[] }>("listCourseGroupCodes", { includeInactive: true }),
      ]);
      setCourses(Array.isArray(mine) ? mine : []);
      setRows(Array.isArray(list?.rows) ? list.rows : []);
      setErr("");
    } catch (e: any) {
      setErr(fnErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isUserLoading) return;
    if (!user) { setLoading(false); return; }
    void load();
  }, [isUserLoading, user, load]);

  const create = async () => {
    if (!courseId) { setErr("اختار الكورس الأول"); return; }
    if (!(memberCount >= 1)) { setErr("عدد الطلاب لازم يكون ١ على الأقل"); return; }
    if (!(totalPrice > 0)) { setErr("اكتب إجمالي سعر العرض"); return; }
    setBusy("create"); setErr(""); setNotice("");
    try {
      const r = await callGroupFn<{ code: string }>("createCourseGroupCode", {
        courseId, memberCount, totalPrice, expiresInDays, maxUses, note,
      });
      setNotice(`تم إنشاء الكود ${r?.code || ""} — سعر الفرد ${egp(perMember)}.`);
      setNote("");
      await load();
    } catch (e: any) {
      setErr(fnErrorMessage(e));
    } finally {
      setBusy("");
    }
  };

  const toggle = async (r: CodeRow) => {
    setBusy(r.code); setErr(""); setNotice("");
    try {
      await callGroupFn("setCourseGroupCodeActive", { code: r.code, active: !r.active });
      await load();
    } catch (e: any) {
      setErr(fnErrorMessage(e));
    } finally {
      setBusy("");
    }
  };

  const copy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied(""), 2000);
    } catch {
      setErr("المتصفح منع النسخ — انسخ الكود يدويًا");
    }
  };

  if (isUserLoading) {
    return <div className="p-16 flex items-center justify-center gap-2 font-black"><Loader2 className="animate-spin" /> جاري التحميل...</div>;
  }
  if (!user) {
    return (
      <div className="p-10 max-w-xl mx-auto text-center space-y-4" dir="rtl">
        <h1 className="text-2xl font-black">عرض الصحاب</h1>
        <p className="font-bold text-muted-foreground">لازم تسجل الدخول عشان تدير أكواد عروض الصحاب لكورساتك.</p>
        <Button asChild className="rounded-2xl font-black"><Link href="/login?redirect=/courses/group-codes">تسجيل الدخول</Link></Button>
      </div>
    );
  }

  return (
    <div className="p-6 md:p-10 max-w-6xl mx-auto space-y-8 mb-20" dir="rtl">
      <div className="border-r-8 border-primary pr-6 space-y-1">
        <h1 className="text-3xl md:text-4xl font-black font-headline flex items-center gap-2"><Ticket size={28} /> أكواد عرض الصحاب</h1>
        <p className="font-bold text-muted-foreground">كود واحد بيجمع عدد طلاب على كورس بسعر إجمالي، وسعر الفرد = الإجمالي ÷ العدد، ولازم يكون فوق أرضية شريحة سعة الكورس.</p>
      </div>

      {err && <p className="rounded-2xl bg-red-50 border-2 border-red-200 p-4 font-black text-red-700">{err}</p>}
      {notice && <p className="rounded-2xl bg-emerald-50 border-2 border-emerald-200 p-4 font-black text-emerald-700 flex items-center gap-2"><CheckCircle2 size={18} /> {notice}</p>}

      <Card className="rounded-3xl border-2">
        <CardContent className="p-5 space-y-4">
          <h2 className="text-xl font-black">إنشاء كود جديد</h2>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label className="font-black">الكورس</Label>
              <select
                value={courseId}
                onChange={(e) => setCourseId(e.target.value)}
                className="h-12 w-full rounded-xl border-2 px-3 font-bold bg-white"
              >
                <option value="">اختار كورس من كورساتك</option>
                {courses.map((c: any) => (
                  <option key={c.id} value={c.id}>{c.title || c.name || c.id}</option>
                ))}
              </select>
              {!courses.length && <p className="text-xs font-bold text-zinc-500">مفيش كورسات ليك لسه — أنشئ كورس الأول من صفحة الكورسات.</p>}
            </div>
            <div className="space-y-2">
              <Label className="font-black">عدد الطلاب في العرض</Label>
              <Input type="number" min={1} value={memberCount} onChange={(e) => setMemberCount(Math.max(1, Number(e.target.value) || 1))} className="h-12 rounded-xl font-bold font-mono" />
            </div>
            <div className="space-y-2">
              <Label className="font-black">إجمالي سعر العرض (ج.م)</Label>
              <Input type="number" min={0} value={totalPrice} onChange={(e) => setTotalPrice(Number(e.target.value) || 0)} className="h-12 rounded-xl font-bold font-mono" />
              <p className="text-xs font-bold text-zinc-600">سعر الفرد: {egp(perMember)}</p>
            </div>
            <div className="space-y-2">
              <Label className="font-black">صلاحية الكود (أيام)</Label>
              <Input type="number" min={1} value={expiresInDays} onChange={(e) => setExpiresInDays(Math.max(1, Number(e.target.value) || 1))} className="h-12 rounded-xl font-bold font-mono" />
            </div>
            <div className="space-y-2">
              <Label className="font-black">أقصى عدد مرات استخدام (٠ = بدون حد)</Label>
              <Input type="number" min={0} value={maxUses} onChange={(e) => setMaxUses(Math.max(0, Number(e.target.value) || 0))} className="h-12 rounded-xl font-bold font-mono" />
            </div>
            <div className="space-y-2">
              <Label className="font-black">ملاحظة للطلاب (اختياري)</Label>
              <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="مثال: عرض لطلاب الدفعة الأولى" className="h-12 rounded-xl font-bold" />
            </div>
          </div>
          <Button onClick={() => void create()} disabled={busy === "create"} className="rounded-2xl font-black px-8">
            {busy === "create" ? <Loader2 className="animate-spin" size={18} /> : "إنشاء الكود"}
          </Button>
        </CardContent>
      </Card>

      <div className="space-y-4">
        <h2 className="text-xl font-black">أكوادي ({rows.length})</h2>
        {loading ? (
          <p className="p-10 text-center font-black flex items-center justify-center gap-2"><Loader2 className="animate-spin" /> جاري التحميل...</p>
        ) : !rows.length ? (
          <p className="p-10 text-center font-black text-zinc-400">مفيش أكواد لسه — أنشئ أول كود من فوق.</p>
        ) : (
          <div className="space-y-3">
            {rows.map((r) => {
              const st = stateOf(r);
              const link = typeof window !== "undefined" ? `${window.location.origin}/course-group/${r.code}` : `/course-group/${r.code}`;
              return (
                <Card key={r.code} className="rounded-3xl border-2">
                  <CardContent className="p-5 space-y-3">
                    <div className="flex items-start justify-between gap-3 flex-wrap">
                      <div className="space-y-1">
                        <p className="font-black text-lg flex items-center gap-2">
                          <span className="font-mono tracking-widest">{r.code}</span>
                          <Badge className={`${st.cls} font-black`}>{st.label}</Badge>
                        </p>
                        <p className="text-sm font-bold text-zinc-600">{r.courseTitle || r.courseId}</p>
                      </div>
                      <div className="flex gap-2 flex-wrap">
                        <Button variant="outline" className="rounded-xl font-black" onClick={() => void copy(r.code, r.code)}>
                          <Copy size={16} className="ml-1" /> {copied === r.code ? "اتنسخ" : "نسخ الكود"}
                        </Button>
                        <Button variant="outline" className="rounded-xl font-black" onClick={() => void copy(link, `l-${r.code}`)}>
                          <Copy size={16} className="ml-1" /> {copied === `l-${r.code}` ? "اتنسخ" : "نسخ الرابط"}
                        </Button>
                        <Button
                          variant={r.active ? "outline" : "default"}
                          className="rounded-xl font-black"
                          disabled={busy === r.code || r.expired}
                          onClick={() => void toggle(r)}
                        >
                          {busy === r.code ? <Loader2 className="animate-spin" size={16} /> : r.active ? <><XCircle size={16} className="ml-1" /> إيقاف</> : <><CheckCircle2 size={16} className="ml-1" /> تفعيل</>}
                        </Button>
                      </div>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 text-sm font-bold text-zinc-700">
                      <p className="flex items-center gap-1"><Users size={15} /> الطلاب: {r.memberCount}</p>
                      <p>الإجمالي: {egp(r.totalPrice)}</p>
                      <p>سعر الفرد: {egp(Number(r.perMember) > 0 ? r.perMember : (Number(r.memberCount) > 0 ? Number(r.totalPrice) / Number(r.memberCount) : 0))}</p>
                      <p>أرضية الشريحة: {egp(r.floor)}</p>
                      <p>ينتهي: {dateAr(r.expiresAtMs)}</p>
                      <p>الاستخدام: {r.usedCount}{r.maxUses ? ` من ${r.maxUses}` : " (بدون حد)"}</p>
                      {Number(r.maxUses) > 0 && r.seatsLeft !== null && <p>المتبقي: {r.seatsLeft}</p>}
                      {r.note && <p className="sm:col-span-2">ملاحظة: {r.note}</p>}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      <p className="text-sm font-bold text-zinc-500">
        الشراء الجماعي على الويب لسه مش متفعّل — الصفحة دي لإنشاء الأكواد وإدارتها بس. <Link href="/courses" className="text-primary underline">رجوع للكورسات</Link>
      </p>
    </div>
  );
}
