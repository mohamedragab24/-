"use client";

import { useEffect, useState } from "react";
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from "@/lib/contact";
import Link from "next/link";
import { getAuth, EmailAuthProvider, reauthenticateWithCredential } from "firebase/auth";
import { useUser } from "@/firebase";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { Trash2, ShieldAlert, CheckCircle2, Loader2, Mail, Clock } from "lucide-react";

const PHRASE = "حذف حسابي";
const DELETION_DAYS = 14;
type Pre = { canDelete: boolean; blockers: { code: string; message: string }[]; warnings: string[]; balance: number };
type Status = { status: "none" | "pending" | "blocked"; scheduledForMs: number; canCancel: boolean };

export default function DeleteAccountPage() {
  const { user, isUserLoading } = useUser();
  const { toast } = useToast();
  const [pre, setPre] = useState<Pre | null>(null);
  const [loadingPre, setLoadingPre] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [codeInfo, setCodeInfo] = useState("");
  const [busy, setBusy] = useState(false);
  // ب-١١: طلب مجدول + عداد + إلغاء
  const [scheduledForMs, setScheduledForMs] = useState(0);
  const [pending, setPending] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  // طلب بدون تسجيل دخول
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [note, setNote] = useState("");
  const [sent, setSent] = useState(false);
  const [sending, setSending] = useState(false);

  const hasPassword = !!user?.providerData?.some((p: any) => p.providerId === "password");

  // العدّاد بيتحدّث كل دقيقة
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(() => setNowMs(Date.now()), 60000);
    return () => clearInterval(t);
  }, [pending]);

  const runPreflight = () => {
    setLoadingPre(true);
    httpsCallable(getFunctions(), "getDeletionPreflight")({})
      .then((r: any) => setPre(r.data))
      .catch((e: any) => toast({ variant: "destructive", title: "تعذّر فحص الحساب", description: e?.message || "" }))
      .finally(() => setLoadingPre(false));
  };

  // عند فتح الصفحة: حالة الحذف الأول — لو pending بتتعرض البطاقة دي بدل الفحص المسبق وزر الحذف
  useEffect(() => {
    if (!user) { setPre(null); setPending(false); setScheduledForMs(0); return; }
    httpsCallable(getFunctions(), "getDeletionStatus")({})
      .then((r: any) => {
        const d = (r.data || {}) as Status;
        if (d.status === "pending") {
          setPending(true);
          setScheduledForMs(Number(d.scheduledForMs || 0));
        } else {
          setPending(false);
          setScheduledForMs(0);
          runPreflight();
        }
      })
      .catch(() => runPreflight());
  }, [user?.uid]); // eslint-disable-line react-hooks/exhaustive-deps

  const daysLeft = scheduledForMs > 0 ? Math.max(0, Math.ceil((scheduledForMs - nowMs) / 86400000)) : DELETION_DAYS;
  const scheduledDate = scheduledForMs ? new Date(scheduledForMs).toLocaleDateString("ar-EG") : "";

  // خطوة ١: كود التأكيد على الإيميل
  const requestCode = async () => {
    setBusy(true);
    try {
      const auth = getAuth();
      if (hasPassword) {
        if (!password) { toast({ variant: "destructive", title: "اكتب كلمة السر" }); setBusy(false); return; }
        await reauthenticateWithCredential(auth.currentUser as any, EmailAuthProvider.credential(auth.currentUser!.email!, password));
        // توكن جديد بعد إعادة الدخول، وإلا السيرفر بيشوف auth_time قديم ويطلب إعادة تسجيل دخول تاني
        await auth.currentUser!.getIdToken(true);
      }
      const r: any = await httpsCallable(getFunctions(), "requestDeletionOtp")({ channel: "email" });
      setCodeSent(true);
      setCodeInfo(String(r.data?.sentTo || ""));
      toast({ title: "بعتنالك كود التأكيد", description: "الكود صالح ١٠ دقائق." });
    } catch (e: any) {
      const wrong = /wrong-password|invalid-credential/.test(String(e?.code || ""));
      const reauth = /reauth-required|أعد تسجيل الدخول/.test(String(e?.message || ""));
      toast({
        variant: "destructive",
        title: wrong ? "كلمة السر غير صحيحة" : reauth ? "أعد تسجيل الدخول" : "تعذّر إرسال الكود",
        description: wrong || reauth ? "" : (e?.message || "")
      });
    } finally { setBusy(false); }
  };

  // خطوة ٢: تأكيد الطلب — قفل فوري وجدولة الحذف بعد ١٤ يوم (مفيش signOut هنا)
  const doDelete = async () => {
    if (!code.trim()) { toast({ variant: "destructive", title: "اكتب كود التأكيد" }); return; }
    setBusy(true);
    try {
      await getAuth().currentUser?.getIdToken(true);
      const r: any = await httpsCallable(getFunctions(), "confirmDeletionRequest")({ code: code.trim() });
      const ms = Number(r.data?.scheduledForMs || 0);
      setScheduledForMs(ms);
      setNowMs(Date.now());
      setPending(true);
      setCodeSent(false);
      setCode("");
      setPassword("");
      setConfirm("");
    } catch (e: any) {
      toast({ variant: "destructive", title: "تعذّر تأكيد الحذف", description: e?.message || "" });
    } finally { setBusy(false); }
  };

  const cancelRequest = async () => {
    setCancelling(true);
    try {
      await httpsCallable(getFunctions(), "cancelDeletionRequest")({});
      setPending(false);
      setScheduledForMs(0);
      toast({ title: "اتلغى طلب الحذف", description: "حسابك رجع شغال زي الأول." });
      runPreflight();
    } catch (e: any) {
      toast({ variant: "destructive", title: "تعذّر إلغاء الطلب", description: e?.message || "" });
    } finally { setCancelling(false); }
  };

  const sendRequest = async () => {
    setSending(true);
    try {
      await httpsCallable(getFunctions(), "submitDeletionRequest")({ email, phone, note });
      setSent(true);
    } catch (e: any) {
      toast({ variant: "destructive", title: "تعذّر إرسال الطلب", description: e?.message || "" });
    } finally { setSending(false); }
  };

  return (
    <div className="p-6 md:p-10 max-w-3xl mx-auto space-y-10 mb-20 text-right" dir="rtl">
      <div className="text-center space-y-4 py-6">
        <div className="bg-red-50 w-20 h-20 rounded-[2rem] flex items-center justify-center mx-auto text-red-600"><Trash2 size={40} /></div>
        <h1 className="text-3xl md:text-5xl font-black font-headline text-zinc-900">حذف حسابي</h1>
        <p className="text-muted-foreground font-bold">منصة فهمت · طلب حذف الحساب والبيانات</p>
      </div>

      <Card className="rounded-3xl"><CardContent className="p-6 space-y-4">
        <h2 className="text-xl font-black">ما الذي سيتم حذفه؟</h2>
        <ul className="list-disc pr-6 space-y-1 font-bold text-zinc-700">
          <li>بيانات الملف الشخصي: الاسم، الإيميل، رقم الموبايل، الصورة، النبذة، تاريخ الميلاد.</li>
          <li>وثائق توثيق الهوية المرفوعة (صور البطاقة أو الجواز أو الرخصة).</li>
          <li>الإشعارات ورموز الإشعارات على أجهزتك.</li>
          <li>عضويتك في المجموعات، وحساب الدخول نفسه (لا يمكن استرجاعه).</li>
        </ul>
        <h2 className="text-xl font-black pt-2">ما الذي سيتم حفظه؟</h2>
        <ul className="list-disc pr-6 space-y-1 font-bold text-zinc-700">
          <li>السجلات المالية والقانونية (المعاملات، المدفوعات، المشتريات، طلبات السحب والاسترداد) كما يلزم قانونًا ولحل أي نزاع، بدون اسمك وبياناتك الشخصية.</li>
          <li>تسجيلات الجلسات المرتبطة بنزاع أو شكوى مفتوحة لحين انتهائها، وفق سياسة الخصوصية.</li>
        </ul>
        <h2 className="text-xl font-black pt-2">قبل الحذف</h2>
        <ul className="list-disc pr-6 space-y-1 font-bold text-zinc-700">
          <li>يجب ألا توجد مستحقات معلقة أو طلب سحب قيد التنفيذ.</li>
          <li>لازم تقفل مجموعاتك النشطة، وتنهي أي استفهام أو جلسة شغالة، ومفيش كورس منشور عليه مشتريات.</li>
          <li>بعد الحذف مفيش استرداد للكورسات اللي اشتريتها، ومفيش رجوع.</li>
        </ul>
        <p className="text-sm text-muted-foreground font-bold">راجع <Link href="/privacy-policy" className="underline">سياسة الخصوصية</Link> للتفاصيل.</p>
      </CardContent></Card>

      {pending ? (
        <Card className="rounded-3xl border-amber-200 bg-amber-50"><CardContent className="p-6 space-y-4">
          <div className="flex items-center gap-3 font-black text-amber-900 text-xl">
            <Clock /> الحساب مقفول وهيتحذف يوم {scheduledDate || "…"}
          </div>
          <p className="font-bold text-amber-900">
            هيتحذف نهائيًا بعد {daysLeft} يوم. تقدر تلغي الطلب في أي وقت قبل الميعاد، وحسابك يرجع شغال زي الأول.
          </p>
          <Button onClick={cancelRequest} disabled={cancelling} variant="outline" className="w-full h-12 rounded-xl font-black border-2">
            {cancelling ? <Loader2 className="animate-spin" /> : "إلغاء الطلب"}
          </Button>
        </CardContent></Card>
      ) : user ? (
        <Card className="rounded-3xl border-red-200"><CardContent className="p-6 space-y-4">
          <h2 className="text-xl font-black flex items-center gap-2"><ShieldAlert className="text-red-600" /> حذف حسابك الحالي</h2>
          <p className="font-bold text-zinc-600 text-sm">{user.email}</p>
          {loadingPre ? <Loader2 className="animate-spin" /> : pre && (
            <>
              {pre.blockers.length > 0 && (
                <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 space-y-2">
                  <p className="font-black text-amber-900">مش هينفع نحذف دلوقتي:</p>
                  <ul className="list-disc pr-6 font-bold text-amber-900">{pre.blockers.map((b) => <li key={b.code}>{b.message}</li>)}</ul>
                </div>
              )}
              {pre.warnings.length > 0 && <ul className="list-disc pr-6 font-bold text-zinc-600 text-sm">{pre.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
              {pre.canDelete && (
                <div className="space-y-3">
                  <p className="font-bold text-zinc-600 text-sm">
                    الحساب بيتقفل فورًا، وبيتحذف نهائيًا بعد {DELETION_DAYS} يوم، وتقدر تلغي الطلب في أي وقت خلال المدة.
                  </p>
                  {hasPassword && <Input type="password" placeholder="كلمة السر (للتأكيد)" value={password} onChange={(e) => setPassword(e.target.value)} className="h-12 rounded-xl" />}
                  <Input placeholder={`اكتب: ${PHRASE}`} value={confirm} onChange={(e) => setConfirm(e.target.value)} className="h-12 rounded-xl" />
                  {!codeSent ? (
                    <Button variant="destructive" className="w-full h-12 rounded-xl font-black" disabled={busy || confirm.trim() !== PHRASE} onClick={requestCode}>
                      {busy ? <Loader2 className="animate-spin" /> : "إرسال كود التأكيد"}
                    </Button>
                  ) : (
                    <>
                      <p className="text-xs text-zinc-500 font-bold">الكود اتبعت على {codeInfo || "إيميلك"}، صالح ١٠ دقائق.</p>
                      <Input inputMode="numeric" placeholder="كود التأكيد" value={code} onChange={(e) => setCode(e.target.value)} className="h-12 rounded-xl text-center tracking-widest" dir="ltr" />
                      <Button variant="destructive" className="w-full h-12 rounded-xl font-black" disabled={busy || !code.trim()} onClick={doDelete}>
                        {busy ? <Loader2 className="animate-spin" /> : "تأكيد الحذف"}
                      </Button>
                      <Button variant="ghost" className="w-full h-11 rounded-xl font-bold text-zinc-500" disabled={busy} onClick={requestCode}>
                        إعادة إرسال الكود
                      </Button>
                    </>
                  )}
                  {!hasPassword && <p className="text-xs text-muted-foreground font-bold">حسابك مش بكلمة سر. سجّل خروج وادخل من جديد ثم أكد الحذف خلال 10 دقايق.</p>}
                </div>
              )}
            </>
          )}
        </CardContent></Card>
      ) : !isUserLoading && (
        <Card className="rounded-3xl"><CardContent className="p-6 space-y-3 text-center">
          <p className="font-black">لو تقدر تدخل حسابك، سجّل الدخول وارجع للصفحة دي.</p>
          <Button asChild className="rounded-xl font-black"><Link href="/login">تسجيل الدخول</Link></Button>
        </CardContent></Card>
      )}

      {!user && !isUserLoading && !pending && (
        <Card className="rounded-3xl"><CardContent className="p-6 space-y-4">
          <h2 className="text-xl font-black flex items-center gap-2"><Mail /> مش قادر تدخل؟ ابعت طلب حذف</h2>
          <p className="text-sm font-bold text-muted-foreground">اكتب الإيميل أو رقم الموبايل المسجّل بيه الحساب. الفريق بيراجع الطلب وبينفّذه، وممكن نتواصل معاك للتأكد إن الحساب بتاعك.</p>
          {sent ? (
            <p className="font-black text-green-700 flex items-center gap-2"><CheckCircle2 /> وصلنا طلبك وهنراجعه.</p>
          ) : (
            <div className="space-y-3">
              <Input type="email" placeholder="الإيميل المسجّل" value={email} onChange={(e) => setEmail(e.target.value)} className="h-12 rounded-xl" dir="ltr" />
              <Input type="tel" placeholder="أو رقم الموبايل المسجّل" value={phone} onChange={(e) => setPhone(e.target.value)} className="h-12 rounded-xl" dir="ltr" />
              <Input placeholder="ملاحظة (اختياري)" value={note} onChange={(e) => setNote(e.target.value)} className="h-12 rounded-xl" maxLength={500} />
              <Button className="w-full h-12 rounded-xl font-black" disabled={sending || (!email && !phone)} onClick={sendRequest}>{sending ? <Loader2 className="animate-spin" /> : "إرسال الطلب"}</Button>
            </div>
          )}
          <p className="text-xs text-muted-foreground font-bold">أو راسلنا على <a className="underline" href={SUPPORT_MAILTO}>{SUPPORT_EMAIL}</a></p>
        </CardContent></Card>
      )}
    </div>
  );
}
