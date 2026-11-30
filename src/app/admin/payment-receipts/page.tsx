"use client";
import { useCallback, useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { initializeFirebase } from "@/firebase";
import { useToast } from "@/hooks/use-toast";
import { Eye, Loader2, Receipt, Search } from "lucide-react";

const ST: Record<string, string> = { completed: "مكتمل", pending_verification: "بانتظار التأكيد", rejected: "مرفوض", expired: "منتهي" };
const fmt = (ms: number) => ms ? new Date(ms).toLocaleString("ar-EG", { dateStyle: "short", timeStyle: "short", hour12: false, timeZone: "Africa/Cairo" }) : "—";

/** إيصالات الدفع اللي رفعها المستخدمون (شراء كورسات وشحن المحفظة) للمراجعة. */
export default function AdminPaymentReceiptsPage() {
  const { toast } = useToast();
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const call = async (name: string, data: any): Promise<any> => {
    const { firebaseApp } = initializeFirebase();
    return (await httpsCallable(getFunctions(firebaseApp, "us-central1"), name)(data)).data;
  };
  const load = useCallback(async () => {
    setLoading(true);
    try { setItems((await call("adminListPaymentReceipts", { q: q.trim(), status })).items || []); }
    catch (e: any) { toast({ variant: "destructive", title: "تعذر تحميل الإيصالات", description: e?.message }); }
    finally { setLoading(false); }
  }, [q, status, toast]);
  useEffect(() => { void load(); }, [status]); // eslint-disable-line react-hooks/exhaustive-deps

  const open = async (id: string, index: number) => {
    setBusy(id + index);
    try { const r = await call("getPaymentReceiptUrl", { paymentId: id, index }); window.open(r.url, "_blank", "noopener"); }
    catch (e: any) { toast({ variant: "destructive", title: "تعذر فتح الإيصال", description: e?.message }); }
    finally { setBusy(null); }
  };

  return (
    <div className="space-y-6" dir="rtl">
      <div className="flex items-center gap-3 border-r-8 border-primary pr-4"><Receipt className="text-primary" /><div><h1 className="text-3xl font-black">إيصالات الدفع</h1><p className="text-sm text-zinc-500 font-bold">الإيصالات اللي رفعها المستخدمون على طلبات الشراء والشحن. الإيصال معلومة مساندة والتأكيد بيتم بمطابقة رسالة بوابة الدفع.</p></div></div>
      <div className="flex flex-wrap gap-2 items-center">
        {[["", "الكل"], ["pending_verification", "بانتظار التأكيد"], ["completed", "مكتمل"], ["rejected", "مرفوض"]].map(([k, l]) => (
          <Button key={k} size="sm" variant={status === k ? "default" : "outline"} className="rounded-xl font-black" onClick={() => setStatus(k)}>{l}</Button>
        ))}
        <div className="relative flex-1 min-w-[220px]"><Search className="absolute right-3 top-3 h-4 w-4 text-zinc-400" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void load()} placeholder="بحث: رقم الطلب، الاسم، الإيميل، الرقم التعريفي، رقم العملية…" className="pr-9 h-10 rounded-xl" /></div>
        <Button size="sm" className="rounded-xl font-black" onClick={() => void load()}>بحث</Button>
      </div>
      {loading ? <Loader2 className="animate-spin" /> : items.length === 0 ? <p className="text-zinc-500 font-bold">لا توجد إيصالات.</p> : items.map((p) => (
        <Card key={p.id} className="rounded-2xl"><CardContent className="p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <Badge className="font-black">{ST[p.status] || p.status || "—"}</Badge>
            <span className="text-xs text-zinc-500 font-bold">آخر إيصال: {fmt(p.lastReceiptAtMs)}</span>
          </div>
          <dl className="grid grid-cols-2 md:grid-cols-4 gap-x-4 gap-y-2 text-sm">
            {([["رقم الطلب", p.orderNumber || p.id], ["المستخدم", p.userName || "—"], ["الإيميل", p.email || "—"], ["الرقم التعريفي", p.publicId || "—"], ["النوع", p.type === "wallet_topup" ? "شحن المحفظة" : (p.courseName || "كورس")], ["المبلغ", p.amount != null ? `${p.amount} ج.م` : "—"], ["طريقة الدفع", p.paymentMethodName || "—"], ["رقم العملية", p.providerTxId || "—"]] as [string, any][]).map(([k, v]) => (
              <div key={k}><dt className="text-[11px] text-zinc-500 font-bold">{k}</dt><dd className="font-black break-all" dir="auto">{String(v)}</dd></div>
            ))}
          </dl>
          <div className="flex gap-2 flex-wrap">
            {Array.from({ length: p.receiptCount }, (_, i) => (
              <Button key={i} size="sm" variant="outline" className="rounded-xl font-black gap-1" disabled={busy === p.id + i} onClick={() => void open(p.id, i)}>{busy === p.id + i ? <Loader2 className="animate-spin" size={14} /> : <Eye size={14} />} إيصال {i + 1}</Button>
            ))}
          </div>
        </CardContent></Card>
      ))}
    </div>
  );
}
