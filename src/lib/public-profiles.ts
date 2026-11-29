"use client";

import { useEffect, useMemo, useState } from "react";
import { getFunctions, httpsCallable } from "@/lib/fn-client";

/** بيانات عامة فقط (بدون إيميل/موبايل) من الخادم بدل قراءة users مباشرة. */
export function usePublicProfiles(args: { ids?: string[]; role?: string } | null) {
  const key = useMemo(() => {
    if (!args) return "";
    if (args.role) return "role:" + args.role;
    const ids = Array.from(new Set((args.ids || []).filter(Boolean))).sort();
    return ids.length ? "ids:" + ids.join(",") : "";
  }, [args?.role, (args?.ids || []).join(",")]);
  const [data, setData] = useState<any[] | null>(null);
  const [isLoading, setLoading] = useState(false);
  useEffect(() => {
    if (!key) { setData(key === "" ? [] : null); return; }
    let live = true;
    setLoading(true);
    const payload = key.startsWith("role:") ? { role: key.slice(5) } : { ids: key.slice(4).split(",") };
    httpsCallable(getFunctions(), "getPublicProfiles")(payload)
      .then((r: any) => { if (live) setData(r?.data?.profiles || []); })
      .catch(() => { if (live) setData([]); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [key]);
  return { data, isLoading: isLoading || (!!key && data === null) };
}
