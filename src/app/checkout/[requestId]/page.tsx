
"use client";

import { isPlausibleId } from "@/lib/ids";
import { NotFoundCard } from "@/components/not-found-card";
import { useState, useEffect, Suspense } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useUser, useFirestore, useDoc, useMemoFirebase } from "@/firebase";
import { doc, collection, getDocs, query, where } from "firebase/firestore";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { initializeFirebase } from "@/firebase";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { 
  Check,
  Smartphone, 
  CreditCard, 
  ShieldCheck, 
  Loader2, 
  CheckCircle2, 
  AlertCircle,
  ChevronRight,
  BadgeCent,
  Lock,
  ArrowRight,
  FileText,
  Download,
  Printer
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { PaymentMethodPicker } from "@/components/payment/payment-method-picker";
import { SUPPORT_MAILTO } from "@/lib/contact";

// قرار محمد (٣١ ديسمبر): الدفع عبر بوابة الدفع فقط — مفيش دفع من رصيد.
type PaymentMethod = string;

function CheckoutContent() {
  const params = useParams();
  const requestId = params?.requestId as string;
  const searchParams = useSearchParams();
  const offerId = searchParams?.get('offerId');
  const router = useRouter();
  const { user } = useUser();
  const firestore = useFirestore();
  const { toast } = useToast();

  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('');
  const [isProcessing, setIsProcessing] = useState(false);
  // وسائل الدفع المفعّلة من السيرفر (بوابات باي موب)
  const [methods, setMethods] = useState<any[]>([]);
  const [agreedTerms, setAgreedTerms] = useState(false);
  const [agreedRefund, setAgreedRefund] = useState(false);

  // وسائل الدفع المفعّلة من السيرفر (بوابات باي موب)
  useEffect(() => {
    if (!firestore) return;
    getDocs(query(collection(firestore, "paymentMethods"), where("active", "==", true)))
      .then((snap) => {
        const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        setMethods(rows);
        setPaymentMethod((cur) => cur || String(rows[0]?.id || ''));
      })
      .catch(() => setMethods([]));
  }, [firestore]);

  const requestRef = useMemoFirebase(() => {
    if (!firestore || !requestId) return null;
    return doc(firestore, "istifhams", requestId);
  }, [firestore, requestId]);

  const { data: request, isLoading: isRequestLoading } = useDoc(requestRef);

  const selectedMethod = methods.find((m) => String(m?.id) === String(paymentMethod)) || null;
  const selectedNumber = selectedMethod ? String(selectedMethod?.accountNumber || selectedMethod?.accounts?.[0]?.number || "") : "";

  const amountToPay = request?.amount || 0;
  const [commPct, setCommPct] = useState(0);
  useEffect(() => {
    if (!user?.uid) return;
    const { firebaseApp } = initializeFirebase();
    httpsCallable(getFunctions(firebaseApp, "us-central1"), "getPlatformCommission")({}).then((r: any) => setCommPct(Number(r?.data?.studentPct || 0))).catch(() => {});
  }, [user?.uid]);
  const studentFee = Math.round(amountToPay * commPct) / 100;
  const totalToPay = Math.round((amountToPay + studentFee) * 100) / 100;

  const handlePayment = async () => {
    if (!firestore || !user || !request) return;
    if (!agreedTerms || !agreedRefund) {
      toast({ variant: "destructive", title: "تنبيه", description: "يجب الموافقة على الشروط وسياسة الاسترجاع للمتابعة." });
      return;
    }

    if (!paymentMethod) {
      toast({ variant: "destructive", title: "اختر وسيلة الدفع" });
      return;
    }

    setIsProcessing(true);
    try {
      // الدفع بيتم على السيرفر عبر بوابة باي موب
      const { firebaseApp } = initializeFirebase();
      // SHR-14: مفيش إيصال ولا فاتورة — رقم عملية المزوّد بيظهر في «مدفوعاتي»
      const call = httpsCallable(getFunctions(firebaseApp, "us-central1"), "payIstifham")({ requestId, offerId, method: paymentMethod });
      const paid: any = await call;
      const res = paid?.data || paid || {};
      // بوابة أونلاين: نروح لصفحة الدفع الجاهزة
      if (res?.checkoutUrl) { window.location.href = res.checkoutUrl; return; }
      // WEB-03: مفيش بوابة → مسار الإيصال اليدوي (بيانات التحويل + رفع الإيصال) في صفحة الطلب
      if (res?.paymentId) {
        toast({ title: "تم تسجيل الطلب", description: "حوّل المبلغ على الحساب الظاهر في صفحة الطلب وارفع الإيصال هناك." });
        window.location.href = `/order-complete?paymentId=${encodeURIComponent(String(res.paymentId))}`;
        return;
      }
      toast({ title: "تم تسجيل عملية الدفع", description: "بتتأكد خلال لحظات وتظهر في «مدفوعاتي» برقم عملية المزوّد." });
      window.location.href = "/payments";
    } catch (e: any) {
      toast({ variant: "destructive", title: "خطأ في الدفع", description: e?.message && e.message !== "internal" ? e.message : undefined });
    } finally {
      setIsProcessing(false);
    }
  };

  if (isRequestLoading) return <div className="p-20 text-center animate-pulse font-black">جاري التحميل...</div>;
  if (!request) return (
    <NotFoundCard
      title={isPlausibleId(requestId) ? "الاستفهام غير موجود" : "رابط الدفع غير صحيح"}
      note={isPlausibleId(requestId) ? "الاستفهام اللي بتحاول تدفعه مش موجود. راجع طلباتك وافتح العرض تاني." : "المعرّف في الرابط ناقص أو مش صالح. ادخل على الطلب من قايمة طلباتك وبعدين اختار العرض."}
      href="/requests"
      action="رجوع لطلباتي"
    />
  );

  return (
    <div className="p-6 md:p-10 max-w-5xl mx-auto space-y-10" dir="rtl">
      <div className="border-r-8 border-primary pr-6">
        <h1 className="text-4xl font-black font-headline">إتمام الدفع الآمن</h1>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-10">
        <Card className="rounded-[2.5rem] shadow-xl bg-white p-8 space-y-8 h-fit border-2">
          <div className="space-y-4 text-right">
            <Label className="text-zinc-400 font-black text-[10px] uppercase">ملخص الطلب</Label>
            <h4 className="font-black text-xl text-zinc-800 leading-tight">{request.title}</h4>
          </div>
          <div className="pt-6 border-t border-dashed flex justify-between items-center">
            <span className="text-zinc-400 font-black">{studentFee > 0 ? "السعر" : "المبلغ"}</span>
            <span className="text-3xl font-black text-primary">{amountToPay} <span className="text-sm">ج.م</span></span>
          </div>
          {studentFee > 0 && (
            <>
              <div className="flex justify-between items-center text-sm font-black text-zinc-500"><span>رسوم المنصة ({commPct}%)</span><span>{studentFee} ج.م</span></div>
              <div className="pt-4 border-t border-dashed flex justify-between items-center"><span className="text-zinc-400 font-black">الإجمالي</span><span className="text-3xl font-black text-primary">{totalToPay} <span className="text-sm">ج.م</span></span></div>
            </>
          )}
        </Card>

        <div className="lg:col-span-2 space-y-8">
          <Card className="rounded-[3rem] shadow-2xl bg-white p-8 md:p-12 space-y-10 border-2 text-right">
            <div className="space-y-6">
              <h3 className="text-2xl font-black flex items-center gap-3 justify-end">
                اختر وسيلة الدفع <Lock className="text-zinc-300" size={20} />
              </h3>
              
              <PaymentMethodPicker methods={methods} value={paymentMethod} onChange={(v) => setPaymentMethod(v as PaymentMethod)} />

              {methods.length > 0 && (
                <div className="rounded-2xl border-2 border-dashed p-4 space-y-1 text-right bg-zinc-50/60">
                  <p className="text-xs font-black text-zinc-500">وسائل الدفع المتاحة ({methods.length})</p>
                  <p className="text-sm font-black text-zinc-800" dir="auto">
                    {methods.map((m) => String(m?.name || m?.providerName || m?.id || "")).filter(Boolean).join(" · ")}
                  </p>
                </div>
              )}

              {methods.length === 0 && (
                <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-5 space-y-3 text-right">
                  <p className="font-black text-amber-900 flex items-center gap-2 justify-end"><AlertCircle size={18} /> مفيش بوابة دفع أونلاين مفعّلة حاليًا</p>
                  <p className="text-sm font-bold text-amber-900 leading-relaxed">
                    الدفع بيتم بتحويل يدوي: حوّل <span className="font-black">{totalToPay} ج.م</span> على حساب المنصة، وبعدها ابعت صورة الإيصال
                    من صفحة الطلب أو من صفحة الدعم مع رقم الاستفهام. الإدارة بتراجع الإيصال وبتفعّل الجلسة.
                  </p>
                  <ol className="text-sm font-bold text-amber-900 space-y-1 list-decimal pr-5">
                    <li>اطلب حساب التحويل من الدعم (فودافون كاش / إنستا باي / تحويل بنكي).</li>
                    <li>حوّل المبلغ بالظبط من رقمك المسجل على المنصة.</li>
                    <li>ارفع صورة أو PDF للإيصال، أو ابعته للدعم برقم الاستفهام.</li>
                  </ol>
                  <div className="flex flex-wrap gap-2 justify-end">
                    <Button asChild variant="outline" className="rounded-xl font-black"><Link href="/support">صفحة الدعم</Link></Button>
                    <Button asChild variant="ghost" className="rounded-xl font-black"><a href={SUPPORT_MAILTO}>مراسلة الدعم</a></Button>
                  </div>
                </div>
              )}

              {selectedNumber && (
                <p className="text-sm font-black text-primary" dir="auto">
                  حساب {selectedMethod?.name || "التحويل"}: <span className="font-mono" dir="ltr">{selectedNumber}</span>
                </p>
              )}
            </div>

            <div className="space-y-6 p-8 bg-zinc-50 rounded-[2.5rem] border-2 border-dashed">
              <div className="flex items-start gap-4 flex-row-reverse">
                <Checkbox id="terms" checked={agreedTerms} onCheckedChange={(v) => setAgreedTerms(!!v)} className="mt-1" />
                <Label htmlFor="terms" className="text-sm font-bold text-zinc-600 leading-relaxed cursor-pointer select-none">
                  أوافق على <Link href="/terms" target="_blank" className="text-primary underline">شروط الاستخدام</Link> الخاصة بالمنصة.
                </Label>
              </div>
              <div className="flex items-start gap-4 flex-row-reverse">
                <Checkbox id="refund" checked={agreedRefund} onCheckedChange={(v) => setAgreedRefund(!!v)} className="mt-1" />
                <Label htmlFor="refund" className="text-sm font-bold text-zinc-600 leading-relaxed cursor-pointer select-none">
                  أوافق على <Link href="/refund-policy" target="_blank" className="text-primary underline">سياسة الاسترجاع</Link> (حق الاسترداد خلال 14 يوماً).
                </Label>
              </div>
            </div>

            <Button 
              disabled={isProcessing} 
              onClick={handlePayment} 
              className="w-full h-24 rounded-[2.5rem] text-3xl font-black bg-primary shadow-2xl hover:scale-[1.02] transition-all"
            >
              {isProcessing ? <><Loader2 className="ml-3 animate-spin" /> جاري التأمين...</> : "تأكيد الدفع الآن"}
            </Button>
          </Card>
        </div>
      </div>
    </div>
  );
}

export default function CheckoutPage() {
  return (
    <Suspense fallback={<div className="p-20 text-center animate-pulse font-black">جاري تحميل بوابة الدفع...</div>}>
      <CheckoutContent />
    </Suspense>
  );
}
