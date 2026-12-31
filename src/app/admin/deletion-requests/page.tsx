"use client";

import { useEffect, useState } from "react";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";

/**
 * #35/#36 — طلبات حذف الحسابات.
 *
 * الحذف النهائي مش من هنا: الطلب بيتجدول ١٤ يوم والسيرفر (cron) هو اللي بيحذف.
 * الصفحة بتعرض الطلبات والمهل المجدولة، وتقدر تلغي المهلة (adminCancelDeletionRequest).
 * مفيش عرض رصيد — الرصيد ملغي في النظام الجديد؛ المانع بيبقى الالتزامات المالية المفتوحة.
 */
type Req = {
  id: string; source: "form" | "scheduled"; uid: string;
  email: string; phone: string; note: string;
  status: string; createdAtMs: number; scheduledForMs: number; resultNote: string;
};

const STATUS: Record<string, string> = {
  pending: "بانتظار المراجعة",
  scheduled: "مجدول للحذف",
  rejected: "مرفوض",
  cancelled: "اتلغى",
  done: "اتنفّذ",
};

export default function DeletionRequestsPage() {
  const { toast } = useToast();
  const [rows, setRows] = useState<Req[]>([]);
  const [info, setInfo] = useState<Record<string, any>>({});
  const [busy, setBusy] = useState("");

  const call = (name: string, data: any) =>
    httpsCallable(getFunctions(), name)(data).then((r: any) => r.data);

  const load = () => call("adminListDeletionRequests", {})
    .then((d) => setRows(d.requests || []))
    .catch((e) => toast({ variant: "destructive", title: e?.message || "فشل التحميل" }));

  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (r: Req, action: "lookup" | "reject" | "cancel") => {
    setBusy(r.id);
    try {
      if (action === "lookup") {
        const d = await call("adminProcessDeletionRequest", { id: r.id, action: "lookup" });
        setInfo((p) => ({ ...p, [r.id]: d }));
      } else if (action === "reject") {
        await call("adminProcessDeletionRequest", { id: r.id, action: "reject" });
        toast({ title: "اترفض الطلب" });
        load();
      } else {
        await call("adminCancelDeletionRequest", { id: r.source === "scheduled" ? r.uid : r.id, source: r.source });
        toast({ title: "اتلغى الحذف", description: "الحساب رجع نشط." });
        load();
      }
    } catch (e: any) {
      toast({ variant: "destructive", title: e?.message || "تعذر التنفيذ" });
    } finally { setBusy(""); }
  };

  const when = (ms: number) => (ms > 0 ? new Date(ms).toLocaleString("ar-EG") : "—");

  return (
    <div className="p-6 max-w-4xl mx-auto space-y-4 text-right" dir="rtl">
      <div className="border-r-8 border-red-500 pr-5">
        <h1 className="text-3xl font-black">طلبات حذف الحسابات</h1>
        <p className="text-muted-foreground font-bold">الحذف بيتم تلقائيًا بعد ١٤ يوم من الطلب.</p>
      </div>

      {rows.length === 0 && <p className="text-muted-foreground font-bold">مفيش طلبات.</p>}

      {rows.map((r) => {
        const i = info[r.id];
        const live = r.status === "pending" || r.status === "scheduled";
        return (
          <Card key={`${r.source}:${r.id}`} className="rounded-2xl">
            <CardContent className="p-4 space-y-3">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="font-black">{r.email || r.phone || r.uid}</div>
                <Badge variant={r.status === "scheduled" ? "destructive" : "secondary"}>
                  {STATUS[r.status] || r.status}
                </Badge>
              </div>
              <div className="text-xs text-muted-foreground font-bold">
                طلب: {when(r.createdAtMs)}
                {r.scheduledForMs > 0 ? ` · الحذف: ${when(r.scheduledForMs)}` : ""}
                {r.note ? ` · ${r.note}` : ""}
              </div>

              {i && (i.found === false ? <p className="text-amber-700 font-bold">مفيش حساب مطابق.</p> : (
                <div className="text-sm font-bold">
                  {i.name} ({i.role})
                  {i.blockers?.map((b: any) => <p key={b.code} className="text-red-700">• {b.message}</p>)}
                  {i.blockers?.length === 0 && <p className="text-green-700">مفيش عوائق.</p>}
                </div>
              ))}

              {live && (
                <div className="flex gap-2 flex-wrap">
                  {r.source === "form" && (
                    <Button size="sm" variant="outline" disabled={busy === r.id} onClick={() => act(r, "lookup")}>
                      فحص الحساب
                    </Button>
                  )}
                  <Button size="sm" variant="destructive" disabled={busy === r.id} onClick={() => act(r, "cancel")}>
                    إلغاء الحذف
                  </Button>
                  {r.source === "form" && r.status === "pending" && (
                    <Button size="sm" variant="ghost" disabled={busy === r.id} onClick={() => act(r, "reject")}>
                      رفض
                    </Button>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
