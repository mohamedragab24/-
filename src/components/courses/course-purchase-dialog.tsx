"use client";

import React, { useEffect, useState } from "react";
import { 
  Dialog, 
  DialogContent, 
  DialogHeader, 
  DialogTitle, 
  DialogDescription,
  DialogFooter 
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { 
  CreditCard, 
  Wallet, 
  CheckCircle2, 
  ShieldCheck, 
  Lock, 
  Sparkles,
  ArrowLeft
} from "lucide-react";
import { Course } from "@/lib/types";
import { isUserEnrolled, syncPurchasedCourses } from "@/lib/courses-data";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { getAuth } from "firebase/auth";
import { collection, doc, getDocs, getDoc, getFirestore, query, where } from "firebase/firestore";
import { initializeFirebase, useFirestore, useUser, useMemoFirebase, useDoc, useCollection } from "@/firebase";
import { useToast } from "@/hooks/use-toast";
import { useAppGate } from "@/components/app-gate";
import { useRouter } from "next/navigation";
import { R2MediaImage } from "@/components/r2-media-image";

interface CoursePurchaseDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  course: Course | null;
  studentId?: string;
  studentName?: string;
  studentEmail?: string;
  currentBalance?: number;
  onPurchaseSuccess?: () => void;
}

/** يوحّد حسابات الاستقبال: accounts[] الجديدة أو accountNumber القديمة */

