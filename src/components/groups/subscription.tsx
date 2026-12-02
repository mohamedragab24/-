"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { Loader2, Wallet } from "lucide-react";
import { callGroupFn, fnErrorMessage } from "@/lib/groups";

export type Tier = { id: string; price: number; students: number; gb: number };
export type PricingInfo = { pricing: { tiers: Tier[]; discounts: { minGroups: number; maxGroups: number; pct: number }[]; trial: { days: number; students: number; gb: number }; graceDays: number; readonlyDays: number; retentionDays: number }; trialUsed: boolean; activeGroups: number; nextGroupDiscountPct: number; currentDiscountPct: number };

export function usePricing(enabled = true) {
  const [data, setData] = useState<PricingInfo | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { setData(await callGroupFn<PricingInfo>("getGroupPricing")); setError(""); } catch (e: any) { setError(fnErrorMessage(e)); }
  }, []);
  useEffect(() => { if (enabled) void load(); }, [enabled, load]);
  return { data, error, reload: load };
}

const egp = (n: number) => `${Math.round(n * 100) / 100} ج.م`;
const after = (price: number, pct: number) => Math.round(price * (1 - pct / 100) * 100) / 100;
const dateAr = (ms: number) => (ms ? new Date(ms).toLocaleDateString("ar-EG", { dateStyle: "medium", timeZone: "Africa/Cairo" }) : "—");

export function PlanPicker({ tiers, value, onChange, pct = 0 }: { tiers: Tier[]; value: string; onChange: (id: string) => void; pct?: number }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {tiers.map((t) => (
        <button key={t.id} type="button" onClick={() => onChange(t.id)} className={`rounded-2xl border-2 p-3 text-right transition-all ${value === t.id ? "border-primary bg-primary/5" : "border-zinc-200 hover:border-primary/40"}`}>
          <p className="font-black text-lg">{pct > 0 ? <><span className="line-through text-zinc-400 text-sm ml-1">{t.price}</span>{after(t.price, pct)}</> : t.price} <span className="text-xs">ج.م / شهر</span></p>
          <p className="text-xs font-bold text-zinc-500">حتى {t.students} طالب · {t.gb} جيجا</p>
        </button>
      ))}
    </div>
  );
}

/** بطاقة معلومات التسعيرة في صفحة المجموعات. */
export function PricingInfoCard() {
  const { data } = usePricing();
  const p = data?.pricing;
  return (
    <Card className="rounded-[2rem] border-2"><CardContent className="p-5 space-y-3 text-right">
      <p className="font-black flex items-center gap-2 justify-end"><Wallet size={18} /> اشتراك المجموعات</p>
      <p className="text-xs text-zinc-500 font-bold">اشتراك شهري يُدفع مقدمًا من رصيد محفظتك، والتجديد يدوي بقرارك (لا يوجد خصم تلقائي). أول مجموعة تنشئها لها أسبوع مجاني{p ? ` (حتى ${p.trial.students} طالب و${p.trial.gb} جيجا)` : ""}.</p>
      {p && (
        <div className="grid sm:grid-cols-2 gap-1 text-sm font-bold text-zinc-700">
          {p.tiers.map((t) => <span key={t.id} className="bg-zinc-50 rounded-xl px-3 py-1">{egp(t.price)} / شهر: حتى {t.students} طالب و{t.gb} جيجا</span>)}
        </div>
      )}
      {p && p.discounts.length > 0 && <p className="text-xs font-black text-emerald-700">خصم تعدد المجموعات: {p.discounts.map((d) => `${d.minGroups === d.maxGroups ? `${d.minGroups} مجموعات` : d.maxGroups >= 9999 ? `أكثر من ${d.minGroups - 1}` : `من ${d.minGroups} إلى ${d.maxGroups}`} = ${d.pct}%`).join(" · ")}</p>}
      {data && data.currentDiscountPct > 0 && <p className="text-xs font-black text-primary">خصمك الحالي على مجموعاتك: {data.currentDiscountPct}%</p>}
      <Link href="/wallet" className="text-primary font-black text-sm underline">فتح محفظتي لشحن الرصيد</Link>
    </CardContent></Card>
  );
}

