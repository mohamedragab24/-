
"use client";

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
  Wallet, 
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

// قرار محمد (٣٠ ديسمبر): المحفظة رجعت كوسيلة دفع، وشحنها عبر باي موب.
// وسائل الدفع = المحفظة + بوابات باي موب المفعّلة. اللي اتشال هي الطرق القديمة (فودافون كاش/تحويل بإيصال).
type PaymentMethod = 'wallet' | (string & {});

function CheckoutContent() {
  const params = useParams();
  const requestId = params?.requestId as string;
  const searchParams = useSearchParams();
  const offerId = searchParams?.get('offerId');
  const router = useRouter();
  const { user } = useUser();
  const firestore = useFirestore();
  const { toast } = useToast();

  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('wallet');
  const [isProcessing, setIsProcessing] = useState(false);
  // وسائل الدفع المفعّلة من السيرفر (بوابات باي موب) + خيار المحفظة
  const [methods, setMethods] = useState<any[]>([]);
  const [agreedTerms, setAgreedTerms] = useState(false);
  const [agreedRefund, setAgreedRefund] = useState(false);

  // وسائل الدفع المفعّلة من السيرفر (بوابات باي موب)
  useEffect(() => {
    if (!firestore) return;
    getDocs(query(collection(firestore, "paymentMethods"), where("active", "==", true)))
      .then((snap) => setMethods(snap.docs.map((d) => ({ id: d.id, ...d.data() }))))
      .catch(() => setMethods([]));
  }, [firestore]);

  // رصيد المحفظة من السيرفر (getMyWallet) — مش قراءة مباشرة من المستند
  const [walletBalance, setWalletBalance] = useState(0);
  const [walletCurrency, setWalletCurrency] = useState("EGP");
  useEffect(() => {
    if (!user?.uid) return;
    let ok = true;
    const { firebaseApp } = initializeFirebase();
    httpsCallable(getFunctions(firebaseApp, "us-central1"), "getMyWallet")({})
      .then((r: any) => {
        const d = r?.data || r || {};
        if (!ok) return;
        setWalletBalance(Number(d.balance || 0));
        setWalletCurrency(String(d.currency || "EGP"));
      })
      .catch(() => { if (ok) setWalletBalance(0); });
    return () => { ok = false; };
  }, [user?.uid]);

  const requestRef = useMemoFirebase(() => {
    if (!firestore || !requestId) return null;
    return doc(firestore, "istifhams", requestId);
  }, [firestore, requestId]);

  const { data: request, isLoading: isRequestLoading } = useDoc(requestRef);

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

    // التحقق النهائي من الرصيد على السيرفر — ده فحص سريع للواجهة بس
    if (paymentMethod === 'wallet' && walletBalance < totalToPay) {
      toast({ variant: "destructive", title: "الرصيد غير كافٍ", description: `المطلوب ${totalToPay} ج.م ورصيدك ${walletBalance} ج.م. اشحن المحفظة عبر باي موب الأول.` });
      return;
    }

    setIsProcessing(true);
    try {
      // الدفع يتم في السيرفر: من المحفظة أو من بوابة باي موب حسب الاختيار
      const { firebaseApp } = initializeFirebase();
      // SHR-14: مفيش إيصال ولا فاتورة — رقم عملية المزوّد بيظهر في «مدفوعاتي» و«عمليات الدفع الخاصة بي»
      // المحفظة: payFromWallet (السعر بيتحسب على السيرفر، خصم + دفتر + تفعيل في ترانزاكشن واحدة)
      // البوابات: payIstifham بمعرّف بوابة باي موب
      const call = paymentMethod === 'wallet'
        ? httpsCallable(getFunctions(firebaseApp, "us-central1"), "payFromWallet")({ service: 'istifham', refId: requestId, meta: { offerId } })
        : httpsCallable(getFunctions(firebaseApp, "us-central1"), "payIstifham")({ requestId, offerId, method: paymentMethod });
      const paid: any = await call;
      const res = paid?.data || paid || {};
      if (res?.checkoutUrl) { window.location.href = res.checkoutUrl; return; }
      toast({ title: "تم تسجيل عملية الدفع", description: "بتتأكد خلال لحظات وتظهر في «مدفوعاتي» برقم عملية المزوّد." });
      window.location.href = "/payments";
    } catch (e: any) {
      toast({ variant: "destructive", title: "خطأ في الدفع", description: e?.message && e.message !== "internal" ? e.message : undefined });
    } finally {
      setIsProcessing(false);
    }
  };

  if (isRequestLoading) return <div className="p-20 text-center animate-pulse font-black">جاري التحميل...</div>;
  if (!request) return <div className="p-20 text-center font-bold text-red-500">الاستفهام غير موجود.</div>;

  return (
    <div className="p-6 md:p-10 max-w-5xl mx-auto space-y-10" dir="rtl">
      <div className="border-r-8 border-primary pr-6">
        <h1 className="text-4xl font-black font-headline">إتمام الدفع الآمن</h1>
        <p className="text-muted-foreground text-lg">أنت على وشك تفعيل غرفتك التعليمية الخاصة.</p>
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
              
              {/* المحفظة أول خيار، وتحتها بوابات باي موب المفعّلة */}
              <button
                type="button"
                onClick={() => setPaymentMethod('wallet')}
                className={`w-full flex items-center gap-3 p-4 rounded-2xl border-2 bg-white text-right transition ${paymentMethod === 'wallet' ? 'border-primary/60 shadow-sm' : 'border-zinc-200 hover:border-zinc-300'}`}
              >
                <span className="h-11 w-11 rounded-xl flex items-center justify-center shrink-0 bg-gradient-to-br from-blue-500 to-indigo-600 text-white">
                  <Wallet className="h-6 w-6" />
                </span>
                <span className="flex-1">
                  <span className="block font-black text-base text-zinc-900">المحفظة</span>
                  <span className="block text-xs font-bold text-zinc-500">
                    رصيدك: {walletBalance} {walletCurrency === "EGP" ? "ج.م" : walletCurrency}
                    {walletBalance < totalToPay ? ` — ناقص ${(Math.round((totalToPay - walletBalance) * 100) / 100)} ج.م` : ''}
                  </span>
                </span>
                <span className={`h-6 w-6 rounded-full border-2 flex items-center justify-center shrink-0 ${paymentMethod === 'wallet' ? 'border-primary bg-primary' : 'border-zinc-300 bg-white'}`}>
                  {paymentMethod === 'wallet' && <Check className="h-3.5 w-3.5 text-white" />}
                </span>
              </button>
              {paymentMethod === 'wallet' && walletBalance < totalToPay && (
                <Link href="/wallet" className="block text-sm font-black text-primary underline text-center">
                  اشحن المحفظة عبر باي موب
                </Link>
              )}

              <PaymentMethodPicker methods={methods} value={paymentMethod} onChange={(v) => setPaymentMethod(v as PaymentMethod)} />
              {methods.length === 0 && <p className="text-sm font-bold text-zinc-500">مفيش بوابة دفع مفعّلة حاليًا — تقدر تدفع من المحفظة، أو تواصل مع الدعم.</p>}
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
