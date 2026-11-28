"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { useToast } from "@/hooks/use-toast";

const RES: Record<string, string> = { sent: "اتبعت", no_wallet: "مفيش محفظة", "refused:none": "رفض: غير مربوط", "refused:duplicate": "رفض: رقم مكرر", ask_id: "طلب ID (أكتر من حساب)", id_ok: "ID صحيح: اتبعت", id_wrong: "ID غلط", id_limited: "رفض: تجاوز المحاولات", "refused:unverified": "رفض: غير متحقق", "refused:mismatch": "رفض: غير مطابق", "refused:bad_number": "رفض: رقم غير صالح" };

export default function SmartBot() {
  const { toast } = useToast();
  const [s, setS] = useState<any>(null);
  const [kw, setKw] = useState("");
  const [log, setLog] = useState<any[]>([]);
  const [keyOk, setKeyOk] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const r: any = await httpsCallable(getFunctions(), "getWhatsappSmart")({});
      setS(r.data.settings); setKw((r.data.settings.wallet.keywords || []).join("\n")); setLog(r.data.log || []); setKeyOk(!!r.data.aiKeyPresent);
    } catch (e: any) { toast({ variant: "destructive", title: "تعذر التحميل", description: e?.message || "" }); }
  };
  useEffect(() => { load(); }, []);
  const save = async () => {
    setBusy(true);
    try {
      await httpsCallable(getFunctions(), "setWhatsappSmart")({ settings: { ...s, wallet: { ...s.wallet, keywords: kw.split("\n") } } });
      toast({ title: "اتحفظت إعدادات الرصيد والذكاء الاصطناعي" });
      load();
    } catch (e: any) { toast({ variant: "destructive", title: "فشل الحفظ", description: e?.message || "" }); }
    setBusy(false);
  };
  if (!s) return <div className="text-sm text-muted-foreground p-4">بيحمّل...</div>;
  const w = s.wallet, a = s.ai;
  const setW = (p: any) => setS({ ...s, wallet: { ...w, ...p } });
  const setA = (p: any) => setS({ ...s, ai: { ...a, ...p } });
  return (
    <Card className="rounded-2xl" dir="rtl">
      <CardHeader><CardTitle className="text-lg font-black">رصيد الحساب والذكاء الاصطناعي</CardTitle></CardHeader>
      <CardContent className="space-y-6">
        <div className="space-y-3">
          <div className="flex items-center gap-3"><Switch checked={w.enabled} onCheckedChange={(v) => setW({ enabled: v })} /><b>الرد على "رصيد حسابي"</b></div>
          <p className="text-xs text-muted-foreground">بيرد بالرصيد فقط لو رقم واتساب مطابق لحساب واحد بالظبط ومتحقق منه. أي حالة تانية (غير مربوط، مكرر، غير متحقق) بيرد برد ثابت واحد بدون تفاصيل.</p>
          <div><div className="text-sm font-bold mb-1">عبارات السؤال (كل سطر عبارة)</div><Textarea rows={5} value={kw} onChange={(e) => setKw(e.target.value)} /></div>
          <div><div className="text-sm font-bold mb-1">نص الرد (استخدم {"{balance}"} و {"{name}"})</div><Textarea rows={3} value={w.replyText} onChange={(e) => setW({ replyText: e.target.value })} /></div>
          <div><div className="text-sm font-bold mb-1">الرد لو الرقم مربوط بأكتر من حساب (بيطلب الرقم التعريفي ID)</div><Textarea rows={3} value={w.askIdText} onChange={(e) => setW({ askIdText: e.target.value })} /></div>
          <div className="flex items-center gap-2"><div className="text-sm font-bold">أقصى محاولات ID كل ساعة لكل رقم</div><Input type="number" className="w-24" value={w.maxAttempts} onChange={(e) => setW({ maxAttempts: Number(e.target.value) })} /></div>
          <div><div className="text-sm font-bold mb-1">الرد لو الرقم غير مربوط/غير متحقق أو الـ ID غلط</div><Textarea rows={3} value={w.notLinkedText} onChange={(e) => setW({ notLinkedText: e.target.value })} /></div>
        </div>
        <div className="space-y-3 border-t pt-4">
          <div className="flex items-center gap-3"><Switch checked={a.enabled} onCheckedChange={(v) => setA({ enabled: v })} /><b>رد الذكاء الاصطناعي على أسئلة المنصة</b></div>
          {!keyOk && <p className="text-xs text-red-600 font-bold">مفتاح Gemini مش موجود في إعدادات Vercel (GEMINI_API_KEY)، فالذكاء الاصطناعي مش هيشتغل لحد ما يتضاف.</p>}
          <p className="text-xs text-muted-foreground">بيشتغل لما رسالة الطالب ما تطابقش أي عنصر في البوت. مش بيشوف أي بيانات حساب أو رصيد. معلوماته من عناصر البوت.</p>
          <div className="flex items-center gap-3"><Switch checked={a.general !== false} onCheckedChange={(v) => setA({ general: v })} /><b>الرد على الأسئلة العامة (خارج المنصة)</b></div>
          <p className="text-xs text-muted-foreground">لو مفعّل بيرد على أي سؤال ويطابق أسئلة المنصة بحلول، ولو مش متأكد يحوّل لموظف. لو متوقف بيرد بجملة الاعتذار تحت. كلمات المرور وأكواد OTP وبيانات حسابات الناس ممنوعة دايماً.</p>
          <div><div className="text-sm font-bold mb-1">تعليمات الذكاء الاصطناعي</div><Textarea rows={6} value={a.instructions} onChange={(e) => setA({ instructions: e.target.value })} /></div>
          <div><div className="text-sm font-bold mb-1">رد الاعتذار للأسئلة خارج النطاق</div><Textarea rows={2} value={a.refuseText} onChange={(e) => setA({ refuseText: e.target.value })} /></div>
          <div className="flex items-center gap-2"><div className="text-sm font-bold">أقصى عدد ردود ذكاء اصطناعي لكل رقم في اليوم</div><Input type="number" className="w-24" value={a.dailyLimit} onChange={(e) => setA({ dailyLimit: Number(e.target.value) })} /></div>
        </div>
        <Button onClick={save} disabled={busy} className="rounded-xl">حفظ</Button>
        <div className="border-t pt-4">
          <div className="font-bold mb-2 text-sm">آخر طلبات الرصيد (الرقم مقنّع، بدون قيمة الرصيد)</div>
          <div className="max-h-56 overflow-auto text-xs space-y-1">
            {log.length === 0 && <div className="text-muted-foreground">لا توجد طلبات.</div>}
            {log.map((x, i) => <div key={i} className="flex gap-3"><span dir="ltr">{x.phone}</span><span>{RES[x.result] || x.result}</span><span className="text-muted-foreground">{x.atMs ? new Date(x.atMs).toLocaleString("ar-EG") : ""}</span></div>)}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
