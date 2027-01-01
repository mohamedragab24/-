"use client";

/**
 * WEB-17 — الصلاحية في الواجهة بتتقرر من التوكن (claims) اللي السيرفر بيحطها في
 * syncAdminClaims: `admin` للأدمن الكامل و`master` للمالك. مفيش أي مقارنة إيميل
 * مكتوب في صفحة، ومفيش قايمة إيميلات في كود الواجهة.
 */
import { useEffect, useState } from "react";
import { useUser } from "@/firebase";

export type AdminClaims = { admin: boolean; master: boolean };

export function useAdminClaims() {
  const { user, isUserLoading } = useUser();
  const [claims, setClaims] = useState<AdminClaims | null>(null);

  useEffect(() => {
    if (isUserLoading) return;
    if (!user) { setClaims({ admin: false, master: false }); return; }
    let alive = true;
    (user as any).getIdTokenResult()
      .then((r: any) => {
        if (!alive) return;
        setClaims({ admin: r?.claims?.admin === true, master: r?.claims?.master === true });
      })
      .catch(() => { if (alive) setClaims({ admin: false, master: false }); });
    return () => { alive = false; };
  }, [user, isUserLoading]);

  return {
    claims,
    isMaster: claims?.master === true,
    isAdminClaim: claims?.admin === true || claims?.master === true,
    claimsLoading: isUserLoading || claims === null,
  };
}
