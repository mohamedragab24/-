"use client";
/** WEB-18 / SHR-14 — قائمة «عمليات الدفع الخاصة بي»: كل عملية بكل تفاصيلها من payments_ledger. */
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
const STATE: Record<string, { label: string; cls: string }> = {
  paid: { label: "خالصة", cls: "bg-emerald-100 text-emerald-700" },
  pending: { label: "معلقة", cls: "bg-amber-100 text-amber-700" },
  refunded: { label: "مستردة", cls: "bg-zinc-200 text-zinc-700" },
};

function Content() {
  const [rows, setRows] = useState<any[] | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(async () => {
    try {
      const { firebaseApp } = initializeFirebase();
      const res: any = await httpsCallable(getFunctions(firebaseApp, "us-central1"), "getMyLedger")({});
      const d = res?.data || res || {};
      setRows(Array.isArray(d.payments) ? d.payments : []);
      setErr("");
    } catch (e: any) { setErr(e?.message && e.message !== "internal" ? e.message : "تعذر تحميل عمليات الدفع"); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (!rows && !err) return <div className="p-16 text-center font-black flex items-center justify-center gap-2"><Loader2 className="animate-spin" /> جاري التحميل...</div>;
  if (err) return <div className="p-16 text-center font-black text-red-600">{err}</div>;

  return (
    <div className="p-6 md:p-10 max-w-6xl mx-auto space-y-8 mb-20" dir="rtl">
      <div className="flex items-center justify-between gap-4 flex-wrap border-r-8 border-primary pr-6">
        <h1 className="text-4xl font-black font-headline">عمليات الدفع الخاصة بي</h1>
        <Button asChild variant="outline" className="rounded-2xl font-black"><Link href="/payments">رجوع للدفتر</Link></Button>
      </div>
      <Card className="rounded-3xl border-2 overflow-hidden">
        {!rows?.length ? <p className="py-12 text-center font-black text-zinc-400">لا توجد مدفوعات بعد</p> : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader className="bg-muted/30">
                <TableRow>
                  <TableHead className="text-right font-black px-4">النوع</TableHead>
                  <TableHead className="text-right font-black">المرجع</TableHead>
                  <TableHead className="text-right font-black">المبلغ</TableHead>
                  <TableHead className="text-right font-black">الحالة</TableHead>
                  <TableHead className="text-right font-black">رقم عملية المزوّد</TableHead>
                  <TableHead className="text-right font-black">وسيلة الدفع</TableHead>
                  <TableHead className="text-right font-black px-4">التاريخ</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((p: any) => {
                  const key = p.status === "refunded" || p.kind === "refund" ? "refunded" : (p.status === "pending" || p.status === "pending_verification" ? "pending" : "paid");
                  const st = STATE[key];
                  return (
                    <TableRow key={p.id}>
                      <TableCell className="text-right font-black px-4">{p.kindLabel || p.kind}</TableCell>
                      <TableCell className="text-right font-bold text-zinc-600">{p.reference || "—"}</TableCell>
                      <TableCell className="text-right font-black">{egp(p.amount)}</TableCell>
                      <TableCell className="text-right"><Badge className={`${st.cls} font-black`}>{st.label}</Badge></TableCell>
                      <TableCell className="text-right font-mono text-xs font-bold text-zinc-600">{p.providerTxId || "—"}</TableCell>
                      <TableCell className="text-right font-bold text-zinc-600">{p.methodLabel || p.method || "—"}</TableCell>
                      <TableCell className="text-right font-bold text-zinc-600 px-4">{dateAr(p.paidAtMs || p.createdAtMs)}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </Card>
    </div>
  );
}

export default function AccountPaymentsPage() {
  return <Suspense fallback={<div className="p-10 text-center font-bold">جاري التحميل...</div>}><Content /></Suspense>;
}
