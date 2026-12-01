"use client";

import { useEffect, useMemo, useState } from "react";

/**
 * واترمارك متحرك للفيديوهات والجلسات والملفات.
 * - كل عنصر لوحده، بدون أي خلفية أو صندوق: نص أبيض بحدود سوداء فقط (outline).
 * - كل عنصر بيتحرك ويتحجّم بشكل عشوائي وبطيء (انتقال 7 ثواني تقريبًا).
 * - عادةً عنصر واحد كبير والباقي صغير، وبعد شوية بيتبادلوا الأدوار.
 */
export type WatermarkData = { name?: string; publicId?: string; email?: string };

type Item = { top: number; left: number; scale: number; rotate: number; primary: boolean; opacity: number };

const rand = (min: number, max: number) => min + Math.random() * (max - min);

function makeItems(count: number, primary: number): Item[] {
  return Array.from({ length: count }, (_, i) => {
    const isPrimary = i === primary;
    return {
      top: rand(10, 82),
      left: rand(8, 72),
      scale: isPrimary ? rand(1.9, 2.5) : rand(0.72, 1.0),
      rotate: rand(-8, 8),
      primary: isPrimary,
      opacity: isPrimary ? rand(0.5, 0.62) : rand(0.3, 0.42),
    };
  });
}

const OUTLINE = [
  "-1px -1px 0 #000",
  "1px -1px 0 #000",
  "-1px 1px 0 #000",
  "1px 1px 0 #000",
  "0 0 3px rgba(0,0,0,0.95)",
].join(", ");

export function WatermarkOverlay({
  data,
  count = 4,
  clock = true,
  className = "",
}: {
  data: WatermarkData;
  count?: number;
  clock?: boolean;
  className?: string;
}) {
  const texts = useMemo(() => {
    const name = String(data.name || "").trim();
    const publicId = String(data.publicId || "").trim();
    const email = String(data.email || "").trim();
    const list = [
      [name, publicId].filter(Boolean).join(" • "),
      publicId || email,
      "فهمت • محمي ضد التسريب",
      email,
    ].filter(Boolean);
    return list.length ? list : ["فهمت"];
  }, [data.name, data.publicId, data.email]);

  const total = Math.max(1, Math.min(count, texts.length));
  const [items, setItems] = useState<Item[]>(() => makeItems(total, 0));
  const [clockText, setClockText] = useState("");

  // تحرك بطيء + تبادل الأدوار (عنصر كبير والباقي صغير)
  useEffect(() => {
    setItems(makeItems(total, Math.floor(Math.random() * total)));
    const id = setInterval(() => {
      setItems(makeItems(total, Math.floor(Math.random() * total)));
    }, 9000);
    return () => clearInterval(id);
  }, [total]);

  useEffect(() => {
    if (!clock) return;
    const tick = () => setClockText(new Date().toLocaleTimeString("ar-EG", { hour12: false }));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [clock]);

  return (
    <div className={`absolute inset-0 pointer-events-none select-none overflow-hidden z-20 ${className}`} aria-hidden>
      {items.map((it, i) => (
        <span
          key={i}
          className="absolute whitespace-nowrap font-black text-white"
          style={{
            top: `${it.top}%`,
            left: `${it.left}%`,
            opacity: it.opacity,
            fontSize: it.primary ? "clamp(18px, 2.6vw, 34px)" : "clamp(10px, 1.1vw, 15px)",
            transform: `translate(-50%, -50%) rotate(${it.rotate}deg) scale(${it.scale})`,
            transition: "top 8s ease-in-out, left 8s ease-in-out, transform 8s ease-in-out, opacity 8s ease-in-out",
            WebkitTextStroke: "0.7px rgba(0,0,0,0.9)",
            textShadow: OUTLINE,
            letterSpacing: it.primary ? "0.02em" : "0.06em",
          }}
        >
          {texts[i % texts.length]}
          {clock && it.primary && clockText ? ` • ${clockText}` : ""}
        </span>
      ))}
    </div>
  );
}
