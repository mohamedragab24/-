"use client";

import * as React from "react";
import { Button, type ButtonProps } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * SHR-32 — زر بسطر تفاصيل صغير تحته.
 *
 * القاعدة (سلوك في الكود، مش نص في ملف تصميم):
 *  - نص الزر: فعل + معمول، من كلمتين لتلات كلمات. بدون أقواس، وبدون أرقام، وبدون سعر جوه الزر.
 *  - كل التفاصيل (السعر، الحجم، عدد الملفات، اسم الشريحة) بتنزل في سطر صغير تحت الزر.
 *  - السطر الصغير: 13px على الويب، لونه #6B7280، محاذي لبداية نص الزر، و4px تحت الزر.
 *  - الزر بيتمدد مع نصه: width: auto، min-height: 40px، max-width: 220px، white-space: normal،
 *    والنص بيلف على سطرين بالكتير وبعدها يتقطع بكلمة كاملة (مش بنص كلمة).
 *  - التفاصيل ممنوعة جوه أي زر على أي منصة: مكانها الوحيد السطر الصغير.
 */
export const BUTTON_LABEL_MAX_WORDS = 3;

const ARABIC_DIGITS = /[0-9٠-٩]/;
const PARENS = /[()\[\]{}«»]/;

/** يفحص نص الزر: بيرجّع قائمة مخالفات (فاضية = مطابق). */
export function validateActionLabel(label: string): string[] {
  const text = String(label || "").trim();
  const problems: string[] = [];
  if (!text) problems.push("نص الزر فاضي");
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length > BUTTON_LABEL_MAX_WORDS) problems.push(`نص الزر ${words.length} كلمات والمسموح ${BUTTON_LABEL_MAX_WORDS}`);
  if (ARABIC_DIGITS.test(text)) problems.push("ممنوع أرقام أو سعر جوه الزر — انقلها للسطر الصغير");
  if (PARENS.test(text)) problems.push("ممنوع أقواس جوه الزر");
  return problems;
}

export interface ActionButtonProps extends Omit<ButtonProps, "children"> {
  /** نص الزر: فعل + معمول، من كلمتين لتلات كلمات، بدون أرقام أو أقواس. */
  label: string;
  /** التفاصيل في سطر صغير تحت الزر: السعر، الحجم، اسم الشريحة… */
  detail?: React.ReactNode;
  /** يمنع اللف ويتقطع بدل ما يطول — للاستخدام في صف أزرار ضيق. */
  compact?: boolean;
  /** الزر ياخد عرض الحاوية (للأزرار الأساسية الكبيرة) — max-width بيتشال. */
  block?: boolean;
}

const ActionButton = React.forwardRef<HTMLButtonElement, ActionButtonProps>(
  ({ label, detail, className, compact, block, ...props }, ref) => {
    if (process.env.NODE_ENV !== "production") {
      const problems = validateActionLabel(label);
      if (problems.length) console.warn(`[SHR-32] ${problems.join(" · ")} → «${label}»`);
    }
    return (
      <span className={cn("flex flex-col items-start gap-1", block ? "w-full" : "inline-flex")}>
        <Button
          ref={ref}
          className={cn(
            "h-auto min-h-10 whitespace-normal text-right leading-5",
            block ? "w-full max-w-none" : "w-auto max-w-[220px]",
            "rounded-xl font-black",
            className,
          )}
          {...props}
        >
          <span className={cn("block", compact ? "line-clamp-1" : "line-clamp-2")} style={{ wordBreak: "normal", overflowWrap: "break-word" }}>
            {label}
          </span>
        </Button>
        {detail ? (
          <span className="block text-right" style={{ fontSize: 13, lineHeight: "18px", color: "#6B7280", marginTop: 4 }}>
            {detail}
          </span>
        ) : null}
      </span>
    );
  },
);
ActionButton.displayName = "ActionButton";

export { ActionButton };
export default ActionButton;
