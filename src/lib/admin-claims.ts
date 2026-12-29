"use client";

import { useCallback, useEffect, useState } from "react";
import { getIdTokenResult } from "firebase/auth";
import { useUser } from "@/firebase";

/**
 * WEB-22 — الصلاحية من التوكن (claims) مش من مقارنة الإيميل ولا من قراءة مستند المستخدم.
 *
 * - admin: أدمن كامل
 * - master: الماستر (المالك) — بياخد admin كمان
 * - staff: موظف بصلاحيات محدودة
 *
 * مفيش أي إيميل مكتوب في الواجهة. الـclaims بتتظبط من syncAdminClaims على السيرفر.
 */

export type AdminClaims = { admin: boolean; master: boolean; staff: boolean; loading: boolean };

export function useAdminClaims() {
  const { user } = useUser();
  const [state, setState] = useState<AdminClaims>({ admin: false, master: false, staff: false, loading: true });

  const read = useCallback(async (force = false) => {
    if (!user) {
      setState({ admin: false, master: false, staff: false, loading: false });
      return;
    }
    try {
      const res = await getIdTokenResult(user, force);
      const c: any = res.claims || {};
      setState({ admin: c.admin === true, master: c.master === true, staff: c.staff === true, loading: false });
    } catch (_) {
      setState({ admin: false, master: false, staff: false, loading: false });
    }
  }, [user]);

  useEffect(() => { void read(false); }, [read]);

  /** بعد أي تغيير في الرتبة: يجدّد التوكن فورًا ويرجع القيم الجديدة */
  const refresh = useCallback(async () => {
    await read(true);
    return true;
  }, [read]);

  return { ...state, refresh };
}
