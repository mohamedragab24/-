"use client";
/** WEB-18 / SHR-20 — «عمليات السحب الخاصة بي»: طلب صرف من المستحقات على الحساب البنكي + كل الطلبات. */
import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Loader2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { initializeFirebase } from "@/firebase";
import { getFunctions, httpsCallable } from "@/lib/fn-client";

const egp = (n: number) => `${(Math.round(Number(n || 0) * 100) / 100).toLocaleString("ar-EG")} ج.م`;
const dateAr = (ms: number) => (ms ? new Date(ms).toLocaleDateString("ar-EG", { dateStyle: "medium", timeZone: "Africa/Cairo" }) : "—");
const STATE: Record<string, { label: string; cls: string }> = {
  pending: { label: "معلقة", cls: "bg-amber-100 text-amber-700" },
  approved: { label: "موافق عليها", cls: "bg-sky-100 text-sky-700" },
  completed: { label: "تم الصرف", cls: "bg-emerald-100 text-emerald-700" },
  rejected: { label: "مرفوضة", cls: "bg-red-100 text-red-700" },
};

function Content() {
  const { toast } = useToast();
  const [rows, setRows] = useState<any[] | null>(null);
  const [available, setAvailable] = useState<number>(0);
  const [err, setErr] = useState("");
  const [amount, setAmount] = useState("");
  const [bankName, setBankName] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const { firebaseApp } = initializeFirebase();
      const fn = httpsCallable(getFunctions(firebaseApp, "us-central1"), "getMyLedgers");
      const res: any = await fn({});
      const d = res?.data || res || {};
      setRows(Array.isArray(d.withdrawals) ? d.withdrawals : []);
      setAvailable(Number(d?.earnings?.settled?.total || 0));
      setErr("");
    } catch (e: any) { setErr(e?.message && e.message !== "internal" ? e.message : "تعذر تحميل طلبات السحب"); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const submit = async () => {
    const value = Number(amount);
    if (!Number.isFinite(value) || value < 50) { toast({ variant: "destructive", title: "أقل مبلغ للسحب 50 جنيه" }); return; }
    if (!bankName.trim()) { toast({ variant: "destructive", title: "اسم البنك مطلوب" }); return; }
    if (accountNumber.replace(/\s/g, "").length < 6) { toast({ variant: "destructive", title: "رقم الحساب أو IBAN غير صحيح" }); return; }
    setBusy(true);
    try {
      const { firebaseApp } = initializeFirebase();
      await httpsCallable(getFunctions(firebaseApp, "us-central1"), "requestPayout")({ amount: value, bankName: bankName.trim(), accountNumber: accountNumber.trim() });
      toast({ title: "تم تقديم طلب السحب", description: "هيظهر هنا بحالة «معلقة» لحد ما يتم الصرف على حسابك البنكي." });
      setAmount(""); setBankName(""); setAccountNumber("");
      await load();
    } catch (e: any) {
      toast({ variant: "destructive", title: "تعذر تقديم الطلب", description: e?.message && e.message !== "internal" ? e.message : "حاول مرة أخرى." });
    } finally { setBusy(false); }
  };

  return (
    <div className="p-6 md:p-10 max-w-6xl mx-auto space-y-8 mb-20" dir="rtl">
      <div className="flex items-center justify-between gap-4 flex-wrap border-r-8 border-primary pr-6">
        <h1 className="text-4xl font-black font-headline">عمليات السحب الخاصة بي</h1>
        <Button asChild variant="outline" className="rounded-2xl font-black"><Link href="/payments">رجوع للدفتر</Link></Button>
      </div>

      <Card className="rounded-3xl border-2">
        <CardContent className="p-6 space-y-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <span className="font-black text-lg">المتاح للسحب: {egp(available)}</span>
            <span className="text-xs font-bold text-zinc-500">الصرف على الحساب البنكي فقط — مفيش صرف على محفظة إلكترونية.</span>
          </div>
          <div className="grid md:grid-cols-3 gap-4">
            <div className="space-y-2"><Label className="font-black">المبلغ (ج.م)</Label><Input type="number" value={amount} onChange={(e) => setAmount(e.target.value)} className="h-12 rounded-xl border-2 font-bold" /></div>
            <div className="space-y-2"><Label className="font-black">اسم البنك</Label><Input value={bankName} onChange={(e) => setBankName(e.target.value)} className="h-12 rounded-xl border-2 font-bold" maxLength={80} /></div>
            <div className="space-y-2"><Label className="font-black">رقم الحساب / IBAN</Label><Input value={accountNumber} onChange={(e) => setAccountNumber(e.target.value)} className="h-12 rounded-xl border-2 font-bold" maxLength={60} /></div>
          </div>
          <Button onClick={submit} disabled={busy} className="rounded-2xl font-black text-lg px-8">{busy ? <Loader2 className="animate-spin" /> : "طلب سحب"}</Button>
        </CardContent>
      </Card>

      {err && <div className="text-center font-black text-red-600">{err}</div>}
      <Card className="rounded-3xl border-2 overflow-hidden">
        {!rows?.length ? <p className="py-12 text-center font-black text-zinc-400">{rows ? "لا توجد طلبات سحب بعد" : "جاري التحميل..."}</p> : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader className="bg-muted/30">
                <TableRow>
                  <TableHead className="text-right font-black px-4">المبلغ</TableHead>
                  <TableHead className="text-right font-black">الحالة</TableHead>
                  <TableHead className="text-right font-black">تاريخ الطلب</TableHead>
                  <TableHead className="text-right font-black">تاريخ الصرف</TableHead>
                  <TableHead className="text-right font-black">الحساب البنكي</TableHead>
                  <TableHead className="text-right font-black px-4">سبب الرفض</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((w: any) => {
                  const st = STATE[w.status] || { label: w.statusLabel || "—", cls: "bg-zinc-100" };
                  return (
                    <TableRow key={w.id}>
                      <TableCell className="text-right font-black px-4">{egp(w.amount)}</TableCell>
                      <TableCell className="text-right"><Badge className={`${st.cls} font-black`}>{st.label}</Badge></TableCell>
                      <TableCell className="text-right font-bold text-zinc-600">{dateAr(w.requestedAtMs)}</TableCell>
                      <TableCell className="text-right font-bold text-zinc-600">{dateAr(w.paidAtMs)}</TableCell>
                      <TableCell className="text-right font-bold text-zinc-600">{w.bankName ? `${w.bankName} · ` : ""}{w.accountMasked || "—"}</TableCell>
                      <TableCell className="text-right font-bold text-red-600 px-4">{w.rejectionReason || "—"}</TableCell>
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

export default function WithdrawalsPage() {
  return <Suspense fallback={<div className="p-10 text-center font-bold">جاري التحميل...</div>}><Content /></Suspense>;
}
