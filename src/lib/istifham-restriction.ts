"use client";

import { useEffect, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { useFirestore, useUser } from "@/firebase";

/**
 * تقييد تقديم العروض (ج-٣ على السيرفر · ج-٧ على الويب).
 *
 * التقييد بيتقرا من مستند المستخدم نفسه: users/{uid}.istifhamCancelRestriction،
 * ومش محتاج دالة جديدة. التقييد بينتهي لوحده بالمقارنة مع untilMs،
 * فالشروط هنا هي نفس شرط القواعد: active === true && untilMs > now.
 */
export type CancelRestriction = {
  active?: boolean;
  sinceMs?: number;
  untilMs?: number;
  count?: number;
  windowDays?: number;
  type?: string;
};

export function restrictionActive(rec: CancelRestriction | null | undefined, nowMs: number = Date.now()): boolean {
  return !!rec && rec.active === true && Number(rec.untilMs || 0) > nowMs;
}

export function restrictionDaysLeft(untilMs: number, nowMs: number = Date.now()): number {
  const ms = Number(untilMs || 0);
  if (!ms || ms <= nowMs) return 0;
  return Math.max(1, Math.ceil((ms - nowMs) / 86400000));
}

export function useIstifhamCancelRestriction() {
  const firestore = useFirestore();
  const { user } = useUser();
  const [rec, setRec] = useState<CancelRestriction | null>(null);

  useEffect(() => {
    if (!firestore || !user?.uid) { setRec(null); return; }
    const unsub = onSnapshot(
      doc(firestore, "users", user.uid),
      (snap) => {
        const data: any = snap.data() || {};
        setRec((data.istifhamCancelRestriction || null) as CancelRestriction | null);
      },
      () => setRec(null)
    );
    return () => unsub();
  }, [firestore, user?.uid]);

  const untilMs = Number(rec?.untilMs || 0);
  return { restriction: rec, active: restrictionActive(rec), untilMs, daysLeft: restrictionDaysLeft(untilMs) };
}
