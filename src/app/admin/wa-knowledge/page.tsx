"use client";

import React, { useCallback, useEffect, useState } from "react";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { Loader2, Trash2, Save, Plus, BookOpen } from "lucide-react";

type Item = { id: string; question: string; answer: string; keywords: string[]; enabled: boolean };
const call = async (name: string, data: any = {}) => {
  const res: any = await httpsCallable(getFunctions(), name)(data);
  return res?.data;
};

/** معرفة بوت واتساب: أسئلة وأجوبة بيجاوب منها البوت ويقترح منها أسئلة مشابهة */
export default function WaKnowledgePage() {
  const { toast } = useToast();
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const [form, setForm] = useState<Item>({ id: "", question: "", answer: "", keywords: [], enabled: true });
  const [kw, setKw] = useState("");

  const load = useCallback(async () => {
    try {
      const r = await call("adminListWaKnowledge");
      setItems(r.items || []);
      setErr("");
    } catch (e: any) {
      setErr(e?.message || "حصل خطأ");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const reset = () => { setForm({ id: "", question: "", answer: "", keywords: [], enabled: true }); setKw(""); };
  const save = async (it: Item, keywords?: string) => {
    setBusy(it.id || "new");
    try {
      await call("adminSaveWaKnowledge", { id: it.id || undefined, question: it.question, answer: it.answer, keywords: keywords ?? it.keywords.join("\n"), enabled: it.enabled });
      toast({ title: "اتحفظ" });
      reset();
      await load();
    } catch (e: any) {
      toast({ variant: "destructive", title: e?.message || "فشل الحفظ" });
    } finally { setBusy(""); }
  };
  const del = async (id: string) => {
    if (!confirm("تحذف السؤال ده؟")) return;
    setBusy(id);
    try { await call("adminDeleteWaKnowledge", { id }); await load(); } catch (e: any) { toast({ variant: "destructive", title: e?.message || "فشل الحذف" }); } finally { setBusy(""); }
  };

  if (loading) return <div className="p-10 text-center"><Loader2 className="inline animate-spin" /></div>;
  return (
    <div className="space-y-4 p-2 md:p-4" dir="rtl">
      <h1 className="flex items-center gap-2 text-xl font-bold"><BookOpen size={20} /> معرفة بوت واتساب</h1>
      <p className="text-sm text-muted-foreground">
        اكتب أسئلة وأجوبة عن المنصة. لو رسالة العميل مطابقة لسؤال هنا والبوت ملقاش عنصر جاهز، هيرد بالجواب ويقترح 5-7 أسئلة مشابهة. الذكاء الاصطناعي كمان بيستخدمها كمرجع. ما تكتبش هنا أي بيانات خاصة بأشخاص.
      </p>
      {err && <p className="text-sm text-red-600">{err}</p>}
      <Card>
        <CardHeader><CardTitle className="text-base">{form.id ? "تعديل سؤال" : "إضافة سؤال"}</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <Input placeholder="السؤال (مثال: إزاي أطلب استرداد؟)" value={form.question} onChange={(e) => setForm({ ...form, question: e.target.value })} />
          <textarea className="min-h-[110px] w-full rounded-md border bg-background p-2 text-sm" placeholder="الجواب" value={form.answer} onChange={(e) => setForm({ ...form, answer: e.target.value })} />
          <Input placeholder="كلمات مفتاحية (اختياري، بفاصلة): استرداد, مستحقات, فودافون" value={kw} onChange={(e) => setKw(e.target.value)} />
          <div className="flex gap-2">
            <Button onClick={() => save(form, kw)} disabled={busy === (form.id || "new")}>
              {busy === (form.id || "new") ? <Loader2 className="animate-spin" size={16} /> : form.id ? <Save size={16} /> : <Plus size={16} />} حفظ
            </Button>
            {form.id && <Button variant="outline" onClick={reset}>إلغاء التعديل</Button>}
          </div>
        </CardContent>
      </Card>
      <div className="space-y-2">
        {items.length === 0 && <p className="text-sm text-muted-foreground">لسه مفيش أسئلة.</p>}
        {items.map((it) => (
          <Card key={it.id}>
            <CardContent className="space-y-2 p-3">
              <div className="flex items-start justify-between gap-2">
                <p className="font-semibold">{it.question}</p>
                <Badge variant={it.enabled ? "default" : "secondary"}>{it.enabled ? "شغال" : "متوقف"}</Badge>
              </div>
              <p className="whitespace-pre-wrap text-sm text-muted-foreground">{it.answer}</p>
              {it.keywords.length > 0 && <p className="text-xs">كلمات: {it.keywords.join("، ")}</p>}
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => { setForm(it); setKw(it.keywords.join(", ")); window.scrollTo({ top: 0, behavior: "smooth" }); }}>تعديل</Button>
                <Button size="sm" variant="outline" disabled={busy === it.id} onClick={() => save({ ...it, enabled: !it.enabled })}>{it.enabled ? "إيقاف" : "تشغيل"}</Button>
                <Button size="sm" variant="destructive" disabled={busy === it.id} onClick={() => del(it.id)}><Trash2 size={14} /></Button>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
