"use client";

import { useCallback, useEffect, useState } from "react";
import { useFirestore } from "@/firebase";
import { collection, query, where, getDocs, doc, getDoc } from "firebase/firestore";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { getApp } from "firebase/app";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { Search, Wallet2, TrendingUp } from "lucide-react";

/**
 * WEB-17 — نظرة مالية في /admin/finance.
 *
 * - الإجماليات كلها من adminFinanceOverview على السيرفر (مفيش أي حساب في المتصفح).
 * - البحث موحّد: الاسم أو uid أو الإيميل أو الموبايل.
 * - صفحة مالية للمستخدم بأربع خانات: مدفوعاته خالصة/معلقة، ومستحقاته خالصة/معلقة.
 * - مفيش أي تعديل رصيد يدوي (adminAdjustWallet اتشال من السيرفر).
 */

type Totals = { settled: number; pending: number; total?: number };
type Overview = { payments: Totals; earnings: Totals };

const egp = (n: any) => `${Number(n || 0).toLocaleString("ar-EG")} ج.م`;

export function FinanceOverview() {
  const firestore = useFirestore();
  const [ov, setOv] = useState<Overview | null>(null);
  const [ovErr, setOvErr] = useState("");
  const [searchId, setSearchId] = useState("");
  const [target, setTarget] = useState<any>(null);
  const [userOv, setUserOv] = useState<any>(null);
  const [busy, setBusy] = useState(false);

  const callOverview = useCallback(async (uid?: string) => {
    const fn = httpsCallable(getFunctions(getApp(), "us-central1"), "adminFinanceOverview");
    return (await fn(uid ? { uid } : {})).data as any;
  }, []);

  useEffect(() => {
    let ok = true;
    callOverview()
      .then((r) => { if (ok) { setOv(r); setOvErr(""); } })
      .catch((e: any) => { if (ok) setOvErr(String(e?.message || "تعذر تحميل الإجماليات")); });
    return () => { ok = false; };
  }, [callOverview]);

  const search = async () => {
    if (!firestore || !searchId.trim()) return;
    setBusy(true); setTarget(null); setUserOv(null);
    const term = searchId.trim();
    try {
      const users = collection(firestore, "users");
      let found: any = null;
      for (const qq of [
        query(users, where("email", "==", term.toLowerCase())),
        query(users, where("phoneNumber", "==", term)),
        query(users, where("publicId", "==", term.toLowerCase())),
        query(users, where("fullName", "==", term)),
      ]) {
        const snap = await getDocs(qq);
        if (!snap.empty) { found = { ...snap.docs[0].data(), id: snap.docs[0].id }; break; }
      }
      if (!found) {
        const d = await getDoc(doc(users, term));
        if (d.exists()) found = { ...d.data(), id: d.id };
      }
      if (!found) { setBusy(false); return; }
      setTarget(found);
      try { setUserOv(await callOverview(found.id)); } catch (_) { setUserOv(null); }
    } finally { setBusy(false); }
  };

  const Box = ({ title, value, tone }: { title: string; value: any; tone: string }) => (
    <div className={`rounded-2xl border-2 p-4 ${tone}`}>
      <p className="text-xs font-black text-muted-foreground">{title}</p>
      <p className="text-xl font-black">{egp(value)}</p>
    </div>
  );

  return (
    <div className="space-y-6">
      <Card className="rounded-[2rem] border-2">
        <CardHeader><CardTitle className="text-xl font-black flex items-center gap-2"><Wallet2 size={20} /> إجماليات المنصة</CardTitle></CardHeader>
        <CardContent>
          {ovErr && <p className="text-sm font-black text-red-600">{ovErr}</p>}
          {!ov && !ovErr && <p className="text-sm font-bold text-muted-foreground">جارٍ التحميل…</p>}
          {ov && (
            <div className="grid gap-3 md:grid-cols-4">
              <Box title="مدفوعات خالصة" value={ov.payments?.settled} tone="border-emerald-200 bg-emerald-50" />
              <Box title="مدفوعات معلقة" value={ov.payments?.pending} tone="border-amber-200 bg-amber-50" />
              <Box title="مستحقات خالصة" value={ov.earnings?.settled} tone="border-emerald-200 bg-emerald-50" />
              <Box title="مستحقات معلقة" value={ov.earnings?.pending} tone="border-amber-200 bg-amber-50" />
            </div>
          )}
          <p className="text-xs font-bold text-muted-foreground mt-3">
            الأرقام بتتحسب على السيرفر من الدفترين — مفيش أي حساب في المتصفح، ومفيش تعديل رصيد يدوي.
          </p>
        </CardContent>
      </Card>

      <Card className="rounded-[2rem] border-2">
        <CardHeader><CardTitle className="text-xl font-black flex items-center gap-2"><Search size={20} /> البحث عن مستخدم</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="flex gap-3 items-end">
            <div className="flex-1 space-y-2">
              <Label className="font-black">الاسم أو الرقم التعريفي (uid) أو الإيميل أو الموبايل</Label>
              <Input value={searchId} onChange={(e) => setSearchId(e.target.value)} placeholder="name@example.com / 01xxxxxxxxx / uid" className="h-12 rounded-xl" />
            </div>
            <Button onClick={() => void search()} disabled={busy} className="h-12 px-6 rounded-xl font-black">
              {busy ? "…" : "بحث"}
            </Button>
          </div>

          {target && (
            <div className="space-y-4 rounded-2xl border-2 border-dashed p-5">
              <div>
                <p className="text-lg font-black">{target.fullName || target.name || "—"}</p>
                <p className="text-xs font-bold text-muted-foreground" dir="ltr">{target.email || ""} · {target.phoneNumber || ""}</p>
              </div>

              {userOv ? (
                <div className="grid gap-3 md:grid-cols-4">
                  <Box title="مدفوعاته خالصة" value={userOv.payments?.settled} tone="border-emerald-200 bg-emerald-50" />
                  <Box title="مدفوعاته معلقة" value={userOv.payments?.pending} tone="border-amber-200 bg-amber-50" />
                  <Box title="مستحقاته خالصة" value={userOv.earnings?.settled} tone="border-emerald-200 bg-emerald-50" />
                  <Box title="مستحقاته معلقة" value={userOv.earnings?.pending} tone="border-amber-200 bg-amber-50" />
                </div>
              ) : (
                <p className="text-sm font-bold text-muted-foreground">مفيش تفاصيل مالية متاحة لهذا الحساب.</p>
              )}

              {Array.isArray(userOv?.rows) && userOv.rows.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-right">
                        <th className="p-2 font-black">النوع</th>
                        <th className="p-2 font-black">المرجع</th>
                        <th className="p-2 font-black">المبلغ</th>
                        <th className="p-2 font-black">الحالة</th>
                        <th className="p-2 font-black">التاريخ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {userOv.rows.map((r: any, i: number) => (
                        <tr key={i} className="border-b last:border-0">
                          <td className="p-2 font-bold">{r.kind || r.type || "—"}</td>
                          <td className="p-2 font-mono text-xs" dir="ltr">{r.ref || r.reference || r.id || "—"}</td>
                          <td className="p-2 font-black">{egp(r.amount)}</td>
                          <td className="p-2"><Badge variant="outline">{r.status || "—"}</Badge></td>
                          <td className="p-2 text-xs font-bold">{String(r.at || r.createdAt || "").slice(0, 10)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default FinanceOverview;
