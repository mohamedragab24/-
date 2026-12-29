"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { initializeFirebase } from "@/firebase";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ActionButton } from "@/components/ui/action-button";
import { useToast } from "@/hooks/use-toast";

/**
 * WEB-09 — شاشة الشكاوى على الجلسات للإدارة.
 * SHR-05/SHR-06/SHR-10: قايمة بفلاتر الحالة والنوع والتاريخ، وفتح الشكوى بيعرض نصها ورقمها المرجعي
 * ونافذتها والتسجيل المرتبط (رابط 15 دقيقة بسبب مكتوب)، وقرار breach/proper بسبب ودليل إجباريين.
 * (شاشة /admin/session-recordings بتفضل زي ما هي — دي شاشة الشكاوى بس.)
 */
const STATUS_LABEL: Record<string, string> = {
  open: "مفتوحة",
  auto_approved: "استرداد تلقائي",
  decided_breach: "قرار: مخالفة",
  decided_proper: "قرار: لا مخالفة",
  rejected: "مرفوضة",
};
const TYPE_LABEL: Record<string, string> = { quality: "جودة الشرح", absence: "غياب المفهم", technical: "عطل تقني" };

export default function AdminComplaintsPage() {
  const { toast } = useToast();
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState("open");
  const [type, setType] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [openComplaint, setOpenComplaint] = useState<any | null>(null);
  const [outcome, setOutcome] = useState<"breach" | "proper">("proper");
  const [reason, setReason] = useState("");
  const [evidenceRef, setEvidenceRef] = useState("");
  const [busy, setBusy] = useState(false);
  const [playUrl, setPlayUrl] = useState<string | null>(null);

  const call = useCallback((name: string, payload: any = {}) =>
    httpsCallable(getFunctions(initializeFirebase().firebaseApp, "us-central1"), name)(payload), []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const fromMs = fromDate ? new Date(`${fromDate}T00:00:00`).getTime() : 0;
      const toMs = toDate ? new Date(`${toDate}T23:59:59`).getTime() : 0;
      const r: any = await call("adminListComplaints", { status, type, fromMs, toMs, limit: 200 });
      setRows(r.data?.rows || []);
    } catch (e: any) {
      toast({ variant: "destructive", title: "تعذر تحميل الشكاوى", description: e?.message });
    } finally { setLoading(false); }
  }, [call, status, type, fromDate, toDate, toast]);

  useEffect(() => { load(); }, [load]);

  const openRecording = async (c: any) => {
    const why = window.prompt("سبب فتح التسجيل (يُسجَّل في سجل المراجعة):", `مراجعة الشكوى ${c.referenceNumber || ""}`);
    if (!why || !why.trim()) return;
    try {
      const payload: any = { reason: why.trim(), complaintId: c.complaintId };
      if (c.requestId) { payload.requestId = c.requestId; const r: any = await call("getSessionRecordingUrl", payload); setPlayUrl(r.data?.url); }
      else if (c.sessionId) { const r: any = await call("getLectureRecordingUrl", { id: c.sessionId }); setPlayUrl(r.data?.url); }
      else toast({ variant: "destructive", title: "مفيش تسجيل مرتبط بهذه الشكوى" });
    } catch (e: any) { toast({ variant: "destructive", title: "تعذر فتح التسجيل", description: e?.message }); }
  };

  const decide = async () => {
    if (!openComplaint) return;
    if (!reason.trim()) { toast({ variant: "destructive", title: "سبب القرار إجباري" }); return; }
    if (!evidenceRef.trim()) { toast({ variant: "destructive", title: "مرجع الدليل إجباري" }); return; }
    setBusy(true);
    try {
      const r: any = await call("adminDecideComplaint", { complaintId: openComplaint.complaintId, outcome, reason: reason.trim(), evidenceRef: evidenceRef.trim() });
      toast({
        title: outcome === "breach" ? "قرار: مخالفة — استرداد كامل" : "قرار: لا مخالفة",
        description: r.data?.refundId ? `طلب استرداد: ${r.data.refundId}` : undefined,
      });
      setOpenComplaint(null); setReason(""); setEvidenceRef("");
      await load();
    } catch (e: any) {
      toast({ variant: "destructive", title: "تعذر تسجيل القرار", description: e?.message });
    } finally { setBusy(false); }
  };

  const counts = useMemo(() => ({
    open: rows.filter((c) => c.status === "open").length,
    decided: rows.filter((c) => String(c.status || "").startsWith("decided")).length,
  }), [rows]);
  const days = (ms: number) => (ms ? Math.max(0, Math.ceil((ms - Date.now()) / 86400000)) : 0);

  return (
    <div className="p-6 md:p-10 space-y-8" dir="rtl">
      <div className="border-r-8 border-orange-500 pr-6">
        <h1 className="text-3xl font-black">الشكاوى على الجلسات</h1>
        <p className="text-muted-foreground">
          كل شكوى ليها رقم مرجعي ونافذة (24 ساعة للجودة والغياب، 30 يومًا للعطل التقني). القرار بيحدد الاسترداد وحصة المفهم.
        </p>
      </div>

      <Card className="rounded-3xl border-2 p-5">
        <div className="grid gap-4 md:grid-cols-5">
          <div className="space-y-2">
            <Label className="font-black">الحالة</Label>
            <select value={status} onChange={(e) => setStatus(e.target.value)} className="h-12 w-full rounded-xl border-2 font-bold px-3 bg-white">
              <option value="">الكل</option>
              <option value="open">مفتوحة</option>
              <option value="decided_breach">قرار: مخالفة</option>
              <option value="decided_proper">قرار: لا مخالفة</option>
              <option value="auto_approved">استرداد تلقائي</option>
            </select>
          </div>
          <div className="space-y-2">
            <Label className="font-black">النوع</Label>
            <select value={type} onChange={(e) => setType(e.target.value)} className="h-12 w-full rounded-xl border-2 font-bold px-3 bg-white">
              <option value="">الكل</option>
              <option value="quality">جودة الشرح</option>
              <option value="absence">غياب المفهم</option>
              <option value="technical">عطل تقني</option>
            </select>
          </div>
          <div className="space-y-2">
            <Label className="font-black">من تاريخ</Label>
            <Input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="h-12 rounded-xl border-2 font-bold" />
          </div>
          <div className="space-y-2">
            <Label className="font-black">إلى تاريخ</Label>
            <Input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="h-12 rounded-xl border-2 font-bold" />
          </div>
          <div className="flex items-end">
            <ActionButton label="طبّق الفلتر" detail={`${counts.open} مفتوحة · ${counts.decided} مقرّرة`} onClick={load} />
          </div>
        </div>
      </Card>

      <Card className="rounded-3xl overflow-hidden">
        <Table>
          <TableHeader><TableRow>
            <TableHead className="text-right">المرجع</TableHead>
            <TableHead className="text-right">النوع</TableHead>
            <TableHead className="text-right">الجلسة</TableHead>
            <TableHead className="text-right">النافذة</TableHead>
            <TableHead className="text-right">الحالة</TableHead>
            <TableHead className="text-right">إجراء</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {loading && <TableRow><TableCell colSpan={6} className="text-center py-10 font-bold opacity-60">جارٍ التحميل…</TableCell></TableRow>}
            {!loading && rows.length === 0 && <TableRow><TableCell colSpan={6} className="text-center py-10 font-bold opacity-50">مفيش شكاوى مطابقة للفلتر</TableCell></TableRow>}
            {!loading && rows.map((c) => (
              <TableRow key={c.complaintId}>
                <TableCell className="font-black">{c.referenceNumber || c.complaintId}</TableCell>
                <TableCell><Badge>{TYPE_LABEL[c.type] || c.type}</Badge></TableCell>
                <TableCell className="max-w-[260px] truncate text-xs">{c.title || c.requestId || c.sessionId}</TableCell>
                <TableCell className="text-xs">{c.status === "open" ? `${days(Number(c.windowEndsAt || 0))} يوم` : "—"}</TableCell>
                <TableCell>
                  <Badge className={c.status === "open" ? "bg-orange-100 text-orange-700" : c.outcome === "breach" ? "bg-red-100 text-red-700" : "bg-green-100 text-green-700"}>
                    {STATUS_LABEL[c.status] || c.status}
                  </Badge>
                </TableCell>
                <TableCell>
                  <ActionButton label="افتح الشكوى" detail="تفاصيل وقرار" size="sm" onClick={() => { setOpenComplaint(c); setOutcome("proper"); setReason(""); setEvidenceRef(""); }} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>

      <Dialog open={!!openComplaint} onOpenChange={(o) => { if (!o) setOpenComplaint(null); }}>
        <DialogContent className="max-w-2xl" dir="rtl">
          <DialogHeader><DialogTitle>شكوى {openComplaint?.referenceNumber || ""}</DialogTitle></DialogHeader>
          <CardContent className="space-y-4 p-0">
            <div className="grid grid-cols-2 gap-3 text-sm font-bold">
              <div>النوع: {TYPE_LABEL[openComplaint?.type] || openComplaint?.type}</div>
              <div>الحالة: {STATUS_LABEL[openComplaint?.status] || openComplaint?.status}</div>
              <div>الجلسة: {openComplaint?.title || openComplaint?.requestId || openComplaint?.sessionId}</div>
              <div>نهاية النافذة: {openComplaint?.windowEndsAt ? new Date(Number(openComplaint.windowEndsAt)).toLocaleString("ar-EG") : "—"}</div>
              <div>انتهاء الجلسة: {openComplaint?.endedAtMs ? new Date(Number(openComplaint.endedAtMs)).toLocaleString("ar-EG") : "—"}</div>
              <div>مقدّم الشكوى: {openComplaint?.complaintBy || "—"}</div>
            </div>
            <div className="bg-zinc-50 rounded-2xl p-4 text-sm font-bold whitespace-pre-wrap">{openComplaint?.text}</div>
            {openComplaint?.reason && <div className="text-xs font-bold text-zinc-500">سبب القرار السابق: {openComplaint.reason}</div>}
            <div className="flex flex-wrap items-start gap-3">
              <ActionButton label="شاهد التسجيل" detail="رابط صالح 15 دقيقة" variant="outline" onClick={() => openRecording(openComplaint)} />
              {openComplaint?.requestId && <span className="text-xs font-bold text-zinc-400 self-center">تسجيل الاستفهام — فتحه بيتسجل في سجل المراجعة</span>}
            </div>
            {openComplaint?.status === "open" && (
              <>
                <div className="flex gap-2">
                  <Button variant={outcome === "breach" ? "default" : "outline"} onClick={() => setOutcome("breach")}>مخالفة</Button>
                  <Button variant={outcome === "proper" ? "default" : "outline"} onClick={() => setOutcome("proper")}>لا مخالفة</Button>
                </div>
                <Input placeholder="سبب القرار (إجباري)" value={reason} onChange={(e) => setReason(e.target.value)} />
                <Textarea placeholder="مرجع الدليل (إجباري): تسجيل/لقطة/رقم تذكرة" value={evidenceRef} onChange={(e) => setEvidenceRef(e.target.value)} />
                <p className="text-xs text-muted-foreground">
                  {outcome === "breach"
                    ? "المخالفة: استرداد كامل بنفس وسيلة الدفع، وحصة المفهم تتحول صفر."
                    : "لا مخالفة: حصة المفهم تتحرر مستحقة، والمستفهم ما يتغيرش."}
                </p>
                <Button className="w-full font-black" disabled={busy} onClick={decide}>{busy ? "جارٍ التسجيل…" : "سجّل القرار"}</Button>
              </>
            )}
          </CardContent>
        </DialogContent>
      </Dialog>

      <Dialog open={!!playUrl} onOpenChange={(o) => { if (!o) setPlayUrl(null); }}>
        <DialogContent className="max-w-3xl" dir="rtl">
          <DialogHeader><DialogTitle>تسجيل الجلسة</DialogTitle></DialogHeader>
          {playUrl && <video src={playUrl} controls controlsList="nodownload" className="w-full rounded-xl bg-black" />}
        </DialogContent>
      </Dialog>
    </div>
  );
}
