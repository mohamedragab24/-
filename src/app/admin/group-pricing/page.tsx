"use client";
import { useCallback, useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { initializeFirebase } from "@/firebase";
import { useToast } from "@/hooks/use-toast";
import { Loader2, Search, Users2 } from "lucide-react";

const STATE: Record<string, string> = { trial: "أسبوع تجريبي", active: "نشط", grace: "فترة سماح", readonly: "قراءة فقط", suspended: "موقوف", legacy: "قديمة بدون اشتراك" };
const EV: Record<string, string> = {
  trial_start: "بدء أسبوع مجاني", create_paid: "إنشاء مجموعة مدفوعة", subscribe: "اشتراك", renew: "تجديد", upgrade: "ترقية", cancel: "إلغاء التجديد", cancel_undo: "تراجع عن الإلغاء",
  expired: "انتهاء الاشتراك", readonly: "تحول للقراءة فقط", suspend: "إيقاف", resume: "إعادة تفعيل", delete: "حذف (المالك)", purge: "حذف نهائي (تلقائي)",
  admin_extend: "تمديد (أدمن)", admin_set_plan: "تغيير شريحة (أدمن)", pricing_update: "تعديل التسعيرة",
};
const fmt = (ms: number) => (ms ? new Date(ms).toLocaleString("ar-EG", { dateStyle: "short", timeStyle: "short", hour12: false, timeZone: "Africa/Cairo" }) : "—");
const fd = (ms: number) => (ms ? new Date(ms).toLocaleDateString("ar-EG", { dateStyle: "medium", timeZone: "Africa/Cairo" }) : "—");

async function call(name: string, data: any = {}): Promise<any> {
  const { firebaseApp } = initializeFirebase();
  return (await httpsCallable(getFunctions(firebaseApp, "us-central1"), name)(data)).data;
}

/** لوحة أدمن تسعيرة المجموعات: التسعيرة، الاشتراكات، وسجل كل الأحداث. */
export default function AdminGroupPricingPage() {
  const { toast } = useToast();
  const err = (e: any) => toast({ variant: "destructive", title: "تعذر التنفيذ", description: e?.message });

  // ----- التسعيرة
  const [tiers, setTiers] = useState<any[]>([]);
  const [discounts, setDiscounts] = useState<any[]>([]);
  const [trial, setTrial] = useState<any>({ days: 7, students: 50, gb: 25 });
  const [pbusy, setPbusy] = useState(false);
  const loadPricing = useCallback(async () => {
    try { const r = await call("adminGetGroupPricing"); setTiers(r.pricing.tiers); setDiscounts(r.pricing.discounts); setTrial(r.pricing.trial); } catch (e) { err(e); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const savePricing = async () => {
    setPbusy(true);
    try { await call("adminSetGroupPricing", { tiers, discounts, trial }); toast({ title: "تم حفظ التسعيرة", description: "تسري على الاشتراكات الجديدة والتجديدات القادمة فقط." }); await loadPricing(); } catch (e) { err(e); }
    finally { setPbusy(false); }
  };
  const num = (v: string) => (v === "" ? "" : Number(v));

  // ----- الاشتراكات
  const [items, setItems] = useState<any[]>([]);
  const [summary, setSummary] = useState<any>(null);
  const [q, setQ] = useState("");
  const [state, setState] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const loadSubs = useCallback(async () => {
    setLoading(true);
    try { const r = await call("adminListGroupSubscriptions", { q: q.trim(), state }); setItems(r.items || []); setSummary(r.summary); } catch (e) { err(e); }
    finally { setLoading(false); }
  }, [q, state]); // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (g: any, action: string, extra: any = {}) => {
    setBusy(g.id + action);
    try { await call("adminGroupAction", { groupId: g.id, action, ...extra }); toast({ title: "تم" }); await loadSubs(); await loadEvents(); } catch (e) { err(e); }
    finally { setBusy(null); }
  };

  // ----- السجل
  const [events, setEvents] = useState<any[]>([]);
  const [evType, setEvType] = useState("");
  const [evGroup, setEvGroup] = useState("");
  const loadEvents = useCallback(async () => {
    try { const r = await call("adminListGroupEvents", { type: evType, groupId: evGroup.trim() }); setEvents(r.items || []); } catch (e) { err(e); }
  }, [evType, evGroup]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { void loadPricing(); }, [loadPricing]);
  useEffect(() => { void loadSubs(); }, [state]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void loadEvents(); }, [evType]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-6" dir="rtl">
      <div className="flex items-center gap-3 border-r-8 border-primary pr-4"><Users2 className="text-primary" /><div><h1 className="text-3xl font-black">تسعيرة واشتراكات المجموعات</h1><p className="text-sm text-zinc-500 font-bold">اشتراك شهري مقدم بشرائح، خصم تعدد المجموعات، وأسبوع مجاني لأول مجموعة. المحاسبة تتم من رصيد المحفظة بدون خصم تلقائي.</p></div></div>
      <Tabs defaultValue="subs">
        <TabsList className="rounded-2xl h-auto flex-wrap">
          <TabsTrigger value="subs" className="font-black">الاشتراكات</TabsTrigger>
          <TabsTrigger value="pricing" className="font-black">التسعيرة</TabsTrigger>
          <TabsTrigger value="events" className="font-black">سجل الأحداث</TabsTrigger>
        </TabsList>

        <TabsContent value="subs" className="space-y-4 mt-4">
          <div className="flex flex-wrap gap-2 items-center">
            {[["", "الكل"], ["trial", "تجريبي"], ["active", "نشط"], ["grace", "سماح"], ["readonly", "قراءة فقط"], ["suspended", "موقوف"], ["legacy", "قديمة"]].map(([k, l]) => (
              <Button key={k} size="sm" variant={state === k ? "default" : "outline"} className="rounded-xl font-black" onClick={() => setState(k)}>{l}{summary?.byState?.[k] ? ` (${summary.byState[k]})` : ""}</Button>
            ))}
            <div className="relative flex-1 min-w-[220px]"><Search className="absolute right-3 top-3 h-4 w-4 text-zinc-400" /><Input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void loadSubs()} placeholder="بحث: اسم المجموعة، المالك، المعرّف…" className="pr-9 h-10 rounded-xl" /></div>
            <Button size="sm" className="rounded-xl font-black" onClick={() => void loadSubs()}>بحث</Button>
          </div>
          {loading ? <Loader2 className="animate-spin" /> : items.length === 0 ? <p className="text-zinc-500 font-bold">لا توجد مجموعات.</p> : items.map((g) => (
            <Card key={g.id} className="rounded-2xl"><CardContent className="p-4 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <Badge className="font-black">{STATE[g.state] || g.state}{g.cancelRequested ? " · ألغى التجديد" : ""}</Badge>
                <span className="font-black">{g.name}</span>
              </div>
              <dl className="grid grid-cols-2 md:grid-cols-4 gap-x-4 gap-y-2 text-sm">
                {([["المالك", g.ownerName || g.ownerUid], ["الشريحة", g.planId ? `${g.planId} (${g.studentsLimit} طالب / ${g.gbLimit} جيجا)` : "—"], ["السعر الشهري", g.price ? `${g.price} ج.م${g.discountPct ? ` (خصم ${g.discountPct}%)` : ""}` : "—"], ["ينتهي", fd(g.periodEnd)], ["الطلاب", `${g.students}${g.studentsLimit ? ` / ${g.studentsLimit}` : ""}`], ["المساحة", `${g.storageGB} جيجا${g.gbLimit ? ` / ${g.gbLimit}` : ""}`], ["التجديدات", g.renewals], ["أُنشئت", fd(g.createdAtMs)]] as [string, any][]).map(([k, v]) => (
                  <div key={k}><dt className="text-[11px] text-zinc-500 font-bold">{k}</dt><dd className="font-black break-all" dir="auto">{String(v)}</dd></div>
                ))}
              </dl>
              <div className="flex gap-2 flex-wrap">
                <Button size="sm" variant="outline" className="rounded-xl font-black" disabled={busy !== null} onClick={() => act(g, "extend", { days: 30 })}>{busy === g.id + "extend" ? <Loader2 className="animate-spin" size={14} /> : "تمديد 30 يوم"}</Button>
                {g.state === "suspended" || g.status === "frozen"
                  ? <Button size="sm" variant="outline" className="rounded-xl font-black" disabled={busy !== null} onClick={() => act(g, "resume")}>إعادة تفعيل</Button>
                  : <Button size="sm" variant="outline" className="rounded-xl font-black text-red-600" disabled={busy !== null} onClick={() => { if (confirm(`إيقاف مجموعة «${g.name}»؟`)) void act(g, "suspend"); }}>إيقاف</Button>}
                <select className="h-9 rounded-xl border px-2 text-sm font-bold bg-white" defaultValue="" onChange={(e) => { if (e.target.value) { void act(g, "setPlan", { planId: e.target.value }); e.target.value = ""; } }}>
                  <option value="">تغيير الشريحة…</option>{tiers.map((t) => <option key={t.id} value={t.id}>{t.price} ج.م · {t.students} طالب · {t.gb} جيجا</option>)}
                </select>
              </div>
            </CardContent></Card>
          ))}
        </TabsContent>

        <TabsContent value="pricing" className="space-y-6 mt-4">
          <Card className="rounded-2xl"><CardContent className="p-4 space-y-3">
            <p className="font-black">الشرائح الشهرية</p>
            {tiers.map((t, i) => (
              <div key={i} className="grid grid-cols-3 sm:grid-cols-4 gap-2 items-end">
                <div><p className="text-[11px] font-bold text-zinc-500">السعر (ج.م)</p><Input type="number" value={t.price} onChange={(e) => setTiers(tiers.map((x, j) => j === i ? { ...x, price: num(e.target.value) } : x))} className="h-10 rounded-xl" /></div>
                <div><p className="text-[11px] font-bold text-zinc-500">الطلاب</p><Input type="number" value={t.students} onChange={(e) => setTiers(tiers.map((x, j) => j === i ? { ...x, students: num(e.target.value) } : x))} className="h-10 rounded-xl" /></div>
                <div><p className="text-[11px] font-bold text-zinc-500">جيجا</p><Input type="number" value={t.gb} onChange={(e) => setTiers(tiers.map((x, j) => j === i ? { ...x, gb: num(e.target.value) } : x))} className="h-10 rounded-xl" /></div>
                <Button size="sm" variant="ghost" className="text-red-600 font-black" onClick={() => setTiers(tiers.filter((_, j) => j !== i))}>حذف</Button>
              </div>
            ))}
            <Button size="sm" variant="outline" className="rounded-xl font-black" onClick={() => setTiers([...tiers, { id: `t${Date.now() % 100000}`, price: 0, students: 0, gb: 0 }])}>إضافة شريحة</Button>
          </CardContent></Card>
          <Card className="rounded-2xl"><CardContent className="p-4 space-y-3">
            <p className="font-black">خصومات تعدد المجموعات</p>
            {discounts.map((d, i) => (
              <div key={i} className="grid grid-cols-3 sm:grid-cols-4 gap-2 items-end">
                <div><p className="text-[11px] font-bold text-zinc-500">من عدد مجموعات</p><Input type="number" value={d.minGroups} onChange={(e) => setDiscounts(discounts.map((x, j) => j === i ? { ...x, minGroups: num(e.target.value) } : x))} className="h-10 rounded-xl" /></div>
                <div><p className="text-[11px] font-bold text-zinc-500">إلى</p><Input type="number" value={d.maxGroups} onChange={(e) => setDiscounts(discounts.map((x, j) => j === i ? { ...x, maxGroups: num(e.target.value) } : x))} className="h-10 rounded-xl" /></div>
                <div><p className="text-[11px] font-bold text-zinc-500">الخصم %</p><Input type="number" value={d.pct} onChange={(e) => setDiscounts(discounts.map((x, j) => j === i ? { ...x, pct: num(e.target.value) } : x))} className="h-10 rounded-xl" /></div>
                <Button size="sm" variant="ghost" className="text-red-600 font-black" onClick={() => setDiscounts(discounts.filter((_, j) => j !== i))}>حذف</Button>
              </div>
            ))}
            <Button size="sm" variant="outline" className="rounded-xl font-black" onClick={() => setDiscounts([...discounts, { minGroups: 2, maxGroups: 2, pct: 0 }])}>إضافة خصم</Button>
          </CardContent></Card>
          <Card className="rounded-2xl"><CardContent className="p-4 space-y-3">
            <p className="font-black">الأسبوع المجاني (أول مجموعة لكل مستخدم)</p>
            <div className="grid grid-cols-3 gap-2">
              <div><p className="text-[11px] font-bold text-zinc-500">الأيام</p><Input type="number" value={trial.days} onChange={(e) => setTrial({ ...trial, days: num(e.target.value) })} className="h-10 rounded-xl" /></div>
              <div><p className="text-[11px] font-bold text-zinc-500">أقصى طلاب</p><Input type="number" value={trial.students} onChange={(e) => setTrial({ ...trial, students: num(e.target.value) })} className="h-10 rounded-xl" /></div>
              <div><p className="text-[11px] font-bold text-zinc-500">أقصى جيجا</p><Input type="number" value={trial.gb} onChange={(e) => setTrial({ ...trial, gb: num(e.target.value) })} className="h-10 rounded-xl" /></div>
            </div>
          </CardContent></Card>
          <Button onClick={savePricing} disabled={pbusy} className="rounded-xl font-black">{pbusy ? <Loader2 className="animate-spin" /> : "حفظ التسعيرة"}</Button>
          <p className="text-xs text-zinc-500 font-bold">التعديل يسري على الاشتراكات الجديدة والتجديدات القادمة فقط؛ الاشتراك الجاري يحتفظ بحدوده وسعره حتى تجديده.</p>
        </TabsContent>

        <TabsContent value="events" className="space-y-4 mt-4">
          <div className="flex flex-wrap gap-2 items-center">
            <select value={evType} onChange={(e) => setEvType(e.target.value)} className="h-10 rounded-xl border px-3 bg-white text-sm font-bold"><option value="">كل الأحداث</option>{Object.entries(EV).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            <Input value={evGroup} onChange={(e) => setEvGroup(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void loadEvents()} placeholder="معرّف المجموعة (اختياري)" className="h-10 rounded-xl max-w-xs" dir="ltr" />
            <Button size="sm" className="rounded-xl font-black" onClick={() => void loadEvents()}>تحديث</Button>
          </div>
          {events.length === 0 ? <p className="text-zinc-500 font-bold">لا توجد أحداث.</p> : (
            <div className="overflow-x-auto rounded-2xl border bg-white"><table className="w-full text-sm text-right">
              <thead className="bg-zinc-50 text-xs text-zinc-500"><tr>{["الوقت", "الحدث", "المجموعة", "المالك", "الشريحة", "المبلغ", "تفاصيل"].map((h) => <th key={h} className="p-3 font-black">{h}</th>)}</tr></thead>
              <tbody>{events.map((e) => (
                <tr key={e.id} className="border-t"><td className="p-3 whitespace-nowrap">{fmt(e.atMs)}</td><td className="p-3 font-black">{EV[e.type] || e.type}</td><td className="p-3">{e.groupName || "—"}</td><td className="p-3">{e.ownerName || e.ownerUid || "—"}</td><td className="p-3">{e.planId || "—"}</td><td className="p-3">{e.amount ? `${e.amount} ج.م` : "—"}</td><td className="p-3 text-xs">{e.details}</td></tr>
              ))}</tbody>
            </table></div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