const STATE: Record<string, { label: string; cls: string }> = {
  trial: { label: "أسبوع تجريبي", cls: "bg-sky-100 text-sky-700" },
  active: { label: "نشط", cls: "bg-emerald-100 text-emerald-700" },
  grace: { label: "فترة سماح", cls: "bg-amber-100 text-amber-700" },
  readonly: { label: "قراءة فقط", cls: "bg-orange-100 text-orange-700" },
  suspended: { label: "موقوف", cls: "bg-red-100 text-red-700" },
  legacy: { label: "مجموعة قديمة (بدون اشتراك)", cls: "bg-zinc-100 text-zinc-700" },
};

/** لوحة اشتراك المجموعة للمالك: الشريحة، الاستخدام، التجديد، الترقية، الإلغاء. */
export function SubscriptionPanel({ groupId }: { groupId: string }) {
  const { toast } = useToast();
  const { data: pr, reload: reloadPricing } = usePricing();
  const [s, setS] = useState<any>(null);
  const [plan, setPlan] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => { try { setS(await callGroupFn("getGroupSubscription", { groupId })); } catch (_) {} }, [groupId]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (!plan && s?.subscription?.planId && s.subscription.planId !== "trial") setPlan(s.subscription.planId); }, [s, plan]);
  if (!s || !pr) return null;
  const sub = s.subscription;
  const state = STATE[s.state] || STATE.active;
  const tiers = pr.pricing.tiers;
  const pct = pr.currentDiscountPct;
  const paid = sub && !sub.trial && s.state === "active";
  const cur = tiers.find((t) => t.id === sub?.planId);
  const chosen = tiers.find((t) => t.id === plan);
  const run = async (k: string, fn: string, data: any, ok: string) => {
    setBusy(k);
    try { await callGroupFn(fn, { groupId, ...data }); toast({ title: ok }); await load(); await reloadPricing(); }
    catch (e: any) { toast({ variant: "destructive", title: "تعذر التنفيذ", description: fnErrorMessage(e) }); }
    finally { setBusy(null); }
  };
  const usagePct = (u: number, l: number) => (l > 0 ? Math.min(100, Math.round((u / l) * 100)) : 0);
  return (
    <Card className="rounded-3xl border-2"><CardContent className="p-5 text-right space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <Badge className={`${state.cls} font-black hover:${state.cls}`}>{state.label}</Badge>
        <p className="font-black">اشتراك المجموعة (يظهر لك وللإدارة فقط)</p>
      </div>
      {sub ? (
        <>
          <p className="text-sm font-bold text-zinc-600">
            {sub.trial ? `الأسبوع المجاني ينتهي ${dateAr(sub.periodEnd)}` : `الشريحة: ${sub.students} طالب / ${sub.gb} جيجا بسعر ${egp(sub.price)} شهريًا${sub.discountPct ? ` (بعد خصم ${sub.discountPct}%)` : ""}. ${s.state === "active" ? "ينتهي" : "انتهى"} ${dateAr(sub.periodEnd)}`}
            {sub.cancelRequested && " · تم إلغاء التجديد، المجموعة تعمل حتى نهاية المدة المدفوعة."}
          </p>
          <label className="flex items-center gap-2 text-sm font-black cursor-pointer">
            <input type="checkbox" className="h-4 w-4" checked={!!sub.autoRenew && !sub.cancelRequested} disabled={busy !== null || (!sub.autoRenew && !(plan || (!sub.trial && sub.planId)))}
              onChange={(e) => run("ar", "setGroupAutoRenew", { autoRenew: e.target.checked, planId: plan || undefined }, e.target.checked ? "تم تفعيل التجديد التلقائي" : "تم إيقاف التجديد التلقائي")} />
            تجديد تلقائي من رصيد المحفظة{sub.autoRenew && !sub.cancelRequested ? ` (الشريحة: ${tiers.find((t) => t.id === (sub.renewPlanId || sub.planId))?.students ?? ""} طالب)` : ""}
          </label>
          {!sub.autoRenew && <p className="text-[11px] text-zinc-500 font-bold">بدون التجديد التلقائي سنرسل لك إشعارًا يوميًا في آخر 3 أيام قبل الإغلاق بالمبلغ المطلوب.</p>}
          <div className="grid sm:grid-cols-2 gap-3 text-xs font-black text-zinc-600">
            <div>الطلاب: {s.usage.students} من {s.limits?.students}<div className="h-2 bg-zinc-100 rounded-full mt-1"><div className="h-2 bg-primary rounded-full" style={{ width: `${usagePct(s.usage.students, s.limits?.students)}%` }} /></div></div>
            <div>المساحة: {(s.usage.storageBytes / 1073741824).toFixed(2)} من {s.limits?.gb} جيجا<div className="h-2 bg-zinc-100 rounded-full mt-1"><div className="h-2 bg-primary rounded-full" style={{ width: `${usagePct(s.usage.storageBytes / 1073741824, s.limits?.gb)}%` }} /></div></div>
          </div>
          {s.state === "grace" && <p className="text-xs font-black text-amber-700">انتهى الاشتراك. عندك {s.graceDays} أيام بوصول كامل ثم {s.readonlyDays} أيام قراءة فقط، ثم الإيقاف. جدّد لتفضل المجموعة شغالة.</p>}
          {s.state === "readonly" && <p className="text-xs font-black text-orange-700">المجموعة بوضع القراءة فقط (لا إضافة طلاب ولا محتوى). جدّد لإعادة التفعيل.</p>}
        </>
      ) : <p className="text-sm font-bold text-zinc-600">هذه مجموعة قديمة بدون اشتراك ولا حدود حاليًا. اختر شريحة للاشتراك.</p>}
      <div className="space-y-2">
        <p className="text-xs font-black text-zinc-500">{paid ? "ترقية الشريحة (تدفع الفرق بنسبة المدة المتبقية)" : "اختر الشريحة للاشتراك أو التجديد"}</p>
        <PlanPicker tiers={tiers} value={plan} onChange={setPlan} pct={pct} />
        <div className="flex gap-2 flex-wrap justify-end">
          {paid && chosen && cur && chosen.price > cur.price ? (
            <Button disabled={busy !== null} onClick={() => run("up", "upgradeGroupPlan", { planId: plan }, "تمت ترقية الشريحة")} className="rounded-xl font-black">{busy === "up" ? <Loader2 className="animate-spin" /> : "ترقية الآن"}</Button>
          ) : (
            <Button disabled={busy !== null || !plan || (paid && plan !== sub?.planId)} onClick={() => run("sub", "subscribeGroup", { planId: plan }, paid ? "تم تجديد الاشتراك" : "تم الاشتراك")} className="rounded-xl font-black">{busy === "sub" ? <Loader2 className="animate-spin" /> : `${paid ? "تجديد شهر" : "اشتراك"}${chosen ? ` (${egp(after(chosen.price, pct))})` : ""}`}</Button>
          )}
          {sub && !sub.trial && (
            <Button variant="outline" disabled={busy !== null} onClick={() => run("cx", "cancelGroupSubscription", { cancel: !sub.cancelRequested }, sub.cancelRequested ? "تم التراجع عن الإلغاء" : "تم إلغاء التجديد")} className="rounded-xl font-black">{sub.cancelRequested ? "تراجع عن الإلغاء" : "إلغاء التجديد"}</Button>
          )}
          <Button asChild variant="ghost" className="rounded-xl font-black"><Link href="/wallet">شحن الرصيد</Link></Button>
        </div>
        <p className="text-[11px] text-zinc-500 font-bold">الاشتراك الشهري يُدفع مقدمًا من رصيدك، ولا يُسترد الشهر المدفوع بعد بدء سريانه، ولا يُخصم شيء تلقائيًا إلا لو فعّلت التجديد التلقائي.</p>
      </div>
    </CardContent></Card>
  );
}
