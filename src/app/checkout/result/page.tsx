"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { httpsCallable } from "@/lib/fn-client";

type Status = "pending" | "paid" | "failed" | "expired" | "refunded" | "unknown";

const LABELS: Record<Status, string> = {
  paid: "تم الدفع بنجاح، والخدمة اتفعّلت في حسابك.",
  pending: "لسه بنتأكد من الدفع. الصفحة دي بتتحدث لوحدها — متقفلش المتصفح.",
  failed: "الدفع لم يكتمل. مفيش أي مبلغ اتخصم، وتقدر تحاول تاني.",
  expired: "انتهت مدة عملية الدفع. ابدأ عملية جديدة.",
  refunded: "العملية اتستردت.",
  unknown: "مش قادرين نحدد حالة العملية دلوقتي.",
};

function CheckoutResultContent() {
  const params = useSearchParams();
  const paymentId = useMemo(() => String(params.get("paymentId") || ""), [params]);
  const rawStatus = String(params.get("status") || "pending");
  const initial: Status = rawStatus === "unverified" || rawStatus === "error" ? "pending" : (rawStatus as Status);
  const [status, setStatus] = useState<Status>(initial);
  const [tries, setTries] = useState(0);

  useEffect(() => {
    if (!paymentId || status === "paid" || status === "refunded" || status === "failed" || status === "expired") return;
    if (tries > 20) return;
    const t = setTimeout(async () => {
      try {
        const fn = httpsCallable<any, any>(null, "getPaymentStatus");
        const res = await fn({ paymentId });
        const s = String(res?.data?.status || "pending") as Status;
        setStatus(s);
      } catch (_) {
        // تجاهل: نحاول تاني في الدورة الجاية
      }
      setTries((n) => n + 1);
    }, 3000);
    return () => clearTimeout(t);
  }, [paymentId, status, tries]);

  return (
    <div dir="rtl" className="mx-auto flex min-h-[60vh] max-w-xl flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="text-2xl font-bold">نتيجة الدفع</h1>
      <p className="text-lg">{LABELS[status] || LABELS.unknown}</p>
      {paymentId ? <p className="text-xs text-muted-foreground">رقم العملية: {paymentId}</p> : null}
      <div className="flex gap-3 pt-2">
        <Link className="rounded-lg bg-primary px-4 py-2 text-primary-foreground" href="/account/payments">مدفوعاتي</Link>
        <Link className="rounded-lg border px-4 py-2" href="/">الرئيسية</Link>
      </div>
    </div>
  );
}

// useSearchParams لازم يكون جوه Suspense، وإلا الـprerender بيفشل وقت البناء.
// ده غلاف عرض بس — مفيش أي تغيير في سلوك الصفحة.
export default function CheckoutResultPage() {
  return (
    <Suspense fallback={null}>
      <CheckoutResultContent />
    </Suspense>
  );
}
