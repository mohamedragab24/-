"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useUser } from "@/firebase";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { useIdentityGate } from "@/components/identity/identity-gate";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { ShieldCheck, Clock, CheckCircle2, XCircle } from "lucide-react";

const TYPES = [
  { id: "national_id", label: "بطاقة الرقم القومي", needsBack: true },
  { id: "passport", label: "جواز سفر", needsBack: false },
  { id: "driver_license", label: "رخصة قيادة", needsBack: true },
];

/** يصغّر الصورة لحد ~500KB ويرجعها data URL JPEG */
async function compress(file: File): Promise<string> {
  const bmp = await createImageBitmap(file);
  let max = 1400, q = 0.8, out = "";
  for (let i = 0; i < 5; i++) {
    const r = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * r); c.height = Math.round(bmp.height * r);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    out = c.toDataURL("image/jpeg", q);
    if (out.length < 650 * 1024) return out;
    max = Math.round(max * 0.8); q = Math.max(0.5, q - 0.1);
  }
  return out;
}

export default function VerifyIdentityPage() {
  const router = useRouter();
  const { user, isUserLoading } = useUser();
  const { toast } = useToast();
  const gate = useIdentityGate();
  const [docType, setDocType] = useState("national_id");
  const [front, setFront] = useState("");
  const [back, setBack] = useState("");
  const [busy, setBusy] = useState(false);
  const t = TYPES.find((x) => x.id === docType)!;

  const pick = async (f: File | undefined, set: (v: string) => void) => {
    if (!f) return;
    try { set(await compress(f)); } catch { toast({ variant: "destructive", title: "تعذّر قراءة الصورة" }); }
  };

  const submit = async () => {
    setBusy(true);
    try {
      await httpsCallable(getFunctions(), "submitIdentityVerification")({ docType, front, back: t.needsBack ? back : "" });
      toast({ title: "تم إرسال طلب التوثيق", description: "هنراجع وثائقك ونبلغك بالنتيجة." });
    } catch (e: any) {
      toast({ variant: "destructive", title: "تعذّر الإرسال", description: e?.message || "" });
    } finally { setBusy(false); }
  };

  if (!isUserLoading && !user) {
    return (
      <div className="p-20 text-center space-y-4" dir="rtl">
        <p className="font-black text-xl">سجّل الدخول الأول.</p>
        <Button onClick={() => router.push("/login")} className="rounded-xl font-black">تسجيل الدخول</Button>
      </div>
    );
  }

  return (
    <div className="max-w-xl mx-auto p-6 md:p-10 space-y-8 text-right" dir="rtl">
      <div className="space-y-2">
        <h1 className="text-3xl font-black flex items-center gap-2"><ShieldCheck className="text-primary" /> توثيق الهوية</h1>
        <p className="text-zinc-500 font-bold">مطلوب قبل إنشاء مجموعة أو تقديم عرض أو رفع كورس أو سحب الأرباح. صورك بتتحفظ بشكل خاص ولا تظهر لأي مستخدم.</p>
      </div>

      {gate.status === "verified" ? (
        <div className="p-6 rounded-2xl bg-green-50 text-green-800 font-black flex items-center gap-2"><CheckCircle2 /> هويتك موثّقة.</div>
      ) : gate.status === "pending" ? (
        <div className="p-6 rounded-2xl bg-amber-50 text-amber-800 font-black flex items-center gap-2"><Clock /> طلبك قيد المراجعة.</div>
      ) : (
        <div className="space-y-6">
          {gate.status === "rejected" && (
            <div className="p-4 rounded-2xl bg-red-50 text-red-700 font-bold flex items-start gap-2"><XCircle className="shrink-0" /> تم رفض الطلب السابق{gate.profile?.verificationRejectReason ? `: ${gate.profile.verificationRejectReason}` : ""}. ارفع الوثائق من جديد.</div>
          )}
          <div className="grid grid-cols-3 gap-2">
            {TYPES.map((x) => (
              <button key={x.id} onClick={() => setDocType(x.id)} className={`p-3 rounded-xl border-2 font-black text-sm ${docType === x.id ? "border-primary bg-primary/5" : "border-zinc-200"}`}>{x.label}</button>
            ))}
          </div>
          <label className="block space-y-2">
            <span className="font-black">الوجه الأمامي</span>
            <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => pick(e.target.files?.[0], setFront)} className="block w-full text-sm" />
            {front && <img src={front} alt="" className="rounded-xl max-h-48 border" />}
          </label>
          {t.needsBack && (
            <label className="block space-y-2">
              <span className="font-black">الوجه الخلفي</span>
              <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => pick(e.target.files?.[0], setBack)} className="block w-full text-sm" />
              {back && <img src={back} alt="" className="rounded-xl max-h-48 border" />}
            </label>
          )}
          <Button disabled={busy || !front || (t.needsBack && !back)} onClick={submit} className="w-full h-14 rounded-2xl font-black text-lg">{busy ? "جاري الإرسال..." : "إرسال للمراجعة"}</Button>
        </div>
      )}
      {gate.dialog}
    </div>
  );
}
