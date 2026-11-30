"use client";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { initializeFirebase } from "@/firebase";
import { useToast } from "@/hooks/use-toast";
import { Loader2, Paperclip, Eye } from "lucide-react";

const MAX = 8 * 1024 * 1024;

/** رفع إيصال التحويل (صورة أو PDF، اختياري) على الطلب + عرضه لصاحب الطلب. */
export function ReceiptUploader({ paymentId, count }: { paymentId: string; count: number }) {
  const { toast } = useToast();
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const call = async (name: string, data: any): Promise<any> => {
    const { firebaseApp } = initializeFirebase();
    return (await httpsCallable(getFunctions(firebaseApp, "us-central1"), name)(data)).data;
  };
  const onFile = async (f?: File | null) => {
    if (!f) return;
    const type = f.type || (f.name.toLowerCase().endsWith(".pdf") ? "application/pdf" : "");
    if (!(type.startsWith("image/") || type === "application/pdf")) { toast({ variant: "destructive", title: "الإيصال لازم يكون صورة أو PDF" }); return; }
    if (f.size > MAX) { toast({ variant: "destructive", title: "الحد الأقصى لحجم الإيصال 8 ميجا" }); return; }
    setBusy("up");
    try {
      const u = await call("createPaymentReceiptUploadUrl", { paymentId, fileName: f.name, contentType: type, size: f.size });
      const put = await fetch(u.url, { method: "PUT", headers: { "Content-Type": type }, body: f });
      if (!put.ok) throw new Error("فشل رفع الملف، حاول مرة أخرى");
      await call("attachPaymentReceipt", { paymentId, key: u.key, fileName: f.name, contentType: type, size: f.size });
      toast({ title: "تم رفع الإيصال" });
    } catch (e: any) { toast({ variant: "destructive", title: "تعذر رفع الإيصال", description: e?.message }); }
    finally { setBusy(null); if (ref.current) ref.current.value = ""; }
  };
  const view = async () => {
    setBusy("view");
    try { const r = await call("getPaymentReceiptUrl", { paymentId }); window.open(r.url, "_blank", "noopener"); }
    catch (e: any) { toast({ variant: "destructive", title: "تعذر فتح الإيصال", description: e?.message }); }
    finally { setBusy(null); }
  };
  return (
    <div className="rounded-2xl border bg-slate-50 p-4 space-y-2">
      <p className="font-black text-sm">إيصال التحويل (اختياري)</p>
      <p className="text-xs text-slate-500">ارفع صورة أو PDF لإيصال التحويل ليراه فريق المراجعة. لا يلزم لإتمام الطلب.</p>
      <input ref={ref} type="file" accept="image/*,application/pdf" className="hidden" onChange={(e) => void onFile(e.target.files?.[0])} />
      <div className="flex gap-2 flex-wrap">
        <Button type="button" size="sm" variant="outline" className="rounded-xl font-black gap-2" disabled={busy !== null} onClick={() => ref.current?.click()}>
          {busy === "up" ? <Loader2 className="animate-spin" size={14} /> : <Paperclip size={14} />} {count > 0 ? "رفع إيصال آخر" : "رفع إيصال"}
        </Button>
        {count > 0 && <Button type="button" size="sm" variant="ghost" className="rounded-xl font-black gap-2" disabled={busy !== null} onClick={view}>{busy === "view" ? <Loader2 className="animate-spin" size={14} /> : <Eye size={14} />} عرض الإيصال ({count})</Button>}
      </div>
    </div>
  );
}
