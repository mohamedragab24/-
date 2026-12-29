"use client";

import { getAuth } from "firebase/auth";

/** نداء مسارات إدارة الدفع (/api/payments/admin) بتوكن المستخدم. */
async function token(): Promise<string | null> {
  const auth: any = getAuth();
  if (!auth.currentUser) {
    try {
      await Promise.race([
        typeof auth.authStateReady === "function" ? auth.authStateReady() : new Promise((r) => setTimeout(r, 1500)),
        new Promise((r) => setTimeout(r, 4000)),
      ]);
    } catch {}
  }
  const user = auth.currentUser;
  return user ? user.getIdToken() : null;
}

async function request(path: string, init: RequestInit) {
  const t = await token();
  const res = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...(t ? { Authorization: `Bearer ${t}` } : {}), ...(init.headers || {}) },
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || json?.ok === false) {
    const err: any = new Error(json?.message || `HTTP ${res.status}`);
    err.code = json?.error || `http-${res.status}`;
    throw err;
  }
  return json;
}

export async function paymentsAdminGet(view: string, params: Record<string, string | number | undefined> = {}) {
  const qs = new URLSearchParams({ view });
  Object.entries(params).forEach(([k, v]) => { if (v !== undefined && v !== "") qs.set(k, String(v)); });
  return request(`/api/payments/admin?${qs.toString()}`, { method: "GET" });
}

export async function paymentsAdminPost(body: Record<string, any>) {
  return request("/api/payments/admin", { method: "POST", body: JSON.stringify(body) });
}

export const SERVICE_LABELS: Record<string, string> = {
  course: "كورس",
  istifham: "استفهام",
  group_plan: "اشتراك مجموعة",
  group_tier: "ترقية شريحة",
  group_students: "طلاب إضافيون",
  storage_addon: "مساحة إضافية",
  refund: "استرداد",
};

export const STATUS_LABELS: Record<string, { label: string; cls: string }> = {
  pending_verification: { label: "بانتظار التأكيد", cls: "bg-amber-100 text-amber-800 border-amber-300" },
  completed: { label: "مدفوعة", cls: "bg-emerald-100 text-emerald-800 border-emerald-300" },
  rejected: { label: "مرفوضة", cls: "bg-red-100 text-red-800 border-red-300" },
  expired: { label: "منتهية", cls: "bg-zinc-100 text-zinc-700 border-zinc-300" },
  refunded: { label: "مستردة", cls: "bg-violet-100 text-violet-800 border-violet-300" },
  partially_refunded: { label: "استرداد جزئي", cls: "bg-violet-100 text-violet-800 border-violet-300" },
};

export const METHOD_LABELS: Record<string, string> = {
  card: "بطاقة بنكية",
  vodafone_cash: "فودافون كاش",
  instapay: "إنستاباي",
  bank_transfer: "تحويل بنكي",
};

export function fmtDate(v: any): string {
  try {
    const d = v?.toDate ? v.toDate() : typeof v === "number" ? new Date(v) : v ? new Date(v) : null;
    return d ? d.toLocaleString("ar-EG", { dateStyle: "short", timeStyle: "short", hour12: false, timeZone: "Africa/Cairo" }) : "—";
  } catch { return "—"; }
}
