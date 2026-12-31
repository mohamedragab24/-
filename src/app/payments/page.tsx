"use client";
/**
 * WEB-01 / SHR-41 / SHR-43 — صفحة «مدفوعاتي» و«مستحقاتي».
 * كل الأرقام من السيرفر (getMyLedgers) — مفيش أي جمع في المتصفح، ومفيش أي ذكر لرصيد أو شحن.
 */
import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Loader2 } from "lucide-react";
import { initializeFirebase } from "@/firebase";
import { getFunctions, httpsCallable } from "@/lib/fn-client";

const egp = (n: number) => `${(Math.round(Number(n || 0) * 100) / 100).toLocaleString("ar-EG")} ج.م`;
const dateAr = (ms: number) => (ms ? new Date(ms).toLocaleDateString("ar-EG", { dateStyle: "medium", timeZone: "Africa/Cairo" }) : "—");

const PAYMENT_STATE: Record<string, { label: string; cls: string }> = {
  paid: { label: "خالصة", cls: "bg-emerald-100 text-emerald-700" },
  pending: { label: "معلقة", cls: "bg-amber-100 text-amber-700" },
  refunded: { label: "مستردة", cls: "bg-zinc-200 text-zinc-700" },
};
const EARNING_STATE: Record<string, { label: string; cls: string }> = {
  available: { label: "متاح", cls: "bg-emerald-100 text-emerald-700" },
  paid_out: { label: "مصروف", cls: "bg-sky-100 text-sky-700" },
  held: { label: "محجوز", cls: "bg-amber-100 text-amber-700" },
  claim: { label: "مطالبة", cls: "bg-red-100 text-red-700" },
};

/** SHR-43 — تقسيم «مستحقاتي»: محجوزة / متاحة / مصروفة / مطالبة (سالبة لو خصم). */
const EARNING_GROUPS: { key: "held" | "available" | "paid_out" | "claim"; title: string }[] = [
  { key: "held", title: "محجوزة" },
  { key: "available", title: "متاحة" },
  { key: "paid_out", title: "مصروفة" },
  { key: "claim", title: "مطالبة" },
];

/**
 * بيرجّع المجموعات الأربعة. لو السيرفر بعت إجماليات لكل حالة (byState) بنستخدمها زي ما هي،
 * وإلا بنفلتر سطور getMyLedgers بالحالة — السطور نفسها جاية من السيرفر، مفيش أي رقم مخزّن.
 */
function buildEarningGroups(earnings: any) {
  const flat: any[] = earnings?.items || [...(earnings?.settled?.items || []), ...(earnings?.pending?.items || [])];
  return EARNING_GROUPS.map((g) => {
    const bucket = earnings?.byState?.[g.key];
    if (bucket) return { ...g, total: Number(bucket.total || 0), items: bucket.items || [] };
    const items = flat.filter((e: any) => {
      const st = String(e.state || "").toLowerCase();
      if (g.key === "claim") return st === "claim" || String(e.kind || "") === "claim";
      return st === g.key;
    });
    return { ...g, total: items.reduce((a: number, e: any) => a + Number(e.amount || 0), 0), items };
  });
}

function Empty({ text }: { text: string }) {
  return <p className="py-10 text-center font-black text-zinc-400">{text}</p>;
}

function Section({ title, total, children }: { title: string; total: number; children: React.ReactNode }) {
  return (
    <Card className="rounded-3xl border-2 overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-5 py-4 bg-zinc-50 border-b-2">
        <span className="font-black text-xl">{egp(total)}</span>
        <h3 className="font-black text-lg">{title}</h3>
      </div>
      {children}
    </Card>
  );
}

