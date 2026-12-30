"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { initializeFirebase } from "@/firebase";
import { FileText, ListChecks, Loader2, Lock, Plus, Trash2, Upload, CheckCircle2, Download, Captions } from "lucide-react";

type Lesson = { id: string; title: string; order?: number };
type Question = { type: "mcq" | "essay"; text: string; points: number; options?: string[]; correct?: number };
type QuizState = {
  attemptsUsed: number; attemptsAllowed: number; remainingAttempts: number; bestPercent: number | null;
  passed: boolean; passedAttempt: number | null; lockedUntilMs: number | null; canAttempt: boolean;
};
type Quiz = {
  id: string; title: string; placement: "mid" | "final"; afterLessonId?: string | null; passPercent: number;
  attemptsAllowed: number; lockDays: number; questionCount: number; hasEssay?: boolean; questions?: Question[];
  state?: QuizState; learners?: number; passed?: number; attempts?: number;
};
type CourseFile = { id: string; title: string; size: number; contentType: string; createdAtMs?: number | null };

const dateAr = (ms?: number | null) => (ms ? new Date(ms).toLocaleDateString("ar-EG", { dateStyle: "medium", timeZone: "Africa/Cairo" }) : "—");
const sizeAr = (b: number) => {
  const n = Number(b || 0);
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} كيلو`;
  return `${(n / (1024 * 1024)).toFixed(1)} ميجا`;
};

async function call<T = any>(name: string, data: Record<string, any> = {}): Promise<T> {
  const { firebaseApp } = initializeFirebase();
  const res: any = await httpsCallable(getFunctions(firebaseApp, "us-central1"), name)(data);
  return res.data as T;
}

const emptyQuestion = (): Question => ({ type: "mcq", text: "", points: 1, options: ["", ""], correct: 0 });

export function CourseExtrasPanel({ courseId, lessons, canEdit }: { courseId: string; lessons: Lesson[]; canEdit: boolean }) {
  const { toast } = useToast();
  const [tab, setTab] = useState("quizzes");
  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  const [files, setFiles] = useState<CourseFile[]>([]);
  const [canDownload, setCanDownload] = useState(canEdit);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);

  const [quizOpen, setQuizOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [placement, setPlacement] = useState<"mid" | "final">("mid");
  const [afterLessonId, setAfterLessonId] = useState("");
  const [passPercent, setPassPercent] = useState(60);
  const [attemptsAllowed, setAttemptsAllowed] = useState(3);
  const [lockDays, setLockDays] = useState(7);
  const [questions, setQuestions] = useState<Question[]>([emptyQuestion()]);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const vttRef = useRef<HTMLInputElement>(null);
  const [captionLessonId, setCaptionLessonId] = useState("");

  const load = useCallback(async () => {
    try {
      const [q, f] = await Promise.all([
        canEdit ? call<{ items: Quiz[] }>("listCourseQuizzes", { courseId }) : call<{ items: Quiz[] }>("getCourseQuizzes", { courseId }),
        call<{ items: CourseFile[]; canDownload: boolean }>("listCourseFiles", { courseId }),
      ]);
      setQuizzes(q.items || []);
      setFiles(f.items || []);
      setCanDownload(!!f.canDownload);
    } catch (e: any) {
      if (canEdit) toast({ variant: "destructive", title: "تعذر تحميل محتوى الكورس", description: e?.message });
    } finally { setLoading(false); }
  }, [courseId, canEdit, toast]);

  useEffect(() => { void load(); }, [load]);

  const resetForm = () => {
    setEditingId(null); setTitle(""); setPlacement("mid"); setAfterLessonId(lessons[0]?.id || "");
    setPassPercent(60); setAttemptsAllowed(3); setLockDays(7); setQuestions([emptyQuestion()]);
  };

  const openCreate = () => { resetForm(); setQuizOpen(true); };

  const openEdit = (q: Quiz) => {
    setEditingId(q.id); setTitle(q.title); setPlacement(q.placement); setAfterLessonId(q.afterLessonId || lessons[0]?.id || "");
    setPassPercent(q.passPercent); setAttemptsAllowed(q.attemptsAllowed); setLockDays(q.lockDays);
    setQuestions((q.questions || []).map((x) => ({ type: x.type, text: x.text, points: x.points, options: x.options || ["", ""], correct: x.correct || 0 })));
    setQuizOpen(true);
  };

  const saveQuiz = async () => {
    if (!title.trim()) return toast({ variant: "destructive", title: "اكتب عنوان الاختبار" });
    if (placement === "mid" && !afterLessonId) return toast({ variant: "destructive", title: "اختار الدرس اللي يظهر بعده الاختبار" });
    for (const [i, q] of questions.entries()) {
      if (!q.text.trim()) return toast({ variant: "destructive", title: `السؤال ${i + 1} فاضي` });
      if (q.type === "mcq") {
        const opts = (q.options || []).map((o) => o.trim()).filter(Boolean);
        if (opts.length < 2) return toast({ variant: "destructive", title: `السؤال ${i + 1}: لازم اختيارين على الأقل` });
        if (Number(q.correct) >= opts.length) return toast({ variant: "destructive", title: `السؤال ${i + 1}: حدد الإجابة الصحيحة` });
      }
    }
    setSaving(true);
    try {
      const payload: any = {
        courseId, title: title.trim(), passPercent, attemptsAllowed, lockDays,
        questions: questions.map((q) => q.type === "mcq"
          ? { type: "mcq", text: q.text.trim(), points: q.points, options: (q.options || []).map((o) => o.trim()).filter(Boolean), correct: Number(q.correct) }
          : { type: "essay", text: q.text.trim(), points: q.points }),
      };
      if (editingId) await call("updateCourseQuiz", { ...payload, quizId: editingId });
      else await call("createCourseQuiz", { ...payload, placement, afterLessonId: placement === "mid" ? afterLessonId : null });
      toast({ title: editingId ? "تم تحديث الاختبار" : "تم إنشاء الاختبار" });
      setQuizOpen(false); resetForm(); await load();
    } catch (e: any) {
      toast({ variant: "destructive", title: "تعذر حفظ الاختبار", description: e?.message });
    } finally { setSaving(false); }
  };

  const removeQuiz = async (q: Quiz) => {
    if (!window.confirm(`حذف اختبار «${q.title}» وكل محاولات الطلاب فيه؟`)) return;
    setBusy(q.id);
    try { await call("deleteCourseQuiz", { courseId, quizId: q.id }); toast({ title: "تم حذف الاختبار" }); await load(); }
    catch (e: any) { toast({ variant: "destructive", title: "تعذر الحذف", description: e?.message }); }
    finally { setBusy(null); }
  };

  const uploadFile = async (file: File) => {
    if (file.type !== "application/pdf") return toast({ variant: "destructive", title: "الملفات المسموحة PDF فقط" });
    setBusy("upload"); setProgress(0);
    try {
      const signed = await call<{ url: string; key: string }>("createCourseFileUploadUrl", {
        courseId, fileName: file.name, contentType: "application/pdf", size: file.size,
      });
      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("PUT", signed.url);
        xhr.setRequestHeader("Content-Type", "application/pdf");
        xhr.upload.onprogress = (ev) => { if (ev.lengthComputable) setProgress(Math.round((ev.loaded / ev.total) * 100)); };
        xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`فشل الرفع (${xhr.status})`)));
        xhr.onerror = () => reject(new Error("تعذر الرفع إلى التخزين"));
        xhr.send(file);
      });
      await call("registerCourseFile", { courseId, key: signed.key, title: file.name.replace(/\.pdf$/i, ""), size: file.size, contentType: "application/pdf" });
      toast({ title: "تم رفع الملف" });
      await load();
    } catch (e: any) {
      toast({ variant: "destructive", title: "تعذر رفع الملف", description: e?.message });
    } finally { setBusy(null); setProgress(0); if (fileRef.current) fileRef.current.value = ""; }
  };

  const removeFile = async (f: CourseFile) => {
    if (!window.confirm(`حذف ملف «${f.title}»؟`)) return;
    setBusy(f.id);
    try { await call("deleteCourseFile", { courseId, fileId: f.id }); toast({ title: "تم حذف الملف" }); await load(); }
    catch (e: any) { toast({ variant: "destructive", title: "تعذر الحذف", description: e?.message }); }
    finally { setBusy(null); }
  };

  const download = async (f: CourseFile) => {
    setBusy(f.id);
    try {
      const r = await call<{ url: string }>("getCourseFileUrl", { courseId, fileId: f.id });
      window.open(r.url, "_blank", "noopener");
    } catch (e: any) {
      toast({ variant: "destructive", title: "تعذر فتح الملف", description: e?.message });
    } finally { setBusy(null); }
  };

  const uploadVtt = async (file: File) => {
    if (!captionLessonId) return toast({ variant: "destructive", title: "اختار الدرس الأول" });
    setBusy("vtt");
    try {
      const vtt = await file.text();
      await call("setLessonCaptions", { courseId, lessonId: captionLessonId, vtt });
      toast({ title: "تم حفظ الترجمة", description: "الترجمة هتظهر في مشغل الفيديو (لو مش ظاهرة افتح الصفحة تاني)." });
    } catch (e: any) {
      toast({ variant: "destructive", title: "تعذر حفظ الترجمة", description: e?.message });
    } finally { setBusy(null); if (vttRef.current) vttRef.current.value = ""; }
  };

  const removeVtt = async () => {
    if (!captionLessonId) return;
    setBusy("vtt-del");
    try { await call("removeLessonCaptions", { courseId, lessonId: captionLessonId }); toast({ title: "تم حذف الترجمة" }); }
    catch (e: any) { toast({ variant: "destructive", title: "تعذر الحذف", description: e?.message }); }
    finally { setBusy(null); }
  };

  if (loading) return null;
  if (!canEdit && !quizzes.length && !files.length) return null;

  const quizStateBadge = (q: Quiz) => {
    if (canEdit) return <Badge variant="outline" className="font-bold">{q.learners || 0} طالب · {q.passed || 0} ناجح</Badge>;
    const st = q.state;
    if (!st) return null;
    if (st.passed) return <Badge className="bg-emerald-100 text-emerald-700 border-none font-bold gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> نجحت · {st.bestPercent}%</Badge>;
    if (st.lockedUntilMs) return <Badge className="bg-amber-100 text-amber-800 border-none font-bold gap-1"><Lock className="w-3.5 h-3.5" /> مقفول لحد {dateAr(st.lockedUntilMs)}</Badge>;
    return <Badge variant="outline" className="font-bold">{st.remainingAttempts} محاولة متبقية</Badge>;
  };

  return (
    <Card className="rounded-3xl border-2 bg-white shadow-sm" dir="rtl">
      <CardContent className="p-5 space-y-4">
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="grid grid-cols-3 w-full">
            <TabsTrigger value="quizzes" className="font-black gap-2"><ListChecks className="w-4 h-4" /> الاختبارات ({quizzes.length})</TabsTrigger>
            <TabsTrigger value="files" className="font-black gap-2"><FileText className="w-4 h-4" /> ملفات PDF ({files.length})</TabsTrigger>
            <TabsTrigger value="captions" className="font-black gap-2"><Captions className="w-4 h-4" /> الترجمة</TabsTrigger>
          </TabsList>

          <TabsContent value="quizzes" className="space-y-3 pt-4">
            {canEdit && (
              <Button onClick={openCreate} className="w-full font-black rounded-xl h-10 gap-2"><Plus className="w-4 h-4" /> إضافة اختبار</Button>
            )}
            {!quizzes.length && <p className="text-xs font-bold text-zinc-500 text-center py-3">مفيش اختبارات في الكورس.</p>}
            {quizzes.map((q) => (
              <div key={q.id} className="rounded-2xl border p-3.5 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="text-right space-y-1">
                    <p className="font-black text-sm flex items-center gap-1.5">
                      {q.title}
                      <Badge className={`${q.placement === "final" ? "bg-primary/10 text-primary" : "bg-zinc-100 text-zinc-700"} border-none text-[10px] font-black`}>
                        {q.placement === "final" ? "نهائي" : "نصفي"}
                      </Badge>
                    </p>
                    <p className="text-[11px] font-bold text-zinc-500">
                      {q.questionCount} سؤال · نجاح {q.passPercent}% · {q.attemptsAllowed} محاولات · قفل {q.lockDays} يوم
                      {q.placement === "mid" && q.afterLessonId ? ` · بعد: ${lessons.find((l) => l.id === q.afterLessonId)?.title || "درس"}` : ""}
                    </p>
                  </div>
                  {quizStateBadge(q)}
                </div>
                {canEdit && (
                  <div className="flex gap-2 pt-1">
                    <Button size="sm" variant="outline" className="rounded-lg font-bold text-xs h-8" onClick={() => openEdit(q)}>تعديل</Button>
                    <Button size="sm" variant="outline" className="rounded-lg font-bold text-xs h-8 text-red-600" disabled={busy === q.id} onClick={() => removeQuiz(q)}>
                      {busy === q.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                    </Button>
                  </div>
                )}
                {!canEdit && q.placement === "final" && !q.state?.passed && (
                  <p className="text-[11px] font-bold text-primary bg-primary/5 rounded-lg p-2">الاختبار النهائي متاح في التطبيق. لازم تنجح بنسبة {q.passPercent}% عشان الشهادة تصدر.</p>
                )}
              </div>
            ))}
          </TabsContent>

          <TabsContent value="files" className="space-y-3 pt-4">
            {canEdit && (
              <>
                <input ref={fileRef} type="file" accept="application/pdf" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadFile(f); }} />
                <Button onClick={() => fileRef.current?.click()} disabled={busy === "upload"} className="w-full font-black rounded-xl h-10 gap-2">
                  {busy === "upload" ? <><Loader2 className="w-4 h-4 animate-spin" /> جاري الرفع {progress}%</> : <><Upload className="w-4 h-4" /> رفع ملف PDF</>}
                </Button>
              </>
            )}
            {!files.length && <p className="text-xs font-bold text-zinc-500 text-center py-3">مفيش ملفات في الكورس.</p>}
            {files.map((f) => (
              <div key={f.id} className="flex items-center justify-between gap-2 rounded-2xl border p-3">
                <div className="text-right">
                  <p className="font-black text-sm">{f.title}</p>
                  <p className="text-[11px] font-bold text-zinc-500">PDF · {sizeAr(f.size)}</p>
                </div>
                <div className="flex gap-2 shrink-0">
                  {canDownload && (
                    <Button size="sm" variant="outline" className="rounded-lg font-bold text-xs h-8 gap-1" disabled={busy === f.id} onClick={() => download(f)}>
                      {busy === f.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />} فتح
                    </Button>
                  )}
                  {canEdit && (
                    <Button size="sm" variant="outline" className="rounded-lg h-8 text-red-600" disabled={busy === f.id} onClick={() => removeFile(f)}>
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </TabsContent>

          <TabsContent value="captions" className="space-y-3 pt-4">
            {canEdit ? (
              <>
                <p className="text-xs font-bold text-zinc-500 leading-relaxed">
                  الترجمة ملف نصي بصيغة WebVTT (امتداد .vtt). ارفعه لأي درس وهيظهر زر الترجمة في مشغل الفيديو.
                  التوليد التلقائي من الصوت غير مفعّل حاليًا لأنه بيكلف فلوس.
                </p>
                <select value={captionLessonId} onChange={(e) => setCaptionLessonId(e.target.value)} className="w-full h-10 rounded-xl border-2 px-3 font-bold text-sm bg-white">
                  <option value="">اختر الدرس</option>
                  {lessons.map((l) => <option key={l.id} value={l.id}>{l.title}{(l as any).captionsEnabled ? " (فيه ترجمة)" : ""}</option>)}
                </select>
                <input ref={vttRef} type="file" accept=".vtt,text/vtt" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadVtt(f); }} />
                <Button onClick={() => vttRef.current?.click()} disabled={!captionLessonId || busy === "vtt"} className="w-full font-black rounded-xl h-10 gap-2">
                  {busy === "vtt" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />} رفع ملف ترجمة VTT
                </Button>
                {(lessons as any[]).find((l) => l.id === captionLessonId)?.captionsEnabled && (
                  <Button variant="outline" onClick={removeVtt} disabled={busy === "vtt-del"} className="w-full font-black rounded-xl h-9 text-red-600 text-xs">
                    {busy === "vtt-del" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />} حذف ترجمة هذا الدرس
                  </Button>
                )}
              </>
            ) : (
              <p className="text-xs font-bold text-zinc-500 text-center py-3 leading-relaxed">الترجمة (لو متوفرة) بتظهر من زر CC في مشغل الفيديو، وأفضل تجربة كاملة في التطبيق.</p>
            )}
          </TabsContent>
        </Tabs>
      </CardContent>

      <Dialog open={quizOpen} onOpenChange={setQuizOpen}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto text-right" dir="rtl">
          <DialogHeader><DialogTitle className="font-black">{editingId ? "تعديل اختبار" : "إضافة اختبار"}</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-black">عنوان الاختبار</label>
              <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="مثال: اختبار الوحدة الأولى" className="font-bold" />
            </div>
            {!editingId && (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-black">النوع</label>
                  <select value={placement} onChange={(e) => setPlacement(e.target.value as any)} className="w-full h-10 rounded-xl border-2 px-3 font-bold text-sm bg-white">
                    <option value="mid">نصفي (بين الفيديوهات)</option>
                    <option value="final">نهائي (قبل الشهادة)</option>
                  </select>
                </div>
                {placement === "mid" && (
                  <div className="space-y-1.5">
                    <label className="text-xs font-black">يظهر بعد الدرس</label>
                    <select value={afterLessonId} onChange={(e) => setAfterLessonId(e.target.value)} className="w-full h-10 rounded-xl border-2 px-3 font-bold text-sm bg-white">
                      <option value="">اختر الدرس</option>
                      {lessons.map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}
                    </select>
                  </div>
                )}
              </div>
            )}
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <label className="text-xs font-black">نسبة النجاح %</label>
                <Input type="number" min={1} max={100} value={passPercent} onChange={(e) => setPassPercent(Number(e.target.value))} className="font-bold" />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-black">عدد المحاولات</label>
                <Input type="number" min={1} max={10} value={attemptsAllowed} onChange={(e) => setAttemptsAllowed(Number(e.target.value))} className="font-bold" />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-black">قفل بعد الفشل (أيام)</label>
                <Input type="number" min={0} max={60} value={lockDays} onChange={(e) => setLockDays(Number(e.target.value))} className="font-bold" />
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <label className="text-xs font-black">الأسئلة ({questions.length})</label>
                <Button size="sm" variant="outline" className="rounded-lg font-bold text-xs h-8 gap-1" onClick={() => setQuestions((qs) => [...qs, emptyQuestion()])}>
                  <Plus className="w-3.5 h-3.5" /> سؤال
                </Button>
              </div>
              {questions.map((q, qi) => (
                <div key={qi} className="rounded-2xl border-2 p-3 space-y-2 bg-zinc-50/50">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-black text-zinc-500">س{qi + 1}</span>
                    <select
                      value={q.type}
                      onChange={(e) => setQuestions((qs) => qs.map((x, i) => i === qi ? { ...x, type: e.target.value as any, options: e.target.value === "mcq" ? (x.options?.length ? x.options : ["", ""]) : undefined } : x))}
                      className="h-8 rounded-lg border px-2 font-bold text-xs bg-white"
                    >
                      <option value="mcq">اختيار من متعدد</option>
                      <option value="essay">مقالي</option>
                    </select>
                    <Input type="number" min={1} max={100} value={q.points} onChange={(e) => setQuestions((qs) => qs.map((x, i) => i === qi ? { ...x, points: Number(e.target.value) } : x))} className="h-8 w-16 font-bold text-xs" />
                    <span className="text-[10px] font-bold text-zinc-500">درجة</span>
                    <Button size="sm" variant="ghost" className="ms-auto h-8 text-red-600" onClick={() => setQuestions((qs) => qs.filter((_, i) => i !== qi))}>
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                  <Textarea value={q.text} onChange={(e) => setQuestions((qs) => qs.map((x, i) => i === qi ? { ...x, text: e.target.value } : x))} placeholder="نص السؤال" className="font-bold text-sm min-h-[60px]" />
                  {q.type === "mcq" && (
                    <div className="space-y-1.5">
                      {(q.options || []).map((opt, oi) => (
                        <div key={oi} className="flex items-center gap-2">
                          <input type="radio" checked={Number(q.correct) === oi} onChange={() => setQuestions((qs) => qs.map((x, i) => i === qi ? { ...x, correct: oi } : x))} className="w-4 h-4 accent-[#1E9BD7]" />
                          <Input value={opt} onChange={(e) => setQuestions((qs) => qs.map((x, i) => i === qi ? { ...x, options: (x.options || []).map((o, j) => j === oi ? e.target.value : o) } : x))} placeholder={`الاختيار ${oi + 1}`} className="h-9 font-bold text-sm" />
                        </div>
                      ))}
                      <Button size="sm" variant="ghost" className="text-xs font-bold h-7 gap-1" onClick={() => setQuestions((qs) => qs.map((x, i) => i === qi ? { ...x, options: [...(x.options || []), ""] } : x))}>
                        <Plus className="w-3 h-3" /> اختيار
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
          <DialogFooter className="flex flex-row gap-2 justify-end pt-2">
            <Button variant="outline" className="font-black rounded-xl" onClick={() => setQuizOpen(false)}>إلغاء</Button>
            <Button className="font-black rounded-xl" disabled={saving} onClick={saveQuiz}>{saving ? <Loader2 className="w-4 h-4 animate-spin" /> : "حفظ"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
