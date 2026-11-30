"use client";

import { useEffect, useRef, useState } from "react";
import { Award, Download, Loader2, Pencil, Search, ShieldOff, ShieldCheck, ImagePlus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { initializeFirebase } from "@/firebase";
import { downloadCertificatePdf, certDate } from "@/lib/certificate";
import { useToast } from "@/hooks/use-toast";

const call = async (name: string, data: any): Promise<any> => {
  const { firebaseApp } = initializeFirebase();
  const r: any = await httpsCallable(getFunctions(firebaseApp, "us-central1"), name)(data);
  return r.data;
};

/** يصغّر الصورة ويحوّلها لـ data URL (PNG للشفافية) عشان تتخزن مع الشهادة بدون رفع خارجي. */
const fileToDataUrl = (file: File, maxSide: number): Promise<string> =>
  new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const r = Math.min(1, maxSide / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(img.width * r)); c.height = Math.max(1, Math.round(img.height * r));
      c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      let out = c.toDataURL("image/png");
      if (out.length > 300000) out = c.toDataURL("image/webp", 0.85);
      if (out.length > 300000) return reject(new Error("الصورة كبيرة، استخدم صورة أصغر"));
      resolve(out);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("تعذر قراءة الصورة")); };
    img.src = url;
  });

const toInputDate = (ms?: number | null) => (ms ? new Date(Number(ms)).toISOString().slice(0, 10) : "");
const fromInputDate = (v: string, fallback?: number | null) => (v ? new Date(v + "T12:00:00Z").getTime() : fallback ?? undefined);

function ImagePicker({ label, value, onChange, maxSide }: { label: string; value: string; onChange: (v: string) => void; maxSide: number }) {
  const ref = useRef<HTMLInputElement>(null);
  const { toast } = useToast();
  return (
    <div className="space-y-2">
      <Label className="font-black">{label}</Label>
      <div className="flex items-center gap-3">
        <div className="h-20 w-32 rounded-xl border-2 border-dashed flex items-center justify-center bg-muted/30 overflow-hidden">
          {value ? <img src={value} alt="" className="max-h-full max-w-full object-contain" /> : <span className="text-xs text-muted-foreground font-bold">لا يوجد</span>}
        </div>
        <input ref={ref} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={async (e) => {
          const f = e.target.files?.[0]; e.target.value = "";
          if (!f) return;
          try { onChange(await fileToDataUrl(f, maxSide)); } catch (err: any) { toast({ variant: "destructive", title: err?.message || "تعذر رفع الصورة" }); }
        }} />
        <Button type="button" variant="outline" size="sm" className="gap-1" onClick={() => ref.current?.click()}><ImagePlus size={14} /> رفع</Button>
        {value && <Button type="button" variant="ghost" size="sm" className="gap-1 text-destructive" onClick={() => onChange("")}><Trash2 size={14} /> إزالة</Button>}
      </div>
    </div>
  );
}

