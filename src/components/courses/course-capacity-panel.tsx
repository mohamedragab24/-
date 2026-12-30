"use client";

import { useCallback, useEffect, useState } from "react";
import { callGroupFn, fnErrorMessage, formatBytes } from "@/lib/groups";

/**
 * SHR-28 / SHR-29 — عدّادات محتوى الكورس (فيديوهات/ملفات/اختبارات/حجم/دقايق)
 * وشريحة السعة والحد الأدنى للسعر، كلها محسوبة على السيرفر.
 */
export function CourseCapacityPanel({ courseId, price }: { courseId?: string; price?: number }) {
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState("");
  const load = useCallback(async () => {
    if (!courseId) return;
    try { setD(await callGroupFn("getCoursePricing", { courseId })); setErr(""); }
    catch (e: any) { setErr(fnErrorMessage(e)); }
  }, [courseId]);
  useEffect(() => { void load(); }, [load]);

  if (!courseId) return null;
  if (err) return <p className="text-[11px] font-bold text-red-600">{err}</p>;
  if (!d) return null;

  const current = Number(price ?? d.price ?? 0);
  const belowFloor = current > 0 && current < Number(d.minPrice || 0);

  return (
    <div className="rounded-2xl border-2 p-3 text-right space-y-1">
      <p className="font-black text-sm">حجم الكورس وشريحة السعة</p>
      <p className="text-[12px] font-bold text-zinc-600">
        {d.videoCount} فيديو · {d.fileCount} ملف · {d.quizCount} اختبار · {formatBytes(Number(d.bytes || 0))} · {Math.round(Number(d.minutes || 0))} دقيقة
      </p>
      <p className="text-[12px] font-bold text-zinc-600">
        شريحة السعة: {d.capacityTier?.gb} جيجا — الحد الأدنى للسعر {d.capacityTier?.price} جنيه.
      </p>
      {Number(d.friendsFloor || 0) > 0 && (
        <p className="text-[12px] font-bold text-zinc-600">أقل سعر لعرض الصحاب: {d.friendsFloor} جنيه للفرد.</p>
      )}
      {Number(d.lessonsWithoutDuration) > 0 && (
        <p className="text-[11px] font-black text-amber-700">{d.lessonsWithoutDuration} درس بدون مدة محددة — بيأثر على حساب الدقايق، وممنوع الإرسال للمراجعة قبل تحديد المدة.</p>
      )}
      {belowFloor && (
        <p className="text-[11px] font-black text-red-700">السعر أقل من الحد الأدنى ({d.minPrice} جنيه) — مش هينشر ومش هيتباع بالسعر ده.</p>
      )}
      {d.overCapacity && (
        <p className="text-[11px] font-black text-red-700">حجم الكورس أكبر من أقصى شريحة ({formatBytes(Number(d.maxBytes || 0))}). احذف جزء من المحتوى أو اضغط الملفات.</p>
      )}
    </div>
  );
}

export default CourseCapacityPanel;
