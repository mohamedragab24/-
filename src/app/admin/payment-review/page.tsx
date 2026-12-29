"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { paymentsAdminGet, paymentsAdminPost, fmtDate, SERVICE_LABELS, STATUS_LABELS, METHOD_LABELS } from "@/lib/payments-admin";
import { Check, Loader2, Plus, RefreshCw, RotateCcw, Search, X } from "lucide-react";

const SERVICES = Object.keys(SERVICE_LABELS).filter((k) => k !== "refund");
const STATUSES = Object.keys(STATUS_LABELS);

/**
 * مراجعة عمليات الدفع: كل العمليات بحالتها، اعتماد/رفض، استرداد، وإعادة تفعيل الاستحقاق.
 * الاعتماد بيكتب سطر الدفتر ويفعّل الخدمة — مفيش تفعيل من غير اعتماد.
 */
export default function AdminPaymentReviewPage() {
  const { toast } = useToast();
  const [tab, setTab] = useState("payments");
  const [rows, setRows] = useState<any[]>([]);
  const [receipts, setReceipts] = useState<any[]>([]);
  const [ledger, setLedger] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [status, setStatus] = useState("pending_verification");
  const [service, setService] = useState("");
  const [search, setSearch] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      if (tab === "payments") {
        const r = await paymentsAdminGet("payments", { status, service, limit: 100 });
        setRows(r.payments || []);
      } else if (tab === "receipts") {
        const r = await paymentsAdminGet("receipts");
        setReceipts(r.receipts || []);
      } else {
        const r = await paymentsAdminGet("ledger", { limit: 100 });
        setLedger(r.rows || []);
      }
    } catch (e: any) {
      toast({ variant: "destructive", title: "تعذر التحميل", description: e?.message });
    } finally { setLoading(false); }
  }, [tab, status, service]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { void load(); }, [load]);

  const act = async (action: string, body: any, okMsg: string) => {
    setBusy(`${action}:${body.paymentId || ""}`);
    try {
      const r = await paymentsAdminPost({ action, ...body });
      toast({ title: okMsg, description: r?.entitlement ? `الاستحقاق: ${r.entitlement}` : undefined });
      await load();
    } catch (e: any) {
      toast({ variant: "destructive", title: "تعذر التنفيذ", description: e?.message });
    } finally { setBusy(null); }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => [r.orderNumber, r.userName, r.uid, r.title, r.paymentId].some((v) => String(v || "").toLowerCase().includes(q)));
  }, [rows, search]);

  return (
    <div dir="rtl" className="mx-auto max-w-5xl space-y-6 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-black">مراجعة عمليات الدفع</h1>
        <Button variant="outline" onClick={load} className="rounded-xl"><RefreshCw className="ml-1 h-4 w-4" /> تحديث</Button>
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="rounded-xl">
          <TabsTrigger value="payments">عمليات الدفع</TabsTrigger>
          <TabsTrigger value="receipts">إيصالات التحويل</TabsTrigger>
          <TabsTrigger value="ledger">دفتر المدفوعات</TabsTrigger>
        </TabsList>

        <TabsContent value="payments" className="space-y-4">
          <Card className="rounded-2xl border-2">
            <CardContent className="flex flex-wrap items-end gap-3 p-4">
              <div className="space-y-1">
                <Label className="text-xs font-black">الحالة</Label>
                <select value={status} onChange={(e) => setStatus(e.target.value)} className="h-10 rounded-xl border-2 bg-white px-2 text-sm font-bold">
                  <option value="">الكل</option>
                  {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABELS[s].label}</option>)}
                </select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-black">الخدمة</Label>
                <select value={service} onChange={(e) => setService(e.target.value)} className="h-10 rounded-xl border-2 bg-white px-2 text-sm font-bold">
                  <option value="">الكل</option>
                  {SERVICES.map((s) => <option key={s} value={s}>{SERVICE_LABELS[s]}</option>)}
                </select>
              </div>
              <div className="min-w-[200px] flex-1 space-y-1">
                <Label className="text-xs font-black">بحث (رقم الطلب / المستخدم)</Label>
                <div className="flex items-center gap-2">
                  <Search className="h-4 w-4 text-zinc-400" />
                  <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="FH-…" className="h-10 rounded-xl border-2" />
                </div>
              </div>
            </CardContent>
          </Card>

          {loading ? <div className="flex justify-center p-10"><Loader2 className="animate-spin" /></div> : null}
          {!loading && !filtered.length ? <p className="py-8 text-center text-sm font-bold text-zinc-500">مفيش عمليات مطابقة</p> : null}

          <div className="space-y-3">
            {filtered.map((p) => {
              const st = STATUS_LABELS[p.status] || { label: p.status, cls: "bg-zinc-100 text-zinc-700" };
              const pending = p.status === "pending_verification";
              const paid = p.status === "completed" || p.status === "partially_refunded";
              return (
                <Card key={p.id} className="rounded-2xl border-2">
                  <CardContent className="space-y-2 p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge className={st.cls}>{st.label}</Badge>
                      <span className="text-sm font-black">{SERVICE_LABELS[p.service] || p.service}</span>
                      <span className="text-sm font-bold text-zinc-600">{p.title}</span>
                      <span className="mr-auto text-sm font-black">{p.amount} {p.currency || "ج.م"}</span>
                    </div>
                    <div className="grid gap-1 text-xs font-bold text-zinc-600 sm:grid-cols-2">
                      <span>رقم الطلب: {p.orderNumber || "—"}</span>
                      <span>المستخدم: {p.userName || "—"} {p.uid ? `(${p.uid.slice(0, 8)}…)` : ""}</span>
                      <span>الوسيلة: {p.methodLabel || METHOD_LABELS[p.method] || p.method || "—"} · {p.providerKey || "—"}</span>
                      <span>التاريخ: {fmtDate(p.createdAt)}</span>
                      {p.entitlement ? <span>الاستحقاق: {p.entitlement}</span> : null}
                    </div>
                    <div className="flex flex-wrap gap-2 pt-1">
                      {pending ? (
                        <>
                          <Button size="sm" className="rounded-lg font-black" disabled={busy === `approve:${p.id}`}
                            onClick={() => act("approve", { paymentId: p.id }, "تم الاعتماد وتفعيل الخدمة")}>
                            {busy === `approve:${p.id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <><Check className="ml-1 h-4 w-4" /> اعتماد</>}
                          </Button>
                          <Button size="sm" variant="outline" className="rounded-lg font-black" disabled={busy === `reject:${p.id}`}
                            onClick={() => {
                              const reason = window.prompt("سبب الرفض (مطلوب):") || "";
                              if (reason.trim()) void act("reject", { paymentId: p.id, reason }, "تم الرفض");
                            }}>
                            <X className="ml-1 h-4 w-4" /> رفض
                          </Button>
                        </>
                      ) : null}
                      {paid ? (
                        <>
                          <Button size="sm" variant="outline" className="rounded-lg font-black" disabled={busy === `refund:${p.id}`}
                            onClick={() => {
                              const amount = window.prompt(`مبلغ الاسترداد (الحد الأقصى ${p.amount}):`, String(p.amount));
                              if (amount === null) return;
                              const reason = window.prompt("سبب الاسترداد:") || "";
                              if (!reason.trim()) { toast({ variant: "destructive", title: "سبب الاسترداد مطلوب" }); return; }
                              void act("refund", { paymentId: p.id, amount: Number(amount), reason }, "تم تنفيذ الاسترداد");
                            }}>
                            {busy === `refund:${p.id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <><RotateCcw className="ml-1 h-4 w-4" /> استرداد</>}
                          </Button>
                          {p.entitlement && p.entitlement !== "applied" ? (
                            <Button size="sm" variant="outline" className="rounded-lg font-black" onClick={() => act("retry-entitlement", { paymentId: p.id }, "تمت إعادة محاولة التفعيل")}>
                              إعادة تفعيل الخدمة
                            </Button>
                          ) : null}
                        </>
                      ) : null}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          <ManualTransferCard onDone={load} />
        </TabsContent>

        <TabsContent value="receipts" className="space-y-3">
          <p className="text-xs font-bold text-zinc-600">إيصالات جاية من مسار ingest — للمراجعة فقط. لتسجيلها كعملية، استخدم «تسجيل تحويل يدوي» في تاب عمليات الدفع بنفس رقم العملية.</p>
          {receipts.map((r) => (
            <Card key={r.id} className="rounded-2xl border-2">
              <CardContent className="space-y-1 p-4 text-xs font-bold text-zinc-700">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge className="bg-amber-100 text-amber-800">{r.status === "pending_review" ? "بانتظار المراجعة" : r.status}</Badge>
                  {r.deprecatedSecret ? <Badge className="bg-zinc-100 text-zinc-700">سر قديم (deprecated)</Badge> : null}
                  <span className="mr-auto">{fmtDate(r.createdAt)}</span>
                </div>
                <div>رقم العملية: {r.txId || "—"} · المبلغ: {r.amount ?? "—"} · الهاتف: {r.phone || "—"}</div>
                {r.text ? <p className="whitespace-pre-wrap rounded-lg bg-zinc-50 p-2">{r.text}</p> : null}
              </CardContent>
            </Card>
          ))}
          {!receipts.length ? <p className="py-8 text-center text-sm font-bold text-zinc-500">مفيش إيصالات</p> : null}
        </TabsContent>

        <TabsContent value="ledger" className="space-y-2">
          {ledger.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center gap-2 rounded-xl border-2 p-3 text-xs font-bold">
              <Badge className={r.kind === "refund" ? "bg-violet-100 text-violet-800" : "bg-emerald-100 text-emerald-800"}>{SERVICE_LABELS[r.kind] || r.kind}</Badge>
              <span>{r.uid?.slice(0, 8)}…</span>
              <span>{r.providerKey} · {r.providerTxId || "—"}</span>
              <span className="mr-auto font-black">{r.amount} {r.currency}</span>
              <span className="text-zinc-500">{fmtDate(r.createdAt)}</span>
            </div>
          ))}
          {!ledger.length ? <p className="py-8 text-center text-sm font-bold text-zinc-500">الدفتر فاضي</p> : null}
        </TabsContent>
      </Tabs>
    </div>
  );
}

/** تسجيل تحويل يدوي (فودافون كاش/إنستاباي/بنكي) — بلا بوت وبلا أي تفعيل تلقائي. */
function ManualTransferCard({ onDone }: { onDone: () => void }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ uid: "", service: "course", refId: "", metaOffer: "", metaPlan: "", amount: "", method: "vodafone_cash", txId: "", note: "" });

  const submit = async () => {
    setBusy(true);
    try {
      const meta: any = {};
      if (f.service === "istifham" && f.metaOffer) meta.offerId = f.metaOffer;
      if ((f.service === "group_plan" || f.service === "group_tier") && f.metaPlan) meta.planId = f.metaPlan;
      const r = await paymentsAdminPost({
        action: "record-manual",
        uid: f.uid.trim(), service: f.service, refId: f.refId.trim(), meta,
        amount: Number(f.amount), method: f.method, txId: f.txId.trim(), note: f.note.trim(),
      });
      toast({ title: "تم تسجيل العملية", description: `رقم الطلب ${r.orderNumber} — اعتمدها من القائمة عشان تتفعّل` });
      setF({ ...f, uid: "", refId: "", amount: "", txId: "", note: "" });
      onDone();
    } catch (e: any) {
      toast({ variant: "destructive", title: "تعذر التسجيل", description: e?.message });
    } finally { setBusy(false); }
  };

  return (
    <Card className="rounded-2xl border-2 border-dashed">
      <CardHeader><CardTitle className="flex items-center gap-2 text-base"><Plus className="h-4 w-4" /> تسجيل تحويل يدوي</CardTitle></CardHeader>
      <CardContent className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1"><Label className="text-xs font-black">معرّف المستخدم (uid)</Label><Input value={f.uid} onChange={(e) => setF({ ...f, uid: e.target.value })} className="h-10 rounded-xl border-2" /></div>
        <div className="space-y-1">
          <Label className="text-xs font-black">الخدمة</Label>
          <select value={f.service} onChange={(e) => setF({ ...f, service: e.target.value })} className="h-10 w-full rounded-xl border-2 bg-white px-2 text-sm font-bold">
            {SERVICES.map((s) => <option key={s} value={s}>{SERVICE_LABELS[s]}</option>)}
          </select>
        </div>
        <div className="space-y-1"><Label className="text-xs font-black">معرّف المرجع (كورس/استفهام/مجموعة)</Label><Input value={f.refId} onChange={(e) => setF({ ...f, refId: e.target.value })} className="h-10 rounded-xl border-2" /></div>
        <div className="space-y-1"><Label className="text-xs font-black">المبلغ (ج.م)</Label><Input type="number" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} className="h-10 rounded-xl border-2" /></div>
        {f.service === "istifham" ? <div className="space-y-1"><Label className="text-xs font-black">معرّف العرض</Label><Input value={f.metaOffer} onChange={(e) => setF({ ...f, metaOffer: e.target.value })} className="h-10 rounded-xl border-2" /></div> : null}
        {(f.service === "group_plan" || f.service === "group_tier") ? <div className="space-y-1"><Label className="text-xs font-black">معرّف الشريحة</Label><Input value={f.metaPlan} onChange={(e) => setF({ ...f, metaPlan: e.target.value })} className="h-10 rounded-xl border-2" /></div> : null}
        <div className="space-y-1">
          <Label className="text-xs font-black">الوسيلة</Label>
          <select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })} className="h-10 w-full rounded-xl border-2 bg-white px-2 text-sm font-bold">
            <option value="vodafone_cash">فودافون كاش</option>
            <option value="instapay">إنستاباي</option>
            <option value="bank_transfer">تحويل بنكي</option>
          </select>
        </div>
        <div className="space-y-1"><Label className="text-xs font-black">رقم عملية التحويل</Label><Input value={f.txId} onChange={(e) => setF({ ...f, txId: e.target.value })} className="h-10 rounded-xl border-2" /></div>
        <div className="space-y-1 sm:col-span-2"><Label className="text-xs font-black">ملاحظة</Label><Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} className="h-10 rounded-xl border-2" /></div>
        <Button onClick={submit} disabled={busy || !f.uid || !f.refId || !f.amount} className="rounded-xl font-black sm:col-span-2">
          {busy ? <Loader2 className="animate-spin" /> : "تسجيل التحويل (بانتظار الاعتماد)"}
        </Button>
      </CardContent>
    </Card>
  );
}
