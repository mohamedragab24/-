"use client";

import { useEffect, useRef, useState } from "react";

const ITEM = 44;
const VISIBLE = 5;
const MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
/** آخر سنة ميلاد مسموحة (نفس شرط العمر في التسجيل) */
export const MAX_BIRTH_YEAR = 2011;
const DEFAULT = { y: 2005, m: 5, d: 15 };

const arDigits = (n: number) => String(n).replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[Number(d)]);
const daysIn = (y: number, m: number) => new Date(y, m + 1, 0).getDate();
const pad = (n: number) => String(n).padStart(2, "0");

function Wheel({ items, index, onIndex, label }: { items: string[]; index: number; onIndex: (i: number) => void; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const emitted = useRef<number>(index);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (emitted.current === index && Math.abs(el.scrollTop - index * ITEM) < ITEM) return;
    emitted.current = index;
    el.scrollTo({ top: index * ITEM });
  }, [index, items.length]);

  const onScroll = () => {
    const el = ref.current;
    if (!el) return;
    const i = Math.min(items.length - 1, Math.max(0, Math.round(el.scrollTop / ITEM)));
    if (i !== emitted.current) {
      emitted.current = i;
      onIndex(i);
    }
  };

  const pad2 = ITEM * Math.floor(VISIBLE / 2);
  return (
    <div
      ref={ref}
      onScroll={onScroll}
      aria-label={label}
      className="flex-1 overflow-y-scroll snap-y snap-mandatory [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      style={{ height: ITEM * VISIBLE }}
    >
      <div style={{ height: pad2 }} />
      {items.map((t, i) => {
        const dist = Math.abs(i - index);
        return (
          <div
            key={i}
            onClick={() => ref.current?.scrollTo({ top: i * ITEM, behavior: "smooth" })}
            className={`snap-center flex items-center justify-center cursor-pointer select-none transition-opacity ${dist === 0 ? "font-black text-lg text-foreground" : "font-medium text-muted-foreground"}`}
            style={{ height: ITEM, opacity: dist === 0 ? 1 : dist === 1 ? 0.55 : 0.25 }}
          >
            {t}
          </div>
        );
      })}
      <div style={{ height: pad2 }} />
    </div>
  );
}

/** عجلة تاريخ ميلاد: يوم / شهر / سنة (من اليمين لليسار). القيمة ISO: YYYY-MM-DD */
export function WheelDatePicker({ value, onChange }: { value: string; onChange: (iso: string) => void }) {
  const thisYear = new Date().getFullYear();
  const minYear = thisYear - 100;
  const years: number[] = [];
  for (let y = minYear; y <= MAX_BIRTH_YEAR; y++) years.push(y);

  const parsed = /^(\d{4})-(\d{2})-(\d{2})/.exec(value || "");
  const [state, setState] = useState(() => ({
    y: parsed ? Number(parsed[1]) : DEFAULT.y,
    m: parsed ? Number(parsed[2]) - 1 : DEFAULT.m,
    d: parsed ? Number(parsed[3]) : DEFAULT.d,
  }));

  const maxDay = daysIn(state.y, state.m);
  const day = Math.min(state.d, maxDay);

  useEffect(() => {
    onChange(`${state.y}-${pad(state.m + 1)}-${pad(day)}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.y, state.m, day]);

  const dayItems = Array.from({ length: maxDay }, (_, i) => arDigits(i + 1));
  const yearItems = years.map((y) => arDigits(y));

  return (
    <div dir="rtl" className="relative rounded-xl border-2 bg-white overflow-hidden">
      <div className="pointer-events-none absolute inset-x-3 border-y-2 border-primary/40" style={{ top: ITEM * Math.floor(VISIBLE / 2), height: ITEM }} />
      <div className="flex" dir="rtl">
        <Wheel label="اليوم" items={dayItems} index={day - 1} onIndex={(i) => setState((s) => ({ ...s, d: i + 1 }))} />
        <Wheel label="الشهر" items={MONTHS} index={state.m} onIndex={(i) => setState((s) => ({ ...s, m: i }))} />
        <Wheel label="السنة" items={yearItems} index={Math.max(0, years.indexOf(state.y))} onIndex={(i) => setState((s) => ({ ...s, y: years[i] }))} />
      </div>
    </div>
  );
}
