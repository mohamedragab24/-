"use client";

import { useEffect, useState } from "react";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";

type Req = { id: string; email: string; phone: string; note: string; status: string; createdAtMs: number; resultNote: string };

export default function DeletionRequestsPage() {
  const { toast } = useToast();
  const [rows, setRows] = useState<Req[]>([]);
  const [info, setInfo] = useState<Record<string, any>>({});
  const [busy, setBusy] = useState("");
  const call = (name: string, data: any) => httpsCallable(getFunctions(), name)(data).then((r: any) => r.data);
  const load = () => call("adminListDeletionRequests", {}).then((d) => setRows(d.requests || [])).catch((e) => toast({ variant: "destructive", title: e?.message || "فشل التحميل" }));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (id: string, action: string) => {
    if (action === "delete" && !confirm("حذف الحساب نهائيًا؟")) return;
    setBusy(id);
    try {
      const d = await call("adminProcessDeletionRequest", { id, action });
      if (action === "lookup") setInfo((p) => ({ ...p, [id]: d }));
      else { toast({ title: "تم" }); load(); }
    } catch (e: any) { toast({ variant: "destructive", title: e?.message || "فشل" }); }
    finally { setBusy(""); }
  };

  return (
    <div className="p-6 max-w-4xl mx-auto space-y-4 text-right" dir="rtl">
      <h1 className="text-2xl font-black">طلبات حذف الحسابات</h1>
      {rows.length === 0 && <p className="text-muted-foreground font-bold">لا توجد طلبات.</p>}
      {rows.map((r) => {
        const i = info[r.id];
        return (
          <Card key={r.id} className="rounded-2xl"><CardContent className="p-4 space-y-2">
            <div className="font-black">{r.email || r.phone} <span className="text-xs text-muted-foreground">({r.status})</span></div>
            <div className="text-xs text-muted-foreground">{new Date(r.createdAtMs).toLocaleString("ar-EG")}{r.note ? ` · ${r.note}` : ""}</div>
            {i && (i.found === false ? <p className="text-amber-700 font-bold">لا يوجد حساب مطابق.</p> : (
              <div className="text-sm font-bold">
                {i.name} ({i.role}) · رصيد {i.balance}
                {i.blockers?.map((b: any) => <p key={b.code} className="text-red-700">• {b.message}</p>)}
                {i.blockers?.length === 0 && <p className="text-green-700">لا عوائق.</p>}
              </div>
            ))}
            {r.status === "pending" && (
              <div className="flex gap-2 flex-wrap">
                <Button size="sm" variant="outline" disabled={busy === r.id} onClick={() => act(r.id, "lookup")}>فحص الحساب</Button>
                <Button size="sm" variant="destructive" disabled={busy === r.id || !i || i.found === false || i.blockers?.length > 0} onClick={() => act(r.id, "delete")}>حذف الحساب</Button>
                <Button size="sm" variant="ghost" disabled={busy === r.id} onClick={() => act(r.id, "reject")}>رفض</Button>
              </div>
            )}
          </CardContent></Card>
        );
      })}
    </div>
  );
}
