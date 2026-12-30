"use client";
/**
 * المحفظة — رصيد + شحن عبر باي موب + سجل. باي موب هي الوسيلة الوحيدة (مفيش فودافون كاش ولا تحويل يدوي).
 * الأرقام كلها من السيرفر: getMyWallet للرصيد وgetMyLedgers للسجل.
 */
import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Loader2, Wallet as WalletIcon, Plus } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { initializeFirebase } from "@/firebase";
import { getFunctions, httpsCallable } from "@/lib/fn-client";

const egp = (n: number) => `${(Math.round(Number(n || 0) * 100) / 100).toLocaleString("ar-EG")} ج.م`;
const dateAr = (ms: number) => (ms ? new Date(ms).toLocaleDateString("ar-EG", { dateStyle: "medium", timeZone: "Africa/Cairo" }) : "—");

function Content() {
  const { toast } = useToast();
  const [balance, setBalance] = useState<number | null>(null);
  const [rows, setRows] = useState<any[]>([]);
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const call = (name: string, data: any = {}) => {
    const { firebaseApp } = initializeFirebase();
    return httpsCallable(getFunctions(firebaseApp, "us-central1"), name)(data);
  };

  const load = useCallback(async () => {
    try {
      const [w, l]: any = await Promise.all([call("getMyWallet"), call("getMyLedgers")]);
      const wd = w?.data || w || {};
      const ld = l?.data || l || {};
      setBalance(Number(wd.balance || ld?.wallet?.balance || 0));
      setRows([...(ld?.payments?.settled?.items || []), ...(ld?.payments?.pending?.items || [])]);
      setErr("");
    } catch (e: any) { setErr(e?.message && e.message !== "internal" ? e.message : "تعذر تحميل المحفظة"); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const topup = async () => {
    const value = Number(amount);
    if (!Number.isFinite(value) || value < 10) { toast({ variant: "destructive", title: "أقل مبلغ للشحن 10 جنيه" }); return; }
    setBusy(true);
    try {
      const res: any = await call("createWalletTopup", { amount: value, source: "web" });
      const d = res?.data || res || {};
      if (d?.checkoutUrl) { window.location.href = d.checkoutUrl; return; }
      toast({ title: "تم تسجيل طلب الشحن", description: "هيتضاف الرصيد بعد تأكيد الدفع." });
      await load();
    } catch (e: any) {
      toast({ variant: "destructive", title: "تعذر بدء الشحن", description: e?.message && e.message !== "internal" ? e.message : "حاول مرة أخرى." });
    } finally { setBusy(false); }
  };

  if (balance === null && !err) return <div className="p-16 text-center font-black flex items-center justify-center gap-2"><Loader2 className="animate-spin" /> جاري التحميل...</div>;

  return (
    <div className="p-6 md:p-10 max-w-5xl mx-auto space-y-8 mb-20" dir="rtl">
      <div className="border-r-8 border-primary pr-6 space-y-1">
        <h1 className="text-4xl md:text-5xl font-black font-headline">محفظتي</h1>
        <p className="text-muted-foreground font-bold">اشحن رصيدك وادفع منه أي خدمة على فهمت.</p>
      </div>
      {err && <div className="text-center font-black text-red-600">{err}</div>}

      <Card className="rounded-[2.5rem] border-2 bg-zinc-900 text-white">
        <CardContent className="p-8 space-y-6">
          <div className="flex items-center gap-3 text-zinc-300 font-black"><WalletIcon size={20} /> الرصيد المتاح</div>
          <div className="flex items-baseline gap-3"><span className="text-6xl font-black tabular-nums">{egp(balance || 0)}</span></div>
          <div className="flex flex-wrap gap-3 items-end">
            <div className="space-y-2">
              <Label className="font-black text-zinc-300">المبلغ (ج.م)</Label>
              <Input type="number" value={amount} onChange={(e) => setAmount(e.target.value)} className="h-12 w-40 rounded-xl border-2 text-zinc-900 font-black" />
            </div>
            <Button onClick={topup} disabled={busy} className="rounded-2xl font-black text-lg px-8 h-12">
              {busy ? <Loader2 className="animate-spin" /> : <><Plus className="ml-2 h-5 w-5" /> شحن عبر باي موب</>}
            </Button>
            <Button asChild variant="secondary" className="rounded-2xl font-black text-lg px-8 h-12"><Link href="/payments">مدفوعاتي ومستحقاتي</Link></Button>
          </div>
          <p className="text-xs font-bold text-zinc-400">الشحن بيتأكد من بوابة باي موب، والرصيد بيتضاف بعد التأكيد. مفيش فودافون كاش ولا تحويل يدوي.</p>
        </CardContent>
      </Card>

      <Card className="rounded-3xl border-2 overflow-hidden">
        <div className="px-5 py-4 bg-zinc-50 border-b-2 font-black text-lg">سجل العمليات</div>
        {!rows.length ? <p className="py-10 text-center font-black text-zinc-400">لا توجد عمليات بعد</p> : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader className="bg-muted/30"><TableRow>
                <TableHead className="text-right font-black px-4">النوع</TableHead>
                <TableHead className="text-right font-black">المرجع</TableHead>
                <TableHead className="text-right font-black">المبلغ</TableHead>
                <TableHead className="text-right font-black">الحالة</TableHead>
                <TableHead className="text-right font-black">التاريخ</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {rows.map((p: any) => (
                  <TableRow key={p.id}>
                    <TableCell className="text-right font-black px-4">{p.kindLabel || p.kind}</TableCell>
                    <TableCell className="text-right font-bold text-zinc-600">{p.reference || "—"}</TableCell>
                    <TableCell className="text-right font-black">{egp(p.amount)}</TableCell>
                    <TableCell className="text-right"><Badge className="bg-emerald-100 text-emerald-700 font-black">{p.stateLabel || "خالصة"}</Badge></TableCell>
                    <TableCell className="text-right font-bold text-zinc-600">{dateAr(p.paidAtMs || p.createdAtMs)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Card>
    </div>
  );
}

export default function WalletPage() {
  return <Suspense fallback={<div className="p-10 text-center font-bold">جاري التحميل...</div>}><Content /></Suspense>;
}
