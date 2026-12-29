"use client";

import { useEffect, useState } from "react";
import { collection } from "firebase/firestore";
import { useFirestore, useCollection, useMemoFirebase, initializeFirebase } from "@/firebase";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ActionButton } from "@/components/ui/action-button";
import { useToast } from "@/hooks/use-toast";

/**
 * تسجيلات جلسات الاستفهام وقرارات الشكاوى — للإدارة فقط.
 * SHR-02: التسجيل يُحذف بعد 35 يومًا من ended_at. SHR-03: المشاهدة للأدمن فقط برابط 15 دقيقة وبسبب مكتوب.
 * SHR-06: قرار الشكوى (breach | proper) بسبب ودليل. SHR-31: مفيش حذف لتسجيل جلسة واحدة من هنا.
 */
export default function AdminSessionRecordings() {
  const firestore = useFirestore();
  const { toast } = useToast();
  const q = useMemoFirebase(() => (firestore ? collection(firestore, "sessionRecordings") : null), [firestore]);
  const { data } = useCollection(q);
  const qc = useMemoFirebase(() => (firestore ? collection(firestore, "sessionComplaints") : null), [firestore]);
  const { data: complaints } = useCollection(qc);
  const [diagText, setDiagText] = useState("");
  const [playUrl, setPlayUrl] = useState<string | null>(null);
  const [decideFor, setDecideFor] = useState<any | null>(null);
  const [outcome, setOutcome] = useState<"breach" | "proper">("proper");
  const [reason, setReason] = useState("");
  const [evidenceRef, setEvidenceRef] = useState("");
  const [busy, setBusy] = useState(false);

  const fns = () => getFunctions(initializeFirebase().firebaseApp, "us-central1");

  const play = async (id: string) => {
    const why = window.prompt("سبب فتح التسجيل (يُسجَّل في سجل المراجعة):", "مراجعة شكوى");
    if (!why || !why.trim()) return;
    try {
      const r: any = await httpsCallable(fns(), "getSessionRecordingUrl")({ requestId: id, reason: why.trim() });
      setPlayUrl(r.data.url);
    } catch (e: any) { toast({ variant: "destructive", title: "تعذر التشغيل", description: e?.message }); }
  };
  const checkAgora = async () => {
    try {
      const r: any = await httpsCallable(fns(), "adminAgoraRecordingCheck")({});
      const d = r.data || {};
      const lines: string[] = [];
      if (d.missingVars?.length) lines.push("متغيرات ناقصة في Vercel: " + d.missingVars.join(", "));
      if (d.project) lines.push(d.project.ok ? `✔ بيانات Agora صحيحة (المشروع: ${d.project.name})` : `✘ بيانات Agora: ${d.project.error}`);
      if (d.acquire) lines.push(d.acquire.ok ? "✔ حجز مورد تسجيل الصفحات نجح" : `✘ حجز مورد تسجيل الصفحات: ${d.acquire.error}`);
      window.alert(lines.join("\n") || "لا نتائج");
    } catch (e: any) { toast({ variant: "destructive", title: "تعذر الفحص", description: e?.message }); }
  };
  const diagBot = async () => {
    try {
      const r: any = await httpsCallable(fns(), "adminBotRecordingDiag")({});
      const out = (r.data?.rows || []).map((x: any) => `${x.id} | ${x.at ? new Date(x.at).toLocaleString("ar-EG") : "?"} | mode=${x.mode} | status=${x.status}${x.error ? " | error=" + x.error : ""}`).join("\n\n");
      setDiagText(out || "مفيش تسجيلات بوت");
    } catch (e: any) { toast({ variant: "destructive", title: "تعذر التشخيص", description: e?.message }); }
  };
  const retry = async (id: string) => {
    try {
      const r: any = await httpsCallable(fns(), "adminRetrySessionRecording")({ requestId: id });
      toast({ title: r.data?.ok ? "التسجيل جاهز" : "لم يكتمل بعد" });
    } catch (e: any) { toast({ variant: "destructive", title: "تعذر إعادة المحاولة", description: e?.message }); }
  };
  const submitDecision = async () => {
    if (!decideFor) return;
    if (!reason.trim()) { toast({ variant: "destructive", title: "اكتب سبب القرار" }); return; }
    setBusy(true);
    try {
      const r: any = await httpsCallable(fns(), "adminDecideComplaint")({ complaintId: decideFor.complaintId || decideFor.id, outcome, reason: reason.trim(), evidenceRef: evidenceRef.trim() });
      toast({ title: outcome === "breach" ? "تم البت: مخالفة — استرداد كامل" : "تم البت: لا مخالفة", description: r.data?.refundId ? `طلب استرداد: ${r.data.refundId}` : undefined });
      setDecideFor(null); setReason(""); setEvidenceRef("");
    } catch (e: any) { toast({ variant: "destructive", title: "تعذر تسجيل القرار", description: e?.message }); }
    finally { setBusy(false); }
  };

  const rows = [...(data || [])].sort((a: any, b: any) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
  const openComplaints = [...(complaints || [])].filter((c: any) => c.status === "open").sort((a: any, b: any) => Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0));
  const daysLeft = (ms: number) => Math.max(0, Math.ceil((ms - Date.now()) / 86400000));

  return (
    <div className="p-6 md:p-10 space-y-8" dir="rtl">
      <div className="border-r-8 border-blue-600 pr-6">
        <h1 className="text-3xl font-black">تسجيلات الجلسات والشكاوى</h1>
        <p className="text-muted-foreground">التسجيل للمنصة وحدها. تسجيل الاستفهام يُحذف تلقائيًا بعد 35 يومًا من انتهاء الجلسة، وتسجيلات المجموعات مش بتتحذف بمدة.</p>
      </div>
      <div className="flex flex-wrap items-start gap-4">
        <ActionButton label="افحص إعدادات التسجيل" detail="Agora + صفحة التسجيل" variant="outline" onClick={checkAgora} />
        <ActionButton label="شخّص آخر التسجيلات" detail="آخر 5 محاولات بوت" variant="outline" onClick={diagBot} />
      </div>
      {diagText && <pre dir="ltr" className="text-xs bg-muted rounded-xl p-3 whitespace-pre-wrap break-all max-h-96 overflow-auto select-all">{diagText}</pre>}

      <Card className="rounded-3xl overflow-hidden">
        <div className="px-5 pt-5 pb-2 font-black text-lg">شكاوى مفتوحة ({openComplaints.length})</div>
        <Table>
          <TableHeader><TableRow><TableHead className="text-right">المرجع</TableHead><TableHead className="text-right">النوع</TableHead><TableHead className="text-right">النص</TableHead><TableHead className="text-right">نافذة الشكوى</TableHead><TableHead className="text-right">إجراء</TableHead></TableRow></TableHeader>
          <TableBody>
            {openComplaints.length === 0 && <TableRow><TableCell colSpan={5} className="text-center py-8 font-bold opacity-50">لا شكاوى مفتوحة</TableCell></TableRow>}
            {openComplaints.map((c: any) => (
              <TableRow key={c.id}>
                <TableCell className="font-bold">{c.referenceNumber || c.id}</TableCell>
                <TableCell><Badge>{c.type === "technical" ? "عطل تقني" : c.type === "absence" ? "غياب المفهم" : "جودة"}</Badge></TableCell>
                <TableCell className="max-w-[320px] text-xs">{c.text}</TableCell>
                <TableCell className="text-xs">{daysLeft(Number(c.windowEndsAt || 0))} يوم</TableCell>
                <TableCell>
                  <ActionButton label="افتح القرار" detail="مخالفة أو لا مخالفة" size="sm" onClick={() => { setDecideFor(c); setOutcome("proper"); }} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>

      <Card className="rounded-3xl overflow-hidden">
        <Table>
          <TableHeader><TableRow><TableHead className="text-right">الجلسة</TableHead><TableHead className="text-right">الحالة</TableHead><TableHead className="text-right">يُحذف بعد</TableHead><TableHead className="text-right">إجراء</TableHead></TableRow></TableHeader>
          <TableBody>
            {rows.length === 0 && <TableRow><TableCell colSpan={4} className="text-center py-10 font-bold opacity-50">لا توجد تسجيلات</TableCell></TableRow>}
            {rows.map((r: any) => (
              <TableRow key={r.id}>
                <TableCell className="font-bold">{r.title || r.requestId}</TableCell>
                <TableCell>
                  {r.status === "ready" ? <Badge className="bg-green-100 text-green-700">جاهز</Badge>
                    : r.status === "failed" ? <Badge className="bg-red-100 text-red-700" title={r.error}>فشل</Badge>
                      : <Badge className="bg-yellow-100 text-yellow-700" title={r.error}>قيد المعالجة</Badge>}
                </TableCell>
                <TableCell className="text-xs">{daysLeft(Number(r.adminExpiresAt || 0))} يوم</TableCell>
                <TableCell>
                  {r.status === "ready"
                    ? <ActionButton label="شاهد التسجيل" detail="رابط صالح 15 دقيقة" size="sm" onClick={() => play(r.id)} />
                    : <ActionButton label="أعد الفحص" detail="هل وصل الملف للتخزين؟" size="sm" variant="secondary" onClick={() => retry(r.id)} />}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>

      <Dialog open={!!playUrl} onOpenChange={(o) => { if (!o) setPlayUrl(null); }}>
        <DialogContent className="max-w-3xl" dir="rtl">
          <DialogHeader><DialogTitle>تسجيل الجلسة</DialogTitle></DialogHeader>
          {playUrl && <video src={playUrl} controls controlsList="nodownload" className="w-full rounded-xl bg-black" />}
        </DialogContent>
      </Dialog>

      <Dialog open={!!decideFor} onOpenChange={(o) => { if (!o) setDecideFor(null); }}>
        <DialogContent className="max-w-xl" dir="rtl">
          <DialogHeader><DialogTitle>قرار الشكوى {decideFor?.referenceNumber || ""}</DialogTitle></DialogHeader>
          <CardContent className="space-y-4 p-0">
            <div className="text-sm font-bold">{decideFor?.text}</div>
            <div className="flex gap-2">
              <Button variant={outcome === "breach" ? "default" : "outline"} onClick={() => setOutcome("breach")}>مخالفة</Button>
              <Button variant={outcome === "proper" ? "default" : "outline"} onClick={() => setOutcome("proper")}>لا مخالفة</Button>
            </div>
            <Input placeholder="سبب القرار (إجباري)" value={reason} onChange={(e) => setReason(e.target.value)} />
            <Textarea placeholder="مرجع الدليل (تسجيل/لقطة/رقم تذكرة)" value={evidenceRef} onChange={(e) => setEvidenceRef(e.target.value)} />
            <p className="text-xs text-muted-foreground">
              {outcome === "breach"
                ? "المخالفة: استرداد كامل بنفس وسيلة الدفع، وحصة المفهم تتحول صفر."
                : "لا مخالفة: حصة المفهم تتحرر مستحقة، والمستفهم ما يتغيرش."}
            </p>
            <Button className="w-full font-black" disabled={busy} onClick={submitDecision}>{busy ? "جارٍ التسجيل…" : "سجّل القرار"}</Button>
          </CardContent>
        </DialogContent>
      </Dialog>
    </div>
  );
}
