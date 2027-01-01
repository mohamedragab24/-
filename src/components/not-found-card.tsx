"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { AlertCircle } from "lucide-react";

/**
 * رسالة موحّدة للمعرّفات الغلط في المسارات (WEB: بدل صفحة شبه فاضية).
 * نفس شكل بروفايل المفهم: عنوان واضح + سبب محتمل + لينك رجوع.
 */
export function NotFoundCard({
  title,
  note,
  href,
  action,
}: {
  title: string;
  note?: string;
  href: string;
  action: string;
}) {
  return (
    <div className="min-h-[60vh] flex flex-col items-center justify-center gap-4 p-6 text-center" dir="rtl">
      <AlertCircle className="h-14 w-14 text-zinc-300" />
      <h2 className="text-2xl font-black">{title}</h2>
      {note ? <p className="text-zinc-500 font-bold max-w-md leading-relaxed">{note}</p> : null}
      <Button asChild className="rounded-xl font-black">
        <Link href={href}>{action}</Link>
      </Button>
    </div>
  );
}
