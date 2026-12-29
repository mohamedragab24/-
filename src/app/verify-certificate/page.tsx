"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { initializeFirebase } from "@/firebase";
import { BadgeCheck, XCircle, Loader2 } from "lucide-react";

type Res = { found: boolean; status?: "valid" | "revoked"; learnerName?: string; courseTitle?: string; issuedAtMs?: number; examPercent?: number | null; examAttempt?: number | null };

function Content() {
  const params = useSearchParams();
  const certNo = (params.get("c") || "").trim();
  const [res, setRes] = useState<Res | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (!certNo) return;
    (async () => {
      try {
        const { firebaseApp } = initializeFirebase();
        const r: any = await httpsCallable(getFunctions(firebaseApp, "us-central1"), "verifyCertificate")({ certNo });
        setRes(r?.data || { found: false });
      } catch (e: any) { setErr(e?.message || "تعذر التحقق الآن"); }
    })();
  }, [certNo]);

  const date = res?.issuedAtMs ? new Date(res.issuedAtMs).toISOString().slice(0, 10).replace(/-/g, "/") : "";
  return (
    <div className="min-h-[70vh] flex items-center justify-center p-6" dir="rtl">
      <div className="max-w-md w-full bg-white rounded-3xl border-2 shadow-xl p-8 text-center space-y-4">
        <h1 className="text-2xl font-black">التحقق من شهادة فهمت</h1>
        {!certNo && <p className="font-bold text-muted-foreground">رقم الشهادة غير موجود في الرابط.</p>}
        {certNo && !res && !err && <Loader2 className="animate-spin mx-auto text-primary" />}
        {err && <p className="font-bold text-red-600">{err}</p>}
        {res && !res.found && (
          <div className="space-y-2"><XCircle className="mx-auto text-red-500" size={48} /><p className="font-black">لم يتم العثور على شهادة بهذا الرقم.</p></div>
        )}
        {res && res.found && (
          <div className="space-y-3">
            {res.status === "valid"
              ? <><BadgeCheck className="mx-auto text-emerald-500" size={56} /><p className="font-black text-emerald-600">الشهادة سارية</p></>
              : <><XCircle className="mx-auto text-red-500" size={56} /><p className="font-black text-red-600">الشهادة ملغاة</p></>}
            <div className="text-right rounded-2xl bg-zinc-50 p-4 space-y-2 font-bold">
              <p>الاسم: <span className="font-black">{res.learnerName}</span></p>
              <p>الكورس: <span className="font-black">{res.courseTitle}</span></p>
              <p>تاريخ الإصدار: <span className="font-black">{date}</span></p>
              {res.examPercent !== null && res.examPercent !== undefined && (
                <p>نتيجة الاختبار النهائي: <span className="font-black">{res.examPercent}%</span>{res.examAttempt ? ` · المحاولة ${res.examAttempt}` : ""}</p>
              )}
            </div>
            <p className="text-xs text-muted-foreground font-bold">شهادة إتمام كورس على منصة فهمت.</p>
          </div>
        )}
      </div>
    </div>
  );
}

export default function VerifyCertificatePage() {
  return <Suspense fallback={null}><Content /></Suspense>;
}
