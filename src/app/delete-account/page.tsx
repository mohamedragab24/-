"use client";

import { useEffect, useState } from "react";
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from "@/lib/contact";
import Link from "next/link";
import { getAuth, EmailAuthProvider, reauthenticateWithCredential, signOut } from "firebase/auth";
import { useUser } from "@/firebase";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { Trash2, ShieldAlert, CheckCircle2, Loader2, Mail } from "lucide-react";

const PHRASE = "حذف حسابي";
type Pre = { canDelete: boolean; blockers: { code: string; message: string }[]; warnings: string[]; balance: number };

export default function DeleteAccountPage() {
  const { user, isUserLoading } = useUser();
  const { toast } = useToast();
  const [pre, setPre] = useState<Pre | null>(null);
  const [loadingPre, setLoadingPre] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  // طلب بدون تسجيل دخول
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [note, setNote] = useState("");
  const [sent, setSent] = useState(false);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!user) { setPre(null); return; }
    setLoadingPre(true);
    httpsCallable(getFunctions(), "getDeletionPreflight")({})
      .then((r: any) => setPre(r.data))
      .catch((e: any) => toast({ variant: "destructive", title: "تعذّر فحص الحساب", description: e?.message || "" }))
      .finally(() => setLoadingPre(false));
  }, [user?.uid]); // eslint-disable-line react-hooks/exhaustive-deps

  const hasPassword = !!user?.providerData?.some((p: any) => p.providerId === "password");

  const doDelete = async () => {
    setBusy(true);
    try {
      const auth = getAuth();
      if (hasPassword) {
        if (!password) { toast({ variant: "destructive", title: "اكتب كلمة السر" }); setBusy(false); return; }
        await reauthenticateWithCredential(auth.currentUser as any, EmailAuthProvider.credential(auth.currentUser!.email!, password));
      }
      await httpsCallable(getFunctions(), "deleteMyAccount")({ confirm: confirm.trim() });
      setDone(true);
      try { await signOut(auth); } catch {}
    } catch (e: any) {
      const wrong = /wrong-password|invalid-credential/.test(String(e?.code || ""));
      toast({ variant: "destructive", title: wrong ? "كلمة السر غير صحيحة" : "تعذّر حذف الحساب", description: wrong ? "" : (e?.message || "") });
    } finally { setBusy(false); }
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

      {done ? (
        <Card className="rounded-3xl border-green-200 bg-green-50"><CardContent className="p-6 flex items-center gap-3 font-black text-green-800">
          <CheckCircle2 /> تم حذف حسابك وبياناتك الشخصية. شكرًا لوقتك معانا.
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
                  {hasPassword && <Input type="password" placeholder="كلمة السر (للتأكيد)" value={password} onChange={(e) => setPassword(e.target.value)} className="h-12 rounded-xl" />}
                  <Input placeholder={`اكتب: ${PHRASE}`} value={confirm} onChange={(e) => setConfirm(e.target.value)} className="h-12 rounded-xl" />
                  <Button variant="destructive" className="w-full h-12 rounded-xl font-black" disabled={busy || confirm.trim() !== PHRASE} onClick={doDelete}>
                    {busy ? <Loader2 className="animate-spin" /> : "احذف حسابي نهائيًا"}
                  </Button>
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

      {!user && !isUserLoading && !done && (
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
