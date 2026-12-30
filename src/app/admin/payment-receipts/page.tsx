"use client";
import { useMemo, useState } from "react";
import { collection, limit, orderBy, query } from "firebase/firestore";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useCollection, useFirestore, useMemoFirebase } from "@/firebase";
import { Search } from "lucide-react";

/**
 * #30 — تفاصيل عمليات الدفع: سطور دفتر المدفوعات (payments_ledger).
 *
 * كل سطر فيه رقم عملية المزود ومرجع المنصة والمبلغ والحالة وطريقة الدفع.
 * مفيش إيصالات مرفوعة ولا «نوع شحن» — المحفظة اتشالت من المنصة.
 *
 * TODO(بعد دمج السيرفر): استخدم `_ledgerView.buildPayments` من `src/server/functions/ledger-view.js`
 * بدل خريطة الحالات المحلية هنا، عشان خريطة الحالات تبقى من مصدر واحد على السيرفر.
 */
const ST: Record<string, { label: string; cls: string }> = {
  paid: { label: "مدفوع", cls: "bg-emerald-100 text-emerald-800" },
  settled: { label: "مسوّى", cls: "bg-emerald-100 text-emerald-800" },
  pending: { label: "معلّق", cls: "bg-amber-100 text-amber-800" },
  refunded: { label: "مسترد", cls: "bg-violet-100 text-violet-800" },
  failed: { label: "فشل", cls: "bg-red-100 text-red-800" },
};
const KIND: Record<string, string> = { course: "كورس", session: "جلسة استفهام", group: "اشتراك مجموعة", addon: "مساحة إضافية", refund: "استرداد" };
const fmt = (ms: number) => (ms ? new Date(ms).toLocaleString("ar-EG", { dateStyle: "short", timeStyle: "short", hour12: false, timeZone: "Africa/Cairo" }) : "—");

export default function AdminPaymentLedgerPage() {
  const firestore = useFirestore();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const q = useMemoFirebase(() => (firestore ? query(collection(firestore, "payments_ledger"), orderBy("createdAt", "desc"), limit(300)) : null), [firestore]);
  const { data, isLoading } = useCollection<any>(q);

  const rows = useMemo(() => (data || []).filter((r: any) => {
    if (status && String(r.status || "") !== status) return false;
    const s = search.trim().toLowerCase();
    if (!s) return true;
    return [r.orderNumber, r.providerTxId, r.uid, r.refId, r.methodLabel, r.method, r.providerKey].some((v) => String(v || "").toLowerCase().includes(s));
  }), [data, status, search]);

  return (
    <div className="p-6 md:p-10 space-y-6" dir="rtl">
      <div className="border-r-8 border-primary pr-6">
        <h1 className="text-3xl font-black">تفاصيل عمليات الدفع</h1>
        <p className="text-muted-foreground">سطر لكل عملية مؤكدة من دفتر المدفوعات: رقم عملية المزود ومرجع المنصة والمبلغ والحالة.</p>
      </div>
      <Card className="rounded-3xl border-2 p-4">
        <div className="flex flex-wrap gap-3">
          <div className="flex items-center gap-2 flex-1 min-w-[240px]">
            <Search className="h-5 w-5 text-zinc-400" />
            <Input placeholder="رقم عملية / رقم طلب / مستخدم / مرجع" value={search} onChange={(e) => setSearch(e.target.value)} className="h-12 rounded-xl border-2 font-bold" />
          </div>
          <select value={status} onChange={(e) => setStatus(e.target.value)} className="h-12 rounded-xl border-2 font-bold px-3 bg-white">
            <option value="">كل الحالات</option>
            <option value="paid">مدفوع</option>
            <option value="settled">مسوّى</option>
            <option value="pending">معلّق</option>
            <option value="refunded">مسترد</option>
          </select>
        </div>
      </Card>
      <Card className="rounded-3xl overflow-hidden">
        <Table>
          <TableHeader><TableRow>
            <TableHead className="text-right">رقم الطلب</TableHead>
            <TableHead className="text-right">الخدمة</TableHead>
            <TableHead className="text-right">المبلغ</TableHead>
            <TableHead className="text-right">طريقة الدفع</TableHead>
            <TableHead className="text-right">رقم عملية المزود</TableHead>
            <TableHead className="text-right">التاريخ</TableHead>
            <TableHead className="text-right">الحالة</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {isLoading && <TableRow><TableCell colSpan={7} className="text-center py-10 font-bold opacity-60">جارٍ التحميل…</TableCell></TableRow>}
            {!isLoading && rows.length === 0 && <TableRow><TableCell colSpan={7} className="text-center py-10 font-bold opacity-50">مفيش عمليات مطابقة</TableCell></TableRow>}
            {!isLoading && rows.map((r: any) => (
              <TableRow key={r.id}>
                <TableCell className="font-bold">{r.orderNumber || r.refId || "—"}</TableCell>
                <TableCell>{KIND[r.kind] || r.kind || "—"}</TableCell>
                <TableCell className="font-black">{Number(r.amount || 0)} {r.currency || "ج.م"}</TableCell>
                <TableCell className="text-xs">{r.methodLabel || r.method || "—"}</TableCell>
                <TableCell className="text-xs" dir="ltr">{r.providerTxId || "—"}</TableCell>
                <TableCell className="text-xs">{fmt(r.createdAt?.toMillis ? r.createdAt.toMillis() : Number(r.createdAtMs || 0))}</TableCell>
                <TableCell><Badge className={(ST[String(r.status)] || {}).cls || "bg-zinc-100 text-zinc-700"}>{(ST[String(r.status)] || {}).label || r.status}</Badge></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}
