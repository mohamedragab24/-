"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { useToast } from "@/hooks/use-toast";
import { uploadWaImage } from "./wa-upload";

/** يقص الصورة مربع 640x640 (واتساب بيعرضها دايرة/مربع) */
async function squareCrop(file: File): Promise<File> {
  const bmp = await createImageBitmap(file);
  const side = Math.min(bmp.width, bmp.height);
  const c = document.createElement("canvas");
  c.width = 640; c.height = 640;
  c.getContext("2d")!.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 640, 640);
  const blob: Blob = await new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("تعذر معالجة الصورة"))), "image/jpeg", 0.9));
  return new File([blob], "profile.jpg", { type: "image/jpeg" });
}

const slotName: Record<string, string> = { main: "الرقم الأساسي", backup: "الرقم الاحتياطي" };

export default function ProfileCard() {
  const { toast } = useToast();
  const [p, setP] = useState<any>(null);
  const [slots, setSlots] = useState<any>({});
  const [busy, setBusy] = useState("");

  const load = async () => {
    try {
      const r: any = await httpsCallable(getFunctions(), "getWhatsappProfile")({});
      setP(r.data.profile); setSlots(r.data.slots || {});
    } catch (e: any) { toast({ variant: "destructive", title: "تعذر التحميل", description: e?.message || "" }); }
  };
  useEffect(() => { load(); }, []);
  const save = async (applyAll: boolean) => {
    setBusy(applyAll ? "all" : "save");
    try {
      await httpsCallable(getFunctions(), "setWhatsappProfile")({ profile: p, applyAll });
      toast({ title: applyAll ? "اتحفظ وهيتطبق على كل الأرقام المتصلة خلال دقايق" : "اتحفظ ملف واتساب" });
      setTimeout(load, 2500);
    } catch (e: any) { toast({ variant: "destructive", title: "فشل", description: e?.message || "" }); }
    setBusy("");
  };
  const pick = async (f: File) => {
    setBusy("img");
    try { setP({ ...p, imageUrl: await uploadWaImage(await squareCrop(f)) }); }
    catch (e: any) { toast({ variant: "destructive", title: "فشل رفع الصورة", description: e?.message || "" }); }
    setBusy("");
  };
  if (!p) return <div className="text-sm text-muted-foreground p-4">بيحمّل...</div>;
  const set = (k: string, v: any) => setP({ ...p, [k]: v });
  return (
    <Card className="rounded-2xl" dir="rtl">
      <CardHeader><CardTitle className="text-lg font-black">ملف واتساب الموحّد لكل الأرقام</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <p className="text-xs text-muted-foreground">الصورة والـ About مدعومين لأي رقم. الوصف والموقع والعنوان والإيميل بتتطبق بس لو الرقم واتساب بيزنس (على الرقم العادي هيظهر "مش مدعوم لهذا الرقم" ومش بيوقف الباقي). ساعات العمل لسه لازم تتضبط يدويًا من تطبيق واتساب بيزنس.</p>
        <div className="flex items-center gap-3 flex-wrap">
          {p.imageUrl && <img src={p.imageUrl} alt="" className="h-16 w-16 rounded-full border object-cover" />}
          <label className="inline-flex items-center cursor-pointer rounded-md border px-3 h-9 text-xs font-bold bg-white">
            {p.imageUrl ? "تغيير صورة الحساب" : "إضافة صورة الحساب"}
            <input type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) pick(f); e.target.value = ""; }} />
          </label>
          {busy === "img" && <span className="text-xs font-bold">جارٍ الرفع...</span>}
          {p.imageUrl && <Button type="button" variant="ghost" size="sm" onClick={() => set("imageUrl", "")}>إزالة</Button>}
        </div>
        <div><div className="text-sm font-bold mb-1">الحالة (About) حتى 139 حرف</div><Input value={p.about} maxLength={139} onChange={(e) => set("about", e.target.value)} placeholder="حساب تعليمي ومتاح 24 ساعة" /></div>
        <div><div className="text-sm font-bold mb-1">الرابط (بيزنس فقط)</div><Input dir="ltr" value={p.website} onChange={(e) => set("website", e.target.value)} placeholder="https://fahemt.online" /></div>
        <div><div className="text-sm font-bold mb-1">الوصف (بيزنس فقط)</div><Textarea rows={3} maxLength={512} value={p.description} onChange={(e) => set("description", e.target.value)} /></div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div><div className="text-sm font-bold mb-1">العنوان (بيزنس فقط)</div><Input value={p.address} onChange={(e) => set("address", e.target.value)} /></div>
          <div><div className="text-sm font-bold mb-1">الإيميل (بيزنس فقط)</div><Input dir="ltr" value={p.email} onChange={(e) => set("email", e.target.value)} /></div>
        </div>
        <div className="flex items-center gap-3"><Switch checked={p.autoApply} onCheckedChange={(v) => set("autoApply", v)} /><span className="text-sm font-bold">يتطبق تلقائيًا على أي رقم جديد بعد ربطه وعند تغيير الإعدادات</span></div>
        <div className="flex gap-2 flex-wrap">
          <Button onClick={() => save(false)} disabled={!!busy} className="rounded-xl">حفظ</Button>
          <Button onClick={() => save(true)} disabled={!!busy} variant="outline" className="rounded-xl font-black">حفظ وطبّق على كل الأرقام</Button>
          <Button onClick={load} variant="ghost" className="rounded-xl">تحديث الحالة</Button>
        </div>
        <div className="border-t pt-3 text-xs space-y-1">
          {["main", "backup"].map((id) => { const x = slots[id] || {}; const r = x.profile?.result; return (
            <div key={id}><b>{slotName[id]}:</b> {x.ready ? "متصل" : "غير متصل"} {r ? `| صورة: ${r.picture || "-"} | About: ${r.about || "-"} | بيزنس: ${r.business || "-"}` : "| لم يتطبق بعد"}</div>
          ); })}
        </div>
      </CardContent>
    </Card>
  );
}
