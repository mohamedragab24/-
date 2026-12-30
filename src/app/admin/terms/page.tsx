"use client";

import { useMemo, useState } from "react";
import { collection, limit, orderBy, query } from "firebase/firestore";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useCollection, useFirestore, useMemoFirebase } from "@/firebase";

/**
 * #49 — سجل نسخ الشروط: كل نسخة منشورة وتاريخها، ومين قبلها وامتى.
 *
 * المصدر: `terms_versions` (نسخة لكل إصدار) و`acceptance_log` (سطر قبول لكل مستخدم).
 * المستخدم الجديد بيتسجل قبوله تلقائيًا من شاشة التسجيل، والشاشة دي بتعرض السجل.
 */
const fmt = (v: any) => {
  const ms = v?.toMillis ? v.toMillis() : Number(v || 0);
  return ms ? new Date(ms).toLocaleString("ar-EG", { dateStyle: "short", timeStyle: "short", hour12: false, timeZone: "Africa/Cairo" }) : "—";
};

export default function AdminTermsPage() {
  const firestore = useFirestore();
  const [tab, setTab] = useState<"versions" | "acceptance">("versions");

  const vQ = useMemoFirebase(() => (firestore ? query(collection(firestore, "terms_versions"), orderBy("publishedAt", "desc"), limit(100)) : null), [firestore]);
  const { data: versions, isLoading: vLoading } = useCollection<any>(vQ);
  const aQ = useMemoFirebase(() => (firestore ? query(collection(firestore, "acceptance_log"), orderBy("acceptedAt", "desc"), limit(300)) : null), [firestore]);
  const { data: acceptance, isLoading: aLoading } = useCollection<any>(aQ);

  const latest = useMemo(() => (versions || [])[0], [versions]);

  return (
    <div className="p-6 md:p-10 space-y-6" dir="rtl">
      <div className="border-r-8 border-primary pr-6">
        <h1 className="text-3xl font-black">سجل نسخ الشروط</h1>
        <p className="text-muted-foreground">كل نسخة شروط لها تاريخ، وكل قبول بيتسجل باسم المستخدم ووقته.</p>
      </div>

      {latest && (
        <Card className="rounded-3xl border-2">
          <CardContent className="p-5 space-y-1">
            <p className="font-black">النسخة السارية: {latest.version || latest.id}</p>
            <p className="text-sm font-bold text-zinc-600">نُشرت: {fmt(latest.publishedAt)}</p>
          </CardContent>
        </Card>
      )}

      <div className="flex gap-2">
        <button onClick={() => setTab("versions")} className={`px-5 h-11 rounded-xl font-black border-2 ${tab === "versions" ? "bg-primary text-white" : "bg-white"}`}>النسخ ({(versions || []).length})</button>
        <button onClick={() => setTab("acceptance")} className={`px-5 h-11 rounded-xl font-black border-2 ${tab === "acceptance" ? "bg-primary text-white" : "bg-white"}`}>سجل القبول ({(acceptance || []).length})</button>
      </div>

      <Card className="rounded-3xl overflow-hidden">
        <Table>
          {tab === "versions" ? (
            <>
              <TableHeader><TableRow>
                <TableHead className="text-right">النسخة</TableHead>
                <TableHead className="text-right">تاريخ النشر</TableHead>
                <TableHead className="text-right">ملاحظات</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {vLoading && <TableRow><TableCell colSpan={3} className="text-center py-10 font-bold opacity-60">جارٍ التحميل…</TableCell></TableRow>}
                {!vLoading && (versions || []).length === 0 && <TableRow><TableCell colSpan={3} className="text-center py-10 font-bold opacity-50">مفيش نسخ مسجلة بعد</TableCell></TableRow>}
                {!vLoading && (versions || []).map((v: any) => (
                  <TableRow key={v.id}>
                    <TableCell className="font-black">{v.version || v.id}</TableCell>
                    <TableCell className="text-xs">{fmt(v.publishedAt)}</TableCell>
                    <TableCell className="text-xs">{v.note || "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </>
          ) : (
            <>
              <TableHeader><TableRow>
                <TableHead className="text-right">المستخدم</TableHead>
                <TableHead className="text-right">النسخة</TableHead>
                <TableHead className="text-right">وقت القبول</TableHead>
                <TableHead className="text-right">السياق</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {aLoading && <TableRow><TableCell colSpan={4} className="text-center py-10 font-bold opacity-60">جارٍ التحميل…</TableCell></TableRow>}
                {!aLoading && (acceptance || []).length === 0 && <TableRow><TableCell colSpan={4} className="text-center py-10 font-bold opacity-50">مفيش قبول مسجل بعد</TableCell></TableRow>}
                {!aLoading && (acceptance || []).map((a: any) => (
                  <TableRow key={a.id}>
                    <TableCell className="font-bold">{a.email || a.uid || "—"}</TableCell>
                    <TableCell><Badge>{a.version || "—"}</Badge></TableCell>
                    <TableCell className="text-xs">{fmt(a.acceptedAt)}</TableCell>
                    <TableCell className="text-xs">{a.source || a.context || "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </>
          )}
        </Table>
      </Card>
    </div>
  );
}
