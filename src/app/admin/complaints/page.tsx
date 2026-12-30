"use client";

import { useMemo, useState } from "react";
import { collection, query, orderBy, addDoc, serverTimestamp } from "firebase/firestore";
import { useUser, useFirestore, useCollection, useMemoFirebase, initializeFirebase } from "@/firebase";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";

/**
 * #48 — شاشة الشكاوى على الجلسات: مصدر واحد لكل شكوى (جلسة استفهام أو جلسة مجموعة أو واتساب)
 * برقم مرجعي واحد، وبتسجل مين فتحها وامتى في adminLogs.
 *
 * بتقرأ من `sessionComplaints` مباشرة (الأدمن عنده قراءة كاملة بقواعد Firestore)، وبتشتغل مع
 * الشكلين: الشكل القديم (requestId + text + status) والشكل الجديد (referenceNumber + type + outcome).
 * القرار: adminDecideComplaint لو الشكوى بنوع، وإلا «إنهاء الرد» adminResolveSessionComplaint.
 */
const STATUS_LABEL: Record<string, string> = {
  open: "مفتوحة", auto_approved: "استرداد تلقائي", decided_breach: "قرار: مخالفة",
  decided_proper: "قرار: لا مخالفة", rejected: "مرفوضة", resolved: "تم الرد", closed: "مغلقة",
};
const TYPE_LABEL: Record<string, string> = { quality: "جودة الشرح", absence: "غياب المفهم", technical: "عطل تقني" };

