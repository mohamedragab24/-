"use client";

import * as React from "react";

/**
 * SHR-27 / WEB-04 — مفتاح تشغيل الفيديو في الأربع شاشات.
 * القيم واحدة على الويب والموبايل والتابلت وسطح المكتب، والفحص الفعلي على السيرفر.
 */
export const PLAYBACK_POLICY_OPTIONS = [
  { value: "mobile_tablet", label: "الموبايل والتابلت", hint: "سطح المكتب ممنوع" },
  { value: "mobile_tablet_desktop", label: "الموبايل والتابلت وسطح المكتب", hint: "متاح على كل الأجهزة" },
  { value: "desktop", label: "سطح المكتب فقط", hint: "الموبايل والتابلت ممنوعين" },
] as const;

export type PlaybackPolicy = (typeof PLAYBACK_POLICY_OPTIONS)[number]["value"];

export function PlaybackPolicySelect({
  value,
  onChange,
  disabled,
  hint = "بيتطبق على كل المنصات. الفحص على السيرفر وقت التشغيل، مش في الواجهة.",
}: {
  value?: string;
  onChange: (v: PlaybackPolicy) => void;
  disabled?: boolean;
  hint?: string;
}) {
  const current = (PLAYBACK_POLICY_OPTIONS.find((o) => o.value === value)?.value || "mobile_tablet") as PlaybackPolicy;
  return (
    <div className="space-y-1 text-right">
      <label className="text-xs font-black text-zinc-600 block">مفتاح تشغيل الفيديو</label>
      <select
        value={current}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value as PlaybackPolicy)}
        className="w-full h-11 rounded-xl border-2 bg-white px-3 text-sm font-bold"
      >
        {PLAYBACK_POLICY_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>{o.label} — {o.hint}</option>
        ))}
      </select>
      <p className="text-[11px] font-bold" style={{ color: "#6B7280" }}>{hint}</p>
    </div>
  );
}

export default PlaybackPolicySelect;