function PaymentsTable({ items }: { items: any[] }) {
  if (!items.length) return <Empty text="لا توجد مدفوعات بعد" />;
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader className="bg-muted/30">
          <TableRow>
            <TableHead className="text-right font-black px-4">النوع</TableHead>
            <TableHead className="text-right font-black">المرجع</TableHead>
            <TableHead className="text-right font-black">المبلغ</TableHead>
            <TableHead className="text-right font-black">الحالة</TableHead>
            <TableHead className="text-right font-black">تاريخ الدفع</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((p: any) => {
            const st = PAYMENT_STATE[p.state === "refunded" || p.status === "refunded" ? "refunded" : (p.status === "pending" || p.status === "pending_verification" ? "pending" : "paid")];
            return (
              <TableRow key={p.id}>
                <TableCell className="text-right font-black px-4">{p.kindLabel || p.kind}</TableCell>
                <TableCell className="text-right font-bold text-zinc-600">{p.reference || "—"}</TableCell>
                <TableCell className="text-right font-black">{egp(p.amount)}</TableCell>
                <TableCell className="text-right"><Badge className={`${st?.cls} font-black`}>{st?.label || p.stateLabel}</Badge></TableCell>
                <TableCell className="text-right font-bold text-zinc-600">{dateAr(p.paidAtMs || p.createdAtMs)}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

function EarningsTable({ items }: { items: any[] }) {
  if (!items.length) return <Empty text="لا توجد مستحقات بعد" />;
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader className="bg-muted/30">
          <TableRow>
            <TableHead className="text-right font-black px-4">النوع</TableHead>
            <TableHead className="text-right font-black">المرجع</TableHead>
            <TableHead className="text-right font-black">المبلغ</TableHead>
            <TableHead className="text-right font-black">الحالة</TableHead>
            <TableHead className="text-right font-black">التاريخ</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((e: any) => {
            const st = EARNING_STATE[e.state] || { label: e.stateLabel || "—", cls: "bg-zinc-100" };
            return (
              <TableRow key={e.id}>
                <TableCell className="text-right font-black px-4">{e.kindLabel || e.kind}</TableCell>
                <TableCell className="text-right font-bold text-zinc-600">{e.title || e.refId || "—"}</TableCell>
                <TableCell className="text-right font-black">{egp(e.amount)}</TableCell>
                <TableCell className="text-right"><Badge className={`${st.cls} font-black`}>{st.label}</Badge></TableCell>
                <TableCell className="text-right font-bold text-zinc-600">{dateAr(e.createdAtMs)}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

function PaymentsContent() {
  const [tab, setTab] = useState<"payments" | "earnings">("payments");
  const [data, setData] = useState<any>(null);
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    try {
      const { firebaseApp } = initializeFirebase();
      const res: any = await httpsCallable(getFunctions(firebaseApp, "us-central1"), "getMyLedgers")({});
      setData(res?.data || res);
      setErr("");
    } catch (e: any) {
      setErr(e?.message && e.message !== "internal" ? e.message : "تعذر تحميل الدفتر");
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (!data && !err) return <div className="p-16 text-center font-black flex items-center justify-center gap-2"><Loader2 className="animate-spin" /> جاري التحميل...</div>;
  if (err) return <div className="p-16 text-center font-black text-red-600">{err}</div>;

  const payments = data?.payments || { settled: { items: [], total: 0 }, pending: { items: [], total: 0 }, refunded: { items: [], total: 0 } };
  const earnings = data?.earnings || { settled: { items: [], total: 0 }, pending: { items: [], total: 0 }, items: [] };

  return (
    <div className="p-6 md:p-10 max-w-6xl mx-auto space-y-8 mb-20" dir="rtl">
      <div className="border-r-8 border-primary pr-6 space-y-1">
        <h1 className="text-4xl md:text-5xl font-black font-headline">حسابي المالي</h1>
      </div>

      <div className="flex gap-3 flex-wrap">
        <Button onClick={() => setTab("payments")} variant={tab === "payments" ? "default" : "outline"} className="rounded-2xl font-black text-lg px-8">مدفوعاتي</Button>
        <Button onClick={() => setTab("earnings")} variant={tab === "earnings" ? "default" : "outline"} className="rounded-2xl font-black text-lg px-8">مستحقاتي</Button>
      </div>

      {tab === "payments" ? (
        <div className="space-y-6">
          <Section title="خالصة" total={payments.settled?.total || 0}><PaymentsTable items={payments.settled?.items || []} /></Section>
          <Section title="معلقة" total={payments.pending?.total || 0}><PaymentsTable items={payments.pending?.items || []} /></Section>
          <Section title="مستردة" total={payments.refunded?.total || 0}><PaymentsTable items={payments.refunded?.items || []} /></Section>
          <Button asChild variant="outline" className="rounded-2xl font-black text-lg px-8"><Link href="/account/payments">عمليات الدفع الخاصة بي</Link></Button>
        </div>
      ) : (
        <div className="space-y-6">
          {buildEarningGroups(earnings).map((g) =>
            g.key === "claim" && !g.items.length && !g.total ? null : (
              <Section key={g.key} title={g.title} total={g.total}>
                <EarningsTable items={g.items} />
              </Section>
            )
          )}
          <Button asChild variant="outline" className="rounded-2xl font-black text-lg px-8"><Link href="/account/withdrawals">عمليات السحب الخاصة بي</Link></Button>
        </div>
      )}
    </div>
  );
}

export default function PaymentsPage() {
  return (
    <Suspense fallback={<div className="p-10 text-center font-bold">جاري التحميل...</div>}>
      <PaymentsContent />
    </Suspense>
  );
}
