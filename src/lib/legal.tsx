"use client";

import { useMemo } from "react";
import { doc } from "firebase/firestore";
import { useDoc, useFirestore, useMemoFirebase } from "@/firebase";

/**
 * WEB-12 — النسخة السارية من الشروط وتاريخ آخر تحديث، من مصدر واحد (config/legal).
 * ممنوع رقم النسخة أو تاريخ النشر يتكتبوا باليد في أي صفحة.
 * القيم دي بتتحدث من /admin/terms (publishTermsVersion).
 */

export const LEGAL_FALLBACK_VERSION = "v9-2026-12-27";

export type LegalInfo = { version: string; publishedAt: string; hash: string };

const fmtDate = (iso: string) => {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString("ar-EG", { year: "numeric", month: "long", day: "numeric" });
};

export function useLegalVersion() {
  const firestore = useFirestore();
  const ref = useMemoFirebase(() => (firestore ? doc(firestore, "config", "legal") : null), [firestore]);
  const { data } = useDoc(ref);

  const info: LegalInfo = useMemo(() => {
    const d: any = data || {};
    return {
      version: String(d.currentTermsVersion || LEGAL_FALLBACK_VERSION),
      publishedAt: String(d.publishedAt || ""),
      hash: String(d.hash || ""),
    };
  }, [data]);

  return { info, publishedAtLabel: fmtDate(info.publishedAt) };
}

/** شريط النسخة والتاريخ — يُعرض أعلى الصفحات القانونية */
export function LegalVersionBadge({ className = "" }: { className?: string }) {
  const { info, publishedAtLabel } = useLegalVersion();
  return (
    <p className={`text-xs md:text-sm font-bold text-muted-foreground ${className}`}>
      النسخة السارية: <span dir="ltr" className="font-black">{info.version}</span>
      {publishedAtLabel ? <> · آخر تحديث: {publishedAtLabel}</> : null}
    </p>
  );
}
