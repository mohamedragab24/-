"use client";
import { Button } from "@/components/ui/button";

/**
 * SHR-32: قاعدة نصوص الأزرار — نص قصير (٢-٣ كلمات) وسطر صغير تحت الزر للتفاصيل.
 * نص الزر بيلف على سطرين كحد أقصى، والتفاصيل بخط 13px بلون #6B7280.
 */
export function ShortButton({ label, hint, onClick, disabled }: { label: string; hint?: string; onClick?: () => void; disabled?: boolean }) {
  return (
    <div className="inline-flex flex-col items-start gap-1">
      <Button
        onClick={onClick}
        disabled={disabled}
        className="rounded-2xl font-black text-sm px-4 min-h-[40px] h-auto whitespace-normal max-w-[220px] leading-tight"
      >
        <span className="line-clamp-2">{label}</span>
      </Button>
      {hint ? <span className="text-[13px] font-bold text-[#6B7280] mt-1 text-start">{hint}</span> : null}
    </div>
  );
}
