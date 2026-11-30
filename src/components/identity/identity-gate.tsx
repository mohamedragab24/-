"use client";

import { useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import { useUser, useFirestore, useDoc, useMemoFirebase } from "@/firebase";
import { doc } from "firebase/firestore";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ShieldCheck } from "lucide-react";

export const IDENTITY_ACTION_LABELS: Record<string, string> = {
  create_group: "إنشاء مجموعة",
  make_offer: "تقديم عرض تفهيم",
  upload_course: "رفع كورس",
  withdraw: "سحب الأرباح",
};

/**
 * بوابة توثيق الهوية. الاستخدام:
 *   const gate = useIdentityGate();
 *   if (!gate.guard("make_offer")) return;   // يفتح نافذة الطلب لو مش موثّق
 *   ... {gate.dialog}
 * الفرض الحقيقي على الخادم/القواعد؛ دي بس للتجربة الواضحة.
 */
export function useIdentityGate() {
  const router = useRouter();
  const { user } = useUser();
  const firestore = useFirestore();
  const ref = useMemoFirebase(() => (firestore && user?.uid ? doc(firestore, "users", user.uid) : null), [firestore, user?.uid]);
  const { data: profile } = useDoc(ref);
  const [action, setAction] = useState<string | null>(null);

  const isAdmin = profile?.isAdmin === true || profile?.role === "admin";
  const verified = isAdmin || profile?.verificationStatus === "verified" || profile?.isVerified === true;
  const status: string = verified ? "verified" : (profile?.verificationStatus || "none");

  const guard = useCallback((a: string) => {
    if (!profile) return true; // لسه بيحمّل: الخادم هو اللي هيفرض
    if (verified) return true;
    setAction(a);
    return false;
  }, [profile, verified]);

  const msg = status === "pending"
    ? "طلب توثيق هويتك قيد المراجعة. هتقدر تكمّل بعد اعتماده."
    : status === "rejected"
      ? `تم رفض طلب التوثيق${profile?.verificationRejectReason ? ": " + profile.verificationRejectReason : ""}. ارفع الوثائق من جديد.`
      : "لازم توثّق هويتك الأول بصورة بطاقتك أو جواز سفرك.";

  const dialog = (
    <Dialog open={!!action} onOpenChange={(o) => { if (!o) setAction(null); }}>
      <DialogContent className="rounded-3xl text-right" dir="rtl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-black text-xl"><ShieldCheck className="text-primary" /> توثيق الهوية مطلوب</DialogTitle>
          <DialogDescription className="font-bold leading-relaxed">
            {action ? `عشان (${IDENTITY_ACTION_LABELS[action] || "تكمل"}) ` : ""}{msg}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:justify-start">
          {status !== "pending" && (
            <Button className="rounded-xl font-black" onClick={() => { setAction(null); router.push("/verify-identity"); }}>وثّق هويتك الآن</Button>
          )}
          <Button variant="outline" className="rounded-xl font-black" onClick={() => setAction(null)}>إغلاق</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  return { verified, status, guard, dialog, profile };
}