export default function AdminComplaintsPage() {
  const firestore = useFirestore();
  const { user } = useUser();
  const { toast } = useToast();
  const q = useMemoFirebase(() => (firestore ? query(collection(firestore, "sessionComplaints"), orderBy("createdAt", "desc")) : null), [firestore]);
  const { data, isLoading } = useCollection(q);
  const [status, setStatus] = useState("open");
  const [type, setType] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [openRow, setOpenRow] = useState<any | null>(null);
  const [outcome, setOutcome] = useState<"breach" | "proper">("proper");
  const [reason, setReason] = useState("");
  const [evidenceRef, setEvidenceRef] = useState("");
  const [busy, setBusy] = useState(false);
  const [playUrl, setPlayUrl] = useState<string | null>(null);

  const fns = () => getFunctions(initializeFirebase().firebaseApp, "us-central1");

  const logOpen = async (row: any) => {
    // #48: تسجيل مين فتح الشكوى وامتى (adminLogs — قراءة وكتابة للأدمن في القواعد)
    if (!firestore) return;
    try {
      await addDoc(collection(firestore, "adminLogs"), {
        action: "complaint_open", targetId: row.id, reference: String(row.referenceNumber || ""),
        adminUid: user?.uid || "", adminEmail: user?.email || "", timestamp: serverTimestamp(),
      });
    } catch (_) {}
  };

  const rows = useMemo(() => {
    const from = fromDate ? new Date(`${fromDate}T00:00:00`).getTime() : 0;
    const to = toDate ? new Date(`${toDate}T23:59:59`).getTime() : 0;
    return (data || []).filter((c: any) => {
      if (status && String(c.status || "") !== status) return false;
      if (type && String(c.type || "") !== type) return false;
      const at = c.createdAt?.toMillis ? c.createdAt.toMillis() : Number(c.createdAtMs || 0);
      if (from && at && at < from) return false;
      if (to && at && at > to) return false;
      return true;
    });
  }, [data, status, type, fromDate, toDate]);

  const openRecording = async (c: any) => {
    const why = window.prompt("سبب فتح التسجيل (يُسجَّل في سجل المراجعة):", "مراجعة شكوى");
    if (!why || !why.trim()) return;
    try {
      const r: any = c.requestId
        ? await httpsCallable(fns(), "getSessionRecordingUrl")({ requestId: c.requestId, reason: why.trim() })
        : await httpsCallable(fns(), "getLectureRecordingUrl")({ id: String(c.sessionId || "") });
      setPlayUrl(r.data?.url || null);
    } catch (e: any) { toast({ variant: "destructive", title: "تعذر فتح التسجيل", description: e?.message }); }
  };

  const decide = async () => {
    if (!openRow) return;
    if (!reason.trim()) { toast({ variant: "destructive", title: "سبب القرار إجباري" }); return; }
    setBusy(true);
    try {
      if (openRow.type) {
        if (!evidenceRef.trim()) { toast({ variant: "destructive", title: "مرجع الدليل إجباري" }); setBusy(false); return; }
        await httpsCallable(fns(), "adminDecideComplaint")({ complaintId: openRow.id, outcome, reason: reason.trim(), evidenceRef: evidenceRef.trim() });
        toast({ title: outcome === "breach" ? "قرار: مخالفة — استرداد كامل" : "قرار: لا مخالفة" });
      } else {
        await httpsCallable(fns(), "adminResolveSessionComplaint")({ requestId: openRow.requestId });
        toast({ title: "تم إنهاء الرد على الشكوى" });
      }
      setOpenRow(null); setReason(""); setEvidenceRef("");
    } catch (e: any) {
      toast({ variant: "destructive", title: "تعذر تسجيل القرار", description: e?.message });
    } finally { setBusy(false); }
  };

  const ref = (c: any) => c.referenceNumber || c.id?.slice(0, 8);

  return (
    <div className="p-6 md:p-10 space-y-8" dir="rtl">
      <div className="border-r-8 border-orange-500 pr-6">
        <h1 className="text-3xl font-black">الشكاوى على الجلسات</h1>
        <p className="text-muted-foreground">مصدر واحد لكل شكوى برقم مرجعي واحد. كل فتح للشكوى أو للتسجيل بيتسجل باسم الأدمن ووقته.</p>
      </div>

      <Card className="rounded-3xl border-2 p-5">
        <div className="grid gap-4 md:grid-cols-4">
          <div className="space-y-2">
            <Label className="font-black">الحالة</Label>
            <select value={status} onChange={(e) => setStatus(e.target.value)} className="h-12 w-full rounded-xl border-2 font-bold px-3 bg-white">
              <option value="">الكل</option>
              <option value="open">مفتوحة</option>
              <option value="decided_breach">قرار: مخالفة</option>
              <option value="decided_proper">قرار: لا مخالفة</option>
              <option value="resolved">تم الرد</option>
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
        </div>
      </Card>

      <Card className="rounded-3xl overflow-hidden">
        <Table>
          <TableHeader><TableRow>
            <TableHead className="text-right">المرجع</TableHead>
            <TableHead className="text-right">النوع</TableHead>
            <TableHead className="text-right">الجلسة</TableHead>
            <TableHead className="text-right">الحالة</TableHead>
            <TableHead className="text-right">إجراء</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {isLoading && <TableRow><TableCell colSpan={5} className="text-center py-10 font-bold opacity-60">جارٍ التحميل…</TableCell></TableRow>}
            {!isLoading && rows.length === 0 && <TableRow><TableCell colSpan={5} className="text-center py-10 font-bold opacity-50">مفيش شكاوى مطابقة</TableCell></TableRow>}
            {!isLoading && rows.map((c: any) => (
              <TableRow key={c.id}>
                <TableCell className="font-black">{ref(c)}</TableCell>
                <TableCell><Badge>{TYPE_LABEL[c.type] || "—"}</Badge></TableCell>
                <TableCell className="max-w-[240px] truncate text-xs">{c.requestId || c.sessionId || c.title || "—"}</TableCell>
                <TableCell><Badge className={c.status === "open" ? "bg-orange-100 text-orange-700" : "bg-green-100 text-green-700"}>{STATUS_LABEL[c.status] || c.status}</Badge></TableCell>
                <TableCell><Button size="sm" onClick={() => { setOpenRow(c); setOutcome("proper"); setReason(""); setEvidenceRef(""); logOpen(c); }}>افتح</Button></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>

      <Dialog open={!!openRow} onOpenChange={(o) => { if (!o) setOpenRow(null); }}>
        <DialogContent className="max-w-2xl" dir="rtl">
          <DialogHeader><DialogTitle>شكوى {openRow ? ref(openRow) : ""}</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2 text-sm font-bold">
              <div>النوع: {TYPE_LABEL[openRow?.type] || "—"}</div>
              <div>الحالة: {STATUS_LABEL[openRow?.status] || openRow?.status}</div>
              <div>الجلسة: {openRow?.requestId || openRow?.sessionId || "—"}</div>
              <div>مقدّم الشكوى: {openRow?.uid || openRow?.complaintBy || "—"}</div>
            </div>
            <div className="bg-zinc-50 rounded-2xl p-4 text-sm font-bold whitespace-pre-wrap">{openRow?.text}</div>
            <div className="flex flex-wrap gap-3">
              <Button variant="outline" onClick={() => openRecording(openRow)}>شاهد التسجيل</Button>
              <span className="text-xs font-bold text-zinc-400 self-center">الرابط صالح 15 دقيقة وبيتسجل سبب فتحه</span>
            </div>
            {openRow?.status === "open" && (
              <>
                {openRow?.type && (
                  <div className="flex gap-2">
                    <Button variant={outcome === "breach" ? "default" : "outline"} onClick={() => setOutcome("breach")}>مخالفة</Button>
                    <Button variant={outcome === "proper" ? "default" : "outline"} onClick={() => setOutcome("proper")}>لا مخالفة</Button>
                  </div>
                )}
                <Input placeholder="سبب القرار (إجباري)" value={reason} onChange={(e) => setReason(e.target.value)} />
                {openRow?.type && <Textarea placeholder="مرجع الدليل (إجباري)" value={evidenceRef} onChange={(e) => setEvidenceRef(e.target.value)} />}
                <Button className="w-full font-black" disabled={busy} onClick={decide}>{busy ? "جارٍ التسجيل…" : openRow?.type ? "سجّل القرار" : "أنهِ الرد"}</Button>
              </>
            )}
          </div>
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