export default function AdminCertificatesPage() {
  const { toast } = useToast();
  const [q, setQ] = useState("");
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [settings, setSettings] = useState({ sealUrl: "", signatureUrl: "" });
  const [savingSettings, setSavingSettings] = useState(false);
  const [editing, setEditing] = useState<any | null>(null);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const load = async (query: string) => {
    setLoading(true);
    try {
      const r = await call("adminListCertificates", { q: query });
      setItems(r.items || []);
      if (r.settings) setSettings(r.settings);
    } catch (e: any) { toast({ variant: "destructive", title: "تعذر تحميل الشهادات", description: e?.message }); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(""); /* eslint-disable-next-line */ }, []);

  const saveSettings = async () => {
    setSavingSettings(true);
    try { await call("adminSetCertificateSettings", settings); toast({ title: "تم حفظ ختم وإمضاء الشهادات" }); }
    catch (e: any) { toast({ variant: "destructive", title: "تعذر الحفظ", description: e?.message }); }
    finally { setSavingSettings(false); }
  };

  const saveEdit = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      const e = editing;
      await call("adminUpdateCertificate", {
        certNo: e.certNo,
        fields: {
          learnerName: e.learnerName, learnerId: e.learnerId, courseTitle: e.courseTitle, instructorName: e.instructorName,
          description: e.description, days: Number(e.days), hours: Number(e.hours),
          issuedAtMs: fromInputDate(e._issued, e.issuedAtMs), startedAtMs: fromInputDate(e._started, e.startedAtMs), completedAtMs: fromInputDate(e._completed, e.completedAtMs),
          signatureUrl: e.rawSignatureUrl || "", sealUrl: e.rawSealUrl || "", revoked: e.revoked === true,
        },
      });
      toast({ title: "تم حفظ التعديلات" });
      setEditing(null);
      await load(q);
    } catch (err: any) { toast({ variant: "destructive", title: "تعذر الحفظ", description: err?.message }); }
    finally { setSaving(false); }
  };

  const toggleRevoke = async (c: any) => {
    if (!confirm(c.revoked ? "إلغاء إبطال الشهادة؟" : "إبطال الشهادة؟ هتظهر في صفحة التحقق كملغاة.")) return;
    setBusy(c.certNo);
    try { await call("adminUpdateCertificate", { certNo: c.certNo, fields: { revoked: !c.revoked } }); await load(q); }
    catch (e: any) { toast({ variant: "destructive", title: "تعذر التنفيذ", description: e?.message }); }
    finally { setBusy(null); }
  };

  const download = async (c: any) => {
    setBusy("dl" + c.certNo);
    try { await downloadCertificatePdf(c); }
    catch (e: any) { toast({ variant: "destructive", title: "تعذر إنشاء الـ PDF", description: e?.message }); }
    finally { setBusy(null); }
  };

  const openEdit = (c: any) => setEditing({ ...c, _issued: toInputDate(c.issuedAtMs), _started: toInputDate(c.startedAtMs), _completed: toInputDate(c.completedAtMs) });
  const set = (k: string, v: any) => setEditing((p: any) => ({ ...p, [k]: v }));

  return (
    <div className="p-6 md:p-10 max-w-5xl mx-auto space-y-8" dir="rtl">
      <div className="border-r-8 border-primary pr-6">
        <h1 className="text-3xl font-black flex items-center gap-2"><Award /> الشهادات</h1>
        <p className="text-sm font-bold text-muted-foreground">كل الشهادات الصادرة، مع بحث وتعديل وختم وإمضاء المنصة.</p>
      </div>

      <Card className="rounded-3xl border-2"><CardContent className="p-6 space-y-4">
        <h2 className="font-black text-lg">ختم وإمضاء المنصة (يظهر على كل الشهادات)</h2>
        <p className="text-xs text-muted-foreground font-bold">الختم يستبدل الختم المرسوم. الإمضاء الافتراضي يظهر لو الشهادة مالهاش إمضاء مفهم خاص. الأفضل PNG بخلفية شفافة.</p>
        <div className="grid md:grid-cols-2 gap-6">
          <ImagePicker label="ختم المنصة" value={settings.sealUrl} onChange={(v) => setSettings((s) => ({ ...s, sealUrl: v }))} maxSide={500} />
          <ImagePicker label="الإمضاء الافتراضي" value={settings.signatureUrl} onChange={(v) => setSettings((s) => ({ ...s, signatureUrl: v }))} maxSide={700} />
        </div>
        <Button onClick={saveSettings} disabled={savingSettings} className="font-black">{savingSettings ? <Loader2 className="animate-spin" size={16} /> : "حفظ"}</Button>
      </CardContent></Card>

      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); load(q.trim()); }}>
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="بحث: الإيميل، رقم الحساب، الهاتف، رقم الشهادة، أو الاسم" className="h-12 rounded-xl border-2" />
        <Button type="submit" className="h-12 px-6 font-black gap-2" disabled={loading}>{loading ? <Loader2 className="animate-spin" size={16} /> : <Search size={16} />} بحث</Button>
      </form>

      <div className="space-y-3">
        {!loading && !items.length && <p className="text-center text-muted-foreground font-bold py-10">لا توجد شهادات مطابقة.</p>}
        {items.map((c) => (
          <Card key={c.certNo} className="rounded-2xl border-2"><CardContent className="p-4 flex flex-col md:flex-row md:items-center gap-3 justify-between">
            <div className="space-y-1 text-right">
              <div className="flex items-center gap-2 flex-wrap">
                <p className="font-black">{c.learnerName}</p>
                <Badge variant={c.revoked ? "destructive" : "secondary"}>{c.revoked ? "ملغاة" : "سارية"}</Badge>
              </div>
              <p className="text-sm font-bold">{c.courseTitle}</p>
              <p className="text-xs text-muted-foreground font-bold" dir="ltr">{c.certNo} · {certDate(c.issuedAtMs)}</p>
              <p className="text-xs text-muted-foreground font-bold" dir="ltr">ID {c.learnerId || c.publicId || "-"} · {c.email || "no email"} · {c.phone || "no phone"}</p>
            </div>
            <div className="flex gap-2 flex-wrap">
              <Button size="sm" variant="outline" className="gap-1" onClick={() => openEdit(c)}><Pencil size={14} /> تعديل</Button>
              <Button size="sm" variant="outline" className="gap-1" disabled={busy === "dl" + c.certNo} onClick={() => download(c)}>{busy === "dl" + c.certNo ? <Loader2 className="animate-spin" size={14} /> : <Download size={14} />} PDF</Button>
              <Button size="sm" variant="ghost" className="gap-1" disabled={busy === c.certNo} onClick={() => toggleRevoke(c)}>{c.revoked ? <ShieldCheck size={14} /> : <ShieldOff size={14} />}{c.revoked ? "تفعيل" : "إبطال"}</Button>
            </div>
          </CardContent></Card>
        ))}
      </div>

      <Dialog open={!!editing} onOpenChange={(o) => { if (!o) setEditing(null); }}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto" dir="rtl">
          <DialogHeader><DialogTitle className="font-black">تعديل الشهادة {editing?.certNo}</DialogTitle></DialogHeader>
          {editing && (
            <div className="space-y-4">
              <div className="grid md:grid-cols-2 gap-4">
                <div className="space-y-1"><Label>اسم الطالب</Label><Input value={editing.learnerName || ""} onChange={(e) => set("learnerName", e.target.value)} /></div>
                <div className="space-y-1"><Label>رقم الحساب (يظهر على الشهادة)</Label><Input dir="ltr" value={editing.learnerId || ""} onChange={(e) => set("learnerId", e.target.value)} /></div>
                <div className="space-y-1"><Label>اسم الكورس</Label><Input value={editing.courseTitle || ""} onChange={(e) => set("courseTitle", e.target.value)} /></div>
                <div className="space-y-1"><Label>اسم المفهم</Label><Input value={editing.instructorName || ""} onChange={(e) => set("instructorName", e.target.value)} /></div>
                <div className="space-y-1"><Label>المدة بالأيام</Label><Input type="number" min={0} value={editing.days ?? ""} onChange={(e) => set("days", e.target.value)} /></div>
                <div className="space-y-1"><Label>ساعات المحتوى</Label><Input type="number" min={0} step="0.1" value={editing.hours ?? ""} onChange={(e) => set("hours", e.target.value)} /></div>
                <div className="space-y-1"><Label>تاريخ البدء</Label><Input type="date" value={editing._started} onChange={(e) => set("_started", e.target.value)} /></div>
                <div className="space-y-1"><Label>تاريخ الإتمام</Label><Input type="date" value={editing._completed} onChange={(e) => set("_completed", e.target.value)} /></div>
                <div className="space-y-1"><Label>تاريخ الإصدار</Label><Input type="date" value={editing._issued} onChange={(e) => set("_issued", e.target.value)} /></div>
              </div>
              <div className="space-y-1"><Label>وصف الكورس (حتى 220 حرف)</Label><Textarea maxLength={220} value={editing.description || ""} onChange={(e) => set("description", e.target.value)} /></div>
              <div className="grid md:grid-cols-2 gap-6">
                <ImagePicker label="إمضاء المفهم لهذه الشهادة" value={editing.rawSignatureUrl || ""} onChange={(v) => set("rawSignatureUrl", v)} maxSide={700} />
                <ImagePicker label="ختم خاص بهذه الشهادة" value={editing.rawSealUrl || ""} onChange={(v) => set("rawSealUrl", v)} maxSide={500} />
              </div>
              <p className="text-xs text-muted-foreground font-bold">لو تركت الإمضاء/الختم فاضيين هيُستخدم ختم وإمضاء المنصة الافتراضيين.</p>
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setEditing(null)}>إلغاء</Button>
            <Button onClick={saveEdit} disabled={saving} className="font-black">{saving ? <Loader2 className="animate-spin" size={16} /> : "حفظ التعديلات"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
