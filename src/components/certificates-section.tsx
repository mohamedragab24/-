"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Award, Download, Loader2, Share2 } from "lucide-react";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { initializeFirebase } from "@/firebase";
import { downloadCertificatePdf, shareCertificatePdf, certDate, type CertData } from "@/lib/certificate";
import { useToast } from "@/hooks/use-toast";

/** قسم «شهاداتي» في الملف الشخصي (بيظهر فقط لو للمستخدم شهادات) */
export function CertificatesSection() {
  const [items, setItems] = useState<CertData[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const { toast } = useToast();

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const { firebaseApp } = initializeFirebase();
        const r: any = await httpsCallable(getFunctions(firebaseApp, "us-central1"), "getMyCertificates")({});
        if (alive) setItems(r?.data?.items || []);
      } catch (_) {}
    })();
    return () => { alive = false; };
  }, []);

  if (!items.length) return null;
  return (
    <Card className="rounded-3xl border-2 bg-white shadow-sm" dir="rtl">
      <CardContent className="p-6 space-y-4">
        <h3 className="font-black text-lg flex items-center gap-2"><Award className="text-primary" /> شهاداتي</h3>
        {items.map((c) => (
          <div key={c.certNo} className="flex items-center justify-between gap-3 rounded-2xl border p-4">
            <div className="text-right">
              <p className="font-black">{c.courseTitle}</p>
              <p className="text-xs text-muted-foreground font-bold">صدرت في {certDate(c.issuedAtMs)} · {c.certNo}</p>
            </div>
            <div className="flex gap-2 shrink-0">
            <Button
              size="sm" variant="outline" className="rounded-xl font-black gap-2" disabled={busy === c.certNo}
              onClick={async () => {
                setBusy(c.certNo);
                try { await shareCertificatePdf(c); } catch (e: any) { toast({ variant: "destructive", title: "تعذرت مشاركة الشهادة", description: e?.message }); }
                finally { setBusy(null); }
              }}
            >
              <Share2 size={16} /> مشاركة
            </Button>
            <Button
              size="sm" className="rounded-xl font-black gap-2" disabled={busy === c.certNo}
              onClick={async () => {
                setBusy(c.certNo);
                try { await downloadCertificatePdf(c); } catch (e: any) { toast({ variant: "destructive", title: "تعذر تحميل الشهادة", description: e?.message }); }
                finally { setBusy(null); }
              }}
            >
              {busy === c.certNo ? <Loader2 className="animate-spin" size={16} /> : <Download size={16} />} تحميل
            </Button>
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
