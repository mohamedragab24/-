"use client";

import { useEffect, useState } from "react";
import { getFunctions, httpsCallable } from "@/lib/fn-client";

/**
 * W-18 — أرقام المدد القانونية من السيرفر (settings/legal) عن طريق getLegalPublic.
 * ممنوع رقم (35/14/24/30/3/10) يتكتب في الكود في أي صفحة قانونية.
 * القيم دي احتياطية لو الدالة مش متاحة، وبتتستبدل بأرقام السيرفر أول ما توصل.
 */
export const LEGAL_FALLBACK = {
  sessionComplaintWindowHours: 24,
  earningsHoldDays: 14,
  earningsHoldMaxDaysWithComplaint: 35,
  sessionRecordingRetentionDays: 35,
  courseRefundWindowDays: 14,
  groupGraceDays: 3,
  groupReadOnlyDays: 10,
  groupSuspendRetentionDays: 30,
  sessionPlatformPercent: 20,
  courseMufhimPercent: 85,
  addonBlockGB: 10,
  addonBlockPriceEGP: 25,
};

export type LegalDurations = typeof LEGAL_FALLBACK;

export function useLegalDurations(): LegalDurations {
  const [v, setV] = useState<LegalDurations>(LEGAL_FALLBACK);
  useEffect(() => {
    let alive = true;
    httpsCallable(getFunctions(), "getLegalPublic")({})
      .then((r: any) => {
        const legal = r?.data?.legal || r?.data || {};
        if (!alive) return;
        const next: any = { ...LEGAL_FALLBACK };
        for (const k of Object.keys(LEGAL_FALLBACK)) {
          const n = Number((legal as any)[k]);
          if (Number.isFinite(n) && n > 0) next[k] = n;
        }
        setV(next);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  return v;
}