export function CoursePurchaseDialog({
  open,
  onOpenChange,
  course,
  studentId = "current-student-id",
  studentName = "مستفهم منصة فهمت",
  studentEmail = "student@fahemt.online",
  currentBalance,
  onPurchaseSuccess
}: CoursePurchaseDialogProps) {
  const { toast } = useToast();
  const appGate = useAppGate();
  const router = useRouter();
  const { user } = useUser();
  const firestore = useFirestore();
  const walletRef = useMemoFirebase(() => (firestore && user?.uid) ? doc(firestore, "wallets", user.uid) : null, [firestore, user?.uid]);
  const userRef = useMemoFirebase(() => (firestore && user?.uid) ? doc(firestore, "users", user.uid) : null, [firestore, user?.uid]);
  const { data: liveWallet } = useDoc(walletRef);
  const { data: liveProfile } = useDoc(userRef);
  const txQuery = useMemoFirebase(() => (firestore && user?.uid) ? collection(firestore, "users", user.uid, "transactions") : null, [firestore, user?.uid]);
  const { data: liveTransactions } = useCollection(txQuery);
  // نفس طريقة حساب الرصيد في صفحة المحفظة: السجل هو المصدر الأخير عند غياب wallets/users.balance
  const ledgerBalance = (liveTransactions || []).reduce((acc: number, tx: any) => {
    if (["rejected", "pending", "cancelled"].includes(String(tx.status || ""))) return acc;
    const n = Number(tx.amount || 0);
    return ["deposit", "earning", "refund"].includes(String(tx.type || "")) ? acc + n : acc - n;
  }, 0);

  const [paymentMethod, setPaymentMethod] = useState<string>("paymob");
  const [isProcessing, setIsProcessing] = useState(false);
  const [paymentPhone, setPaymentPhone] = useState("");
  const [walletBalance, setWalletBalance] = useState(Number(currentBalance ?? 0));
  useEffect(() => {
    if (typeof currentBalance === "number") setWalletBalance(currentBalance);
  }, [currentBalance]);

  useEffect(() => {
    const hasValue = (v: any) => v !== undefined && v !== null && Number.isFinite(Number(v));
    const wallet = liveWallet?.balance;
    const legacy = liveProfile?.balance;
    if (hasValue(wallet)) setWalletBalance(Math.round(Number(wallet) * 100) / 100);
    else if (hasValue(legacy)) setWalletBalance(Math.round(Number(legacy) * 100) / 100);
    else setWalletBalance(Math.round(ledgerBalance * 100) / 100);
  }, [liveWallet?.balance, liveProfile?.balance, ledgerBalance]);

  if (!course) return null;

  const isAlreadyBought = isUserEnrolled(course.id, studentId);
  const isOwner = course.instructorId === studentId;

  const purchaseStopped = (course as any).purchaseEnabled === false;

  const handleConfirmPurchase = async (skipGate?: unknown) => {
    if (purchaseStopped) {
      toast({ variant: "destructive", title: "الشراء متوقف", description: "شراء هذا الكورس متوقف حاليًا." });
      return;
    }
    if (isAlreadyBought) {
      toast({
        variant: "destructive",
        title: "غير مسموح",
        description: "أنت مشترك بالفعل في هذا الكورس ولديك صلاحية مشاهدته."
      });
      return;
    }

    if (isOwner) {
      toast({
        variant: "destructive",
        title: "غير مسموح",
        description: "لا يمكنك شراء كورس قمت بنشره بنفسك."
      });
      return;
    }

    if (skipGate !== true && !appGate.guard("course", () => handleConfirmPurchase(true))) return;

    setIsProcessing(true);
    try {
      const { firebaseApp } = initializeFirebase();
      const functions = getFunctions(firebaseApp, "us-central1");
      if (paymentMethod === "balance") {
        // الدفع من رصيد المحفظة — السعر والتفعيل على السيرفر
        const res: any = await httpsCallable(functions, "payFromWallet")({ service: "course", refId: course.id, source: "web" });
        const d = res?.data || res || {};
        setIsProcessing(false);
        toast({ title: "تم شراء الكورس من رصيدك", description: `المتبقي في محفظتك ${d.balance ?? ""} ج.م` });
        onOpenChange(false);
        if (onPurchaseSuccess) onPurchaseSuccess();
        router.push(`/courses/${course.id}`);
        return;
      }
      // باي موب: نيّة دفع والكورس بيتفعّل بعد التأكيد
      const purchaseCourse = httpsCallable(functions, "purchaseCourse");
      const result: any = await purchaseCourse({ courseId: course.id, source: "web", method: "card" });
      const data = result?.data || result || {};
      if (!data?.ok) throw new Error("purchase_failed");
      setIsProcessing(false);
      onOpenChange(false);
      if (data?.checkoutUrl) { window.location.href = data.checkoutUrl; return; }
      toast({ title: "تم تسجيل الطلب", description: "هيتفعّل الكورس بعد تأكيد الدفع." });
      const paymentId = String(data?.paymentId || "");
      router.push(paymentId ? `/order-complete?paymentId=${encodeURIComponent(paymentId)}` : `/courses/${course.id}`);
    } catch (error: any) {
      console.error("purchaseCourse failed", error);
      setIsProcessing(false);
      const code = String(error?.code || "");
      const generic = code.endsWith("/internal") || error?.message === "internal";
      toast({
        variant: "destructive",
        title: "تعذر إتمام الشراء",
        description: generic
          ? "تعذر الاتصال بخدمة الشراء. تأكد من نشر دوال Firebase (purchaseCourse) ثم حاول مرة أخرى."
          : error?.message || "حاول مرة أخرى.",
      });
    }
  };

  return (
    <>
    {appGate.modal}
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl p-6 md:p-8 rounded-[2rem]" dir="rtl">
        <DialogHeader className="text-right space-y-2">
          <DialogTitle className="text-2xl font-black text-zinc-900 flex items-center gap-2">
            <Lock className="text-primary h-6 w-6" />
            {isAlreadyBought ? "أنت مشترك بالفعل في الكورس" : isOwner ? "أنت صاحب هذا الكورس" : "شراء الكورس وتفعيل المشاهدة الفورية"}
          </DialogTitle>
          <DialogDescription className="text-zinc-500 font-bold">
            مشاهدة مباشرة ومحمية داخل منصة فهمت بالجنيه المصري.
          </DialogDescription>
        </DialogHeader>

        {isAlreadyBought ? (
          <div className="py-6 text-center space-y-5">
            <div className="w-16 h-16 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto shadow-inner">
              <CheckCircle2 className="w-9 h-9" />
            </div>
            <div className="space-y-2">
              <h4 className="font-black text-xl text-zinc-900">أنت مشترك بالفعل في هذا الكورس!</h4>
              <p className="text-sm text-zinc-600 font-bold max-w-md mx-auto leading-relaxed">
                لا يمكن إعادة شراء كورس قمت بالاشتراك فيه مسبقاً. كافة أجزاء وفيديوهات الكورس مفتوحة ومتاحة لك للمشاهدة في أي وقت.
              </p>
            </div>
            <Button
              onClick={() => {
                onOpenChange(false);
                router.push(`/courses/${course.id}`);
              }}
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-black rounded-xl px-8 h-12 gap-2 shadow-md"
            >
              الانتقال لمشاهدة جميع الدروس الآن
              <ArrowLeft className="w-4 h-4" />
            </Button>
          </div>
        ) : isOwner ? (
          <div className="py-6 text-center space-y-5">
            <div className="w-16 h-16 rounded-full bg-primary/10 text-primary flex items-center justify-center mx-auto shadow-inner">
              <Sparkles className="w-9 h-9" />
            </div>
            <div className="space-y-2">
              <h4 className="font-black text-xl text-zinc-900">أنت ناشر ومفهم هذا الكورس!</h4>
              <p className="text-sm text-zinc-600 font-bold max-w-md mx-auto leading-relaxed">
                لا يمكن للمفهم شراء كورسه الخاص. يمكنك معاينة المحتوى وتعديل الدروس ومتابعة إحصائيات الطلاب والمبيعات.
              </p>
            </div>
            <Button
              onClick={() => {
                onOpenChange(false);
                router.push(`/courses/${course.id}`);
              }}
              className="bg-primary hover:bg-primary/90 text-white font-black rounded-xl px-8 h-12 gap-2 shadow-md"
            >
              معاينة الكورس وإدارته
              <ArrowLeft className="w-4 h-4" />
            </Button>
          </div>
        ) : (
          <div className="space-y-6 py-4">
            {/* بطاقة ملخص الكورس */}
            <div className="flex gap-4 p-4 bg-zinc-50 dark:bg-zinc-800/50 rounded-2xl border text-right">
              <R2MediaImage
                src={course.coverUrl}
                alt={course.title}
                className="w-24 h-24 rounded-xl object-cover shrink-0 border"
              />
              <div className="space-y-1.5 flex-1">
                <Badge className="bg-primary/10 text-primary border-none text-[10px] font-bold">
                  {course.category}
                </Badge>
                <h4 className="font-black text-base text-zinc-900 dark:text-white line-clamp-2 leading-snug">
                  {course.title}
                </h4>
                <p className="text-xs text-zinc-500 font-bold">
                  بواسطة: {course.instructorName} • {(Array.isArray(course.lessons) ? course.lessons.length : 0)} دروس
                </p>
              </div>
            </div>

            {purchaseStopped && (
              <div className="p-4 rounded-2xl bg-red-50 border border-red-200 text-right text-sm font-black text-red-700">شراء هذا الكورس متوقف حاليًا.</div>
            )}

            {/* اختيار طريقة الدفع */}
            <div className="space-y-3 text-right">
              <h5 className="font-black text-sm text-zinc-800">طريقة الدفع:</h5>

              <div className="space-y-3">
                <div onClick={() => setPaymentMethod("balance" as any)} className={`p-4 rounded-2xl border-2 cursor-pointer transition-all ${paymentMethod === "balance" ? "border-primary bg-primary/5 shadow-sm" : "border-zinc-200 hover:border-zinc-300"}`}>
                  <div className="flex items-center justify-between mb-1"><span className="font-black text-sm text-zinc-900">محفظة فهمت</span><Wallet className="w-5 h-5 text-primary" /></div>
                  <p className="text-xs text-zinc-500 font-bold">الرصيد المتاح: {walletBalance} ج.م</p>
                </div>
                <div onClick={() => setPaymentMethod("paymob" as any)} className={`p-4 rounded-2xl border-2 cursor-pointer transition-all ${paymentMethod === "paymob" ? "border-primary bg-primary/5 shadow-sm" : "border-zinc-200 hover:border-zinc-300"}`}>
                  <div className="flex items-center justify-between mb-1"><span className="font-black text-sm text-zinc-900">باي موب</span><CreditCard className="w-5 h-5 text-primary" /></div>
                  <p className="text-xs text-zinc-500 font-bold">بطاقة أو محفظة إلكترونية — هيتحوّل على صفحة الدفع الآمنة.</p>
                </div>
              </div>
            </div>

            {/* تفاصيل الحساب والإجمالي بالجنيه المصري */}
            <div className="p-4 bg-zinc-100 dark:bg-zinc-800 rounded-2xl space-y-2 text-right">
              <div className="flex items-center justify-between text-sm font-bold text-zinc-600">
                <span>سعر الكورس:</span>
                <span className="font-mono">{course.price} ج.م</span>
              </div>
              <div className="flex items-center justify-between text-sm font-bold text-zinc-600">
                <span>رسوم المشاهدة والحماية:</span>
                <span className="text-emerald-600 font-bold">مجاناً (0 ج.م)</span>
              </div>
              <div className="border-t pt-2 flex items-center justify-between font-black text-lg text-zinc-900 dark:text-white">
                <span>الإجمالي المطلوب:</span>
                <span className="font-mono text-primary text-xl">{course.price} ج.م</span>
              </div>
            </div>

            {/* رسالة الأمان */}
            <div className="flex items-center gap-2 text-xs font-bold text-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 p-3 rounded-xl">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>عند الشراء يفتح لك باقي أجزاء وفيديوهات الكورس فوراً داخل المنصة.</span>
            </div>

            <DialogFooter className="flex flex-row items-center justify-between pt-2 border-t gap-3">
              <Button variant="outline" onClick={() => onOpenChange(false)} className="rounded-xl font-bold">
                إلغاء
              </Button>

              <Button
                onClick={handleConfirmPurchase}
                disabled={isProcessing || purchaseStopped || (paymentMethod === "balance" && walletBalance < Number(course.price || 0))}
                className="bg-primary hover:bg-primary/90 text-white font-black rounded-xl px-8 h-12 text-base gap-2"
              >
                {isProcessing ? "جارٍ تسجيل الطلب..." : `تأكيد الشراء (${course.price} ج.م)`}
                <ArrowLeft className="w-4 h-4" />
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
    </>
  );
}
