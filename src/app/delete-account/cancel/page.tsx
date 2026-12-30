"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { Loader2 } from "lucide-react";

/**
 * ب-١٣: صفحة لينك الإلغاء اللي بيوصل في الإيميل.
 * الصفحة عامة (مش محتاجة تسجيل دخول) — بتيجي من لينك الإيميل في ب-٤.
 */
function CancelDeletionContent() {
  const t = useSearchParams().get("t") || "";
  const [state, setState] = useState<"busy" | "ok" | "bad">("busy");
  const [msg, setMsg] = useState("");

  useEffect(() => {
    if (!t) { setState("bad"); setMsg("الرابط ناقص أو غير صحيح."); return; }
    httpsCallable(getFunctions(), "cancelDeletionByToken")({ token: t })
      .then(() => { setState("ok"); setMsg("اتلغى طلب حذف الحساب، وحسابك شغال زي الأول."); })
      .catch((e: any) => { setState("bad"); setMsg(e?.message || "تعذر إلغاء الطلب."); });
  }, [t]);

  return (
    <main dir="rtl" className="p-10 text-center font-bold min-h-[60vh] flex items-center justify-center">
      {state === "busy" ? (
        <span className="flex items-center gap-3 text-zinc-500">
          <Loader2 className="animate-spin" /> جاري التنفيذ…
        </span>
      ) : (
        <p className={state === "ok" ? "text-green-700 text-xl font-black" : "text-red-600 text-xl font-black"}>{msg}</p>
      )}
    </main>
  );
}

export default function CancelDeletionPage() {
  return (
    <Suspense fallback={<main dir="rtl" className="p-10 text-center font-bold">…</main>}>
      <CancelDeletionContent />
    </Suspense>
  );
}
