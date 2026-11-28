"use client";

import { useEffect, useState } from "react";
import { collection } from "firebase/firestore";
import { useFirestore, useCollection, useMemoFirebase, initializeFirebase } from "@/firebase";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";

/** تسجيلات جلسات الاستفهام (للإدارة فقط): مشاهدة، وإنهاء الرد على الشكوى. تُحذف تلقائيًا بعد يومين (14 يومًا بحد أقصى لو فيه شكوى). */
export default function AdminSessionRecordings() {
  const firestore = useFirestore();
  const { toast } = useToast();
  const q = useMemoFirebase(() => (firestore ? collection(firestore, "sessionRecordings") : null), [firestore]);
  const { data } = useCollection(q);
  const [diagText, setDiagText] = useState("");
  const [playUrl, setPlayUrl] = useState<string | null>(null);

  const fns = () => getFunctions(initializeFirebase().firebaseApp, "us-central1");

  const play = async (id: string) => {
    const reason = window.prompt("سبب فتح التسجيل (يُسجَّل في سجل المراجعة):", "مراجعة شكوى");
    if (!reason || !reason.trim()) return;
    try {
      const r: any = await httpsCallable(fns(), "getSessionRecordingUrl")({ requestId: id, reason: reason.trim() });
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
      if (d.page) lines.push(d.page.ok ? "✔ صفحة recorder.html تفتح (200)" : `✘ صفحة التسجيل: HTTP ${d.page.status || "?"}${d.page.location ? " ← إعادة توجيه إلى " + d.page.location : ""} ${d.page.error || ""}`);
      const bad = lines.some((l) => l.startsWith("✘") || l.startsWith("متغيرات"));
      window.alert(lines.join("\n") || "لا نتائج");
      toast({ variant: bad ? "destructive" : "default", title: bad ? "فيه مشكلة في إعدادات التسجيل" : "إعدادات التسجيل سليمة" });
    } catch (e: any) { toast({ variant: "destructive", title: "تعذر الفحص", description: e?.message }); }
  };
  const diagBot = async () => {
    try {
      const r: any = await httpsCallable(fns(), "adminBotRecordingDiag")({});
      const out = (r.data?.rows || []).map((x: any) => `${x.id} | ${x.at ? new Date(x.at).toLocaleString("ar-EG") : "?"} | mode=${x.mode} | status=${x.status}${x.webError ? " | webError=" + x.webError : ""}${x.error ? " | error=" + x.error : ""}\n${(x.pageDiag || []).join("\n") || "(مفيش pageDiag)"}`).join("\n\n");
      setDiagText(out || "مفيش تسجيلات بوت");
    } catch (e: any) { toast({ variant: "destructive", title: "تعذر التشخيص", description: e?.message }); }
  };
  const [recMode, setRecMode] = useState<string>("");
  const loadMode = async () => { try { const r: any = await httpsCallable(fns(), "adminSetBotRecordingMode")({}); setRecMode(r.data?.mode || "web"); } catch (_) {} };
  const setMode = async (mode: string) => { try { const r: any = await httpsCallable(fns(), "adminSetBotRecordingMode")({ mode }); setRecMode(r.data?.mode); toast({ title: mode === "mix" ? "التسجيل بقى mix (صوت + فيديو)" : "التسجيل بقى صفحة التسجيل" }); } catch (e: any) { toast({ variant: "destructive", title: "فشل", description: e?.message }); } };
  useEffect(() => { loadMode(); }, []);
  const retry = async (id: string) => {
    try {
      const r: any = await httpsCallable(fns(), "adminRetrySessionRecording")({ requestId: id });
      toast({ title: r.data?.ok ? "التسجيل جاهز" : "لم يكتمل بعد", description: r.data?.ok ? undefined : "الملف غير موجود في التخزين حتى الآن." });
    } catch (e: any) { toast({ variant: "destructive", title: "تعذر إعادة المحاولة", description: e?.message }); }
  };
  const resolve = async (id: string) => {
    try {
      await httpsCallable(fns(), "adminResolveSessionComplaint")({ requestId: id });
      toast({ title: "تم إنهاء الرد على الشكوى", description: "سيُحذف التسجيل خلال يوم." });
    } catch (e: any) { toast({ variant: "destructive", title: "خطأ", description: e?.message }); }
  };

  const rows = [...(data || [])].sort((a: any, b: any) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
  const left = (ms: number) => { const h = Math.max(0, Math.round((ms - Date.now()) / 3600000)); return h >= 24 ? `${Math.round(h / 24)} يوم` : `${h} ساعة`; };

  return (
    <div className="p-6 md:p-10 space-y-8" dir="rtl">
      <div className="border-r-8 border-blue-600 pr-6">
        <h1 className="text-3xl font-black">تسجيلات جلسات الاستفهام</h1>
        <p className="text-muted-foreground">يُسجَّل من جهاز المُفهم ويُرفع إلى R2. يُحفظ للإدارة فقط ويُحذف تلقائيًا بعد يومين، أو 14 يومًا كحد أقصى لو قُدّمت شكوى ولم ننهِ الرد عليها.</p>
      </div>
      <Button variant="outline" onClick={checkAgora} className="font-black">فحص إعدادات التسجيل (Agora + صفحة التسجيل)</Button>
      <Button variant="outline" onClick={diagBot} className="font-black mr-2">تشخيص آخر تسجيلات البوت</Button>
      <div className="flex flex-wrap items-center gap-2 text-sm" dir="rtl"><span className="font-bold">وضع تسجيل البوت:</span><Button size="sm" variant={recMode === "mix" ? "default" : "outline"} onClick={() => setMode("mix")}>mix (صوت + فيديو القناة)</Button><Button size="sm" variant={recMode === "web" ? "default" : "outline"} onClick={() => setMode("web")}>صفحة التسجيل (سبورة وملفات)</Button><span className="text-xs text-muted-foreground">لو الشاشة سودة جرّب mix.</span></div>
      {diagText && <Button size="sm" variant="outline" className="font-black" onClick={async () => { try { await navigator.clipboard.writeText(diagText); } catch (_) { const t = document.createElement("textarea"); t.value = diagText; document.body.appendChild(t); t.select(); document.execCommand("copy"); t.remove(); } toast({ title: "تم نسخ التشخيص" }); }}>نسخ التشخيص</Button>}
      {diagText && <pre dir="ltr" className="text-xs bg-muted rounded-xl p-3 whitespace-pre-wrap break-all max-h-96 overflow-auto select-all">{diagText}</pre>}
      <Card className="rounded-3xl overflow-hidden">
        <Table>
          <TableHeader><TableRow><TableHead className="text-right">الجلسة</TableHead><TableHead className="text-right">الحالة</TableHead><TableHead className="text-right">يُحذف بعد</TableHead><TableHead className="text-right">حفظ عند المستفهم</TableHead><TableHead className="text-right">إجراء</TableHead></TableRow></TableHeader>
          <TableBody>
            {rows.length === 0 && <TableRow><TableCell colSpan={5} className="text-center py-10 font-bold opacity-50">لا توجد تسجيلات</TableCell></TableRow>}
            {rows.map((r: any) => (
              <TableRow key={r.id}>
                <TableCell className="font-bold">{r.title || r.requestId}{r.complaint && r.complaintText && <span className="block text-xs font-bold text-red-600 mt-1">شكوى: {r.complaintText}</span>}</TableCell>
                <TableCell>
                  {r.status === "ready" ? <Badge className="bg-green-100 text-green-700">جاهز</Badge> : r.status === "processing" ? <Badge className="bg-yellow-100 text-yellow-700" title={r.error}>قيد المعالجة</Badge> : <Badge className="bg-red-100 text-red-700" title={r.error}>فشل</Badge>}
                  {r.status !== "ready" && r.error && (
                    <span className="block text-[11px] text-zinc-500 mt-1 break-all">{r.error}
                      <button type="button" className="mr-2 underline text-primary font-bold" onClick={() => { navigator.clipboard?.writeText(String(r.error)); toast({ title: "تم نسخ الخطأ" }); }}>نسخ الخطأ</button>
                    </span>
                  )}
                  {r.complaint && <Badge className="mr-2 bg-orange-100 text-orange-700">شكوى مفتوحة</Badge>}
                </TableCell>
                <TableCell>{left(Number(r.adminExpiresAt || 0))}</TableCell>
                <TableCell>{r.studentSaveDays ? `${r.studentSaveDays} يوم` : "لا"}</TableCell>
                <TableCell className="space-x-2 space-x-reverse">
                  {r.status === "ready" && <Button size="sm" onClick={() => play(r.id)}>مشاهدة</Button>}
                  {r.status !== "ready" && <Button size="sm" variant="secondary" onClick={() => retry(r.id)}>إعادة المحاولة</Button>}
                  {r.complaint && <Button size="sm" variant="outline" onClick={() => resolve(r.id)}>تم الرد على الشكوى</Button>}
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
    </div>
  );
}
