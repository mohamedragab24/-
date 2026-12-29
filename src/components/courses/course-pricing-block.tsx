"use client";

import { useEffect, useState } from "react";
import { callGroupFn } from "@/lib/groups";

/**
 * WEB-14 — أرقام السيرفر في شاشة مراجعة الكورسات: الحجم والدقايق والشريحة والأرضية.
 * كل الأرقام من getCoursePricing، والسعر الأقل من الأرضية بيمنع النشر (القرار النهائي على reviewCourse).
 */

const fmtBytes = (n: number) => {
  const b = Number(n || 0);
  if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(2)} جيجا`;
  if (b >= 1024 ** 2) return `${(b / 1024 ** 2).toFixed(1)} م.ب`;
  return `${Math.round(b / 1024)} ك.ب`;
};

export type CoursePricing = {
  bytes: number;
  minutes: number;
  videoCount?: number;
  fileCount?: number;
  capacityTier?: { id: string; gb: number; price: number };
  minPrice: number;
  priceOk: boolean;
};

export function useCoursePricing(courseId?: string) {
  const [d, setD] = useState<CoursePricing | null>(null);
  useEffect(() => {
    let ok = true;
    if (!courseId) { setD(null); return; }
    callGroupFn<CoursePricing>("getCoursePricing", { courseId })
      .then((r) => { if (ok) setD(r); })
      .catch(() => { if (ok) setD(null); });
    return () => { ok = false; };
  }, [courseId]);
  return d;
}

export function CoursePricingBlock({
  courseId,
  price,
  onEvaluated,
  compact = false,
}: {
  courseId?: string;
  price?: number;
  onEvaluated?: (ok: boolean) => void;
  compact?: boolean;
}) {
  const d = useCoursePricing(courseId);

  useEffect(() => {
    if (d && onEvaluated) onEvaluated(d.priceOk === true);
  }, [d, onEvaluated]);

  if (!d) return null;
  const floor = Number(d.minPrice || d.capacityTier?.price || 0);
  const below = Number(price || 0) > 0 && Number(price || 0) < floor;

  return (
    <div className={compact ? "text-[11px] font-black text-zinc-600" : "p-4 rounded-xl border space-y-1"}>
      {!compact && <b className="block text-sm">محتوى الكورس</b>}
      <p>
        {fmtBytes(d.bytes)} · {Math.round(Number(d.minutes || 0))} دقيقة
        {d.capacityTier ? ` · شريحة ${d.capacityTier.gb} جيجا` : ""}
        {floor ? ` · الأرضية ${floor} ج.م` : ""}
      </p>
      {below && (
        <p className="text-red-600 font-black">
          السعر أقل من الأرضية ({floor} ج.م) — مينفعش ينشر بالسعر ده
        </p>
      )}
    </div>
  );
}

export default CoursePricingBlock;
