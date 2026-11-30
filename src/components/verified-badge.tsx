"use client";

import * as React from "react";
import { ShieldCheck } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

type Props = React.ComponentProps<typeof ShieldCheck>;

/** شارة التوثيق: بالضغط عليها تظهر رسالة توضح معنى الحساب الموثق. تُستخدم في كل مكان بدل أيقونة ShieldCheck للتوثيق. */
export function VerifiedBadge(props: Props) {
  const { className, ...rest } = props;
  const stop = (e: React.SyntheticEvent) => { e.stopPropagation(); };
  return (
    <Popover>
      <PopoverTrigger asChild>
        <span
          role="button"
          tabIndex={0}
          aria-label="حساب موثق، اضغط لمعرفة المعنى"
          onClick={stop}
          onPointerDown={stop}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") e.stopPropagation(); }}
          className="inline-flex cursor-pointer align-middle shrink-0"
        >
          <ShieldCheck className={className} {...rest} />
        </span>
      </PopoverTrigger>
      <PopoverContent dir="rtl" className="w-72 rounded-2xl p-4 text-right" onClick={stop}>
        <p className="flex items-center gap-2 font-black text-sm mb-1"><ShieldCheck className="h-4 w-4 text-blue-500" /> حساب موثّق</p>
        <p className="text-xs font-bold text-muted-foreground leading-relaxed">
          فريق فهمت راجع هوية صاحب هذا الحساب وتأكد منها، فهو حساب موثوق. لا تظهر بيانات الهوية لأي مستخدم.
        </p>
      </PopoverContent>
    </Popover>
  );
}
