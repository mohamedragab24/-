"use client";

import { Firestore, doc } from "firebase/firestore";
import { useUser, useFirestore, useDoc, useMemoFirebase } from "@/firebase";
import { getFunctions, httpsCallable } from "@/lib/fn-client";

/** هوية المسؤول الحالي لاستخدامها عند تسجيل الإجراءات الإدارية. */
export function useAdminActor(): { uid: string | null; fullName: string | null; email: string | null } {
  const { user } = useUser();
  const firestore = useFirestore();
  const ref = useMemoFirebase(() => (firestore && user?.uid) ? doc(firestore, "users", user.uid) : null, [firestore, user?.uid]);
  const { data: profile } = useDoc(ref);
  return {
    uid: user?.uid || null,
    fullName: (profile as any)?.fullName || null,
    email: user?.email || null,
  };
}

/**
 * تسجيل إجراء إداري في سجل adminLogs مع بيانات المسؤول المنفّذ.
 * تظهر هذه السجلات في صفحة «إشعارات الأدمن» (/admin/logs) بشكل لحظي.
 */
export type AdminActor = {
  uid?: string | null;
  fullName?: string | null;
  email?: string | null;
} | null | undefined;

export async function logAdminActivity(
  firestore: Firestore | null | undefined,
  actor: AdminActor,
  entry: {
    action: string;
    targetUserId?: string;
    targetUserName?: string;
    details?: string;
    amount?: number;
  }
) {
  // N6: adminLogs create ممنوع من المتصفح — السجل بيتكتب من دالة adminLogAction
  if (!firestore) return;
  const details = [entry.details, entry.targetUserName ? `الحساب: ${entry.targetUserName}` : "",
    entry.amount != null ? `المبلغ: ${entry.amount}` : "", actor?.email ? `المنفّذ: ${actor.email}` : ""]
    .filter(Boolean).join(" · ");
  try {
    await httpsCallable(getFunctions(), "adminLogAction")({
      action: entry.action,
      targetType: entry.targetUserId ? "user" : "ui",
      targetId: entry.targetUserId || null,
      details,
    });
  } catch (e) {
    // التسجيل لا يوقف العملية الأساسية
    console.warn("admin activity log failed", e);
  }
}
