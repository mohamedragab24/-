
"use client";

import { useState, useEffect, useRef } from "react";
import { VerifiedBadge } from "@/components/verified-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { 
  Camera, 
  LogOut, 
  ShieldCheck, 
  CheckCircle2,
  Clock,
  Loader2,
  Smartphone,
  User as UserIcon,
  Calendar
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { useUser, useFirestore, useDoc, useMemoFirebase, useFirebase } from "@/firebase";
import { doc, updateDoc, addDoc, collection } from "firebase/firestore";
import { useToast } from "@/hooks/use-toast";
import { signOut } from "firebase/auth";
import { useRouter } from "next/navigation";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { CertificatesSection } from "@/components/certificates-section";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { COUNTRIES, validatePhone, normalizePhoneInput, buildWaNumber, splitFullPhone, getCountry } from "@/lib/phone";
import { syncPublicProfile, publicProfileHref } from "@/lib/public-profile";

export default function ProfilePage() {
  const { user, auth } = useFirebase();
  const firestore = useFirestore();
  const { toast } = useToast();
  const router = useRouter();
  
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isSaving, setIsSaving] = useState(false);

  const userRef = useMemoFirebase(() => (firestore && user?.uid) ? doc(firestore, "users", user.uid) : null, [firestore, user?.uid]);
  const { data: profile, isLoading } = useDoc(userRef);

  const [formData, setFormData] = useState({
    fullName: "",
    birthDate: "",
    profilePictureUrl: "",
    bio: "",
    phoneNumber: ""
  });
  const [phoneCountry, setPhoneCountry] = useState("20");

  useEffect(() => {
    if (profile) {
      setFormData({
        fullName: profile.fullName || "",
        birthDate: profile.birthDate ? profile.birthDate.split('T')[0] : "",
        profilePictureUrl: profile.profilePicturePending ? profile.pendingProfilePictureUrl : (profile.profilePictureUrl || ""),
        bio: profile.bio || "",
        phoneNumber: splitFullPhone(profile.phoneNumber || "")?.local || String(profile.phoneNumber || "").replace(/\D/g, "")
      });
      const sp = splitFullPhone(profile.phoneNumber || "");
      if (sp) setPhoneCountry(sp.code);
    }
  }, [profile]);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>, field: string) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        setFormData(prev => ({ ...prev, [field]: reader.result as string }));
      };
      reader.readAsDataURL(file);
    }
  };

  const [pvSent, setPvSent] = useState(false);
  const [pvCode, setPvCode] = useState("");
  const [pvBusy, setPvBusy] = useState(false);
  const [pvCountdown, setPvCountdown] = useState(0);
  useEffect(() => {
    if (pvCountdown <= 0) return;
    const t = setTimeout(() => setPvCountdown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [pvCountdown]);

  const fullPhone = buildWaNumber(phoneCountry, formData.phoneNumber);
  const storedPhone = (() => { const s = splitFullPhone(profile?.phoneNumber || ""); return s ? buildWaNumber(s.code, s.local) : String(profile?.phoneNumber || "").replace(/\D/g, ""); })();
  const phoneChanged = !!profile && !!formData.phoneNumber && fullPhone !== storedPhone;
  const phoneVerified = !!profile?.phoneVerified && !phoneChanged;

  const startInboundPhoneCode = async () => {
    if (!userRef || !profile) return;
    const pv = validatePhone(phoneCountry, formData.phoneNumber);
    if (!pv.valid) {
      toast({ variant: "destructive", title: "رقم هاتف غير صحيح", description: pv.msg });
      return;
    }
    const w = typeof window !== "undefined" ? window.open("", "_blank") : null;
    setPvBusy(true);
    try {
      if (phoneChanged) {
        await updateDoc(userRef, { phoneNumber: fullPhone, phoneVerified: false, updatedAt: new Date().toISOString() });
      }
      const res: any = await httpsCallable(getFunctions(), "sendWhatsappOtp")({ phone: fullPhone, purpose: "verify", mode: "inbound" });
      const url = `https://wa.me/${String(res?.data?.bot || "")}?text=${encodeURIComponent("كود التحقق")}`;
      if (w) w.location.href = url; else if (typeof window !== "undefined") window.location.href = url;
      setPvSent(true);
      setPvCountdown(60);
      toast({ title: "افتح واتساب وابعت الرسالة", description: "هيرد عليك البوت بالكود، اكتبه هنا." });
    } catch (e: any) {
      if (w) w.close();
      toast({ variant: "destructive", title: "مقدرناش نجهز الكود", description: String(e?.message || "") || "جرّب كمان شوية." });
    } finally {
      setPvBusy(false);
    }
  };

  const sendPhoneCode = async () => {
    if (!userRef || !profile) return;
    const pv = validatePhone(phoneCountry, formData.phoneNumber);
    if (!pv.valid) {
      toast({ variant: "destructive", title: "رقم هاتف غير صحيح", description: pv.msg });
      return;
    }
    setPvBusy(true);
    try {
      if (phoneChanged) {
        await updateDoc(userRef, { phoneNumber: fullPhone, phoneVerified: false, updatedAt: new Date().toISOString() });
      }
      await httpsCallable(getFunctions(), "sendWhatsappOtp")({ phone: fullPhone, purpose: "verify" });
      setPvSent(true);
      setPvCountdown(60);
      toast({ title: "اتبعت الكود", description: "شوف رسايل واتساب على الرقم ده." });
    } catch (e: any) {
      const unavailable = String(e?.code || "").includes("unavailable");
      toast({ variant: "destructive", title: /ولم يصل/.test(String(e?.message || "")) ? "تم الإرسال ولم يصل" : /مش عليه واتساب/.test(String(e?.message || "")) ? "الرقم مش عليه واتساب" : (unavailable ? "مشكلة في إرسال الكود" : "مقدرناش نبعت الكود"), description: String(e?.message || "").replace(/^مقدرناش نبعت الكود على واتساب:\s*/, "") || "جرّب كمان شوية." });
    } finally {
      setPvBusy(false);
    }
  };

  const confirmPhoneCode = async () => {
    setPvBusy(true);
    try {
      const verifyOnce = () => httpsCallable(getFunctions(), "verifyWhatsappOtp")({ phone: fullPhone, code: pvCode });
      let res: any;
      try { res = await verifyOnce(); } catch (err: any) {
        // بعد الرجوع من واتساب الموبايل ممكن الاتصال يكون اتقطع: نعيد المحاولة مرة
        if (/fetch|network|اتصال|unavailable/i.test(String(err?.message || "") + String(err?.code || ""))) { await new Promise((r) => setTimeout(r, 1500)); res = await verifyOnce(); } else { throw err; }
      }
      if (!res?.data?.ok || !res?.data?.proof) throw new Error("الكود غير صحيح");
      await httpsCallable(getFunctions(), "markPhoneVerified")({ phone: fullPhone, proof: res.data.proof });
      setPvSent(false);
      setPvCode("");
      toast({ title: "تم توثيق رقمك ✅" });
    } catch (e: any) {
      toast({ variant: "destructive", title: "الكود غلط أو انتهى", description: e?.message || "" });
    } finally {
      setPvBusy(false);
    }
  };

  const handleSaveBasic = async () => {
    if (!userRef || !profile) return;
    setIsSaving(true);
    try {
      // تاريخ الميلاد مش بيتعدل من هنا: بيتقفل بعد أول تسجيل، وأي تصحيح بيمشي بمراجعة الإدارة
      const originalBirth = profile.birthDate ? new Date(profile.birthDate).getTime() : 0;
      const typedBirth = formData.birthDate ? new Date(formData.birthDate).getTime() : 0;
      if (typedBirth && typedBirth !== originalBirth) {
        toast({
          variant: "destructive",
          title: "تاريخ الميلاد مش بيتعدل",
          description: "لو فيه خطأ في تاريخ الميلاد، راسل الدعم لتصحيحه."
        });
        setIsSaving(false);
        return;
      }

      const updateData: any = {
        fullName: formData.fullName,
        bio: formData.bio,
        phoneNumber: formData.phoneNumber ? fullPhone : "",
        ...(phoneChanged ? { phoneVerified: false } : {}),
        updatedAt: new Date().toISOString(),
        needsProfileCompletion: false
      };
      
      const currentOfficial = profile.profilePictureUrl || "";
      const currentPending = profile.pendingProfilePictureUrl || "";
      
      // إذا تغيرت الصورة، نضعها في الحقل المنتظر للمراجعة
      if (formData.profilePictureUrl && formData.profilePictureUrl !== (profile.profilePicturePending ? currentPending : currentOfficial)) {
        updateData.pendingProfilePictureUrl = formData.profilePictureUrl;
        updateData.profilePicturePending = true;
        updateData.profilePictureRejectReason = null;
      }

      await updateDoc(userRef, updateData);

      // N7: البروفايل العام (profiles) بيتحدّث مع الحساب — بيانات عرض عامة فقط،
      // والصورة تتنقل بعد اعتماد الإدارة (بناخد الصورة الرسمية مش المنتظرة).
      const publicUid = (user as any)?.uid || (profile as any)?.id;
      if (publicUid && (profile?.role === "mufhem" || profile?.mode === "mofahhem")) {
        await syncPublicProfile(firestore, publicUid, {
          ...profile,
          fullName: formData.fullName,
          bio: formData.bio,
          profilePictureUrl: currentOfficial,
        });
      }

      toast({ title: "تم حفظ التغييرات", description: "سيتم مراجعة الصورة الشخصية من قبل الإدارة." });
    } catch (e) {
      toast({ variant: "destructive", title: "خطأ في الحفظ" });
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoading) return <div className="p-20 text-center font-black animate-pulse">جاري تحميل بياناتك...</div>;

  const defaultAvatar = profile?.gender === 'female' 
    ? "/avatars/avatar_female.jpg" 
    : "/avatars/avatar_male.jpg";

  return (
    <div className="p-6 md:p-10 max-w-6xl mx-auto space-y-12 mb-24 text-right" dir="rtl">
      <div className="flex flex-col md:flex-row justify-between items-center gap-6 border-r-8 border-primary pr-6">
        <div className="flex items-center gap-3">
          <h1 className="text-4xl font-black font-headline text-zinc-900">الملف الشخصي</h1>
          {profile?.isVerified && <VerifiedBadge className="h-10 w-10 text-blue-500" />}
        </div>
        <Button variant="outline" onClick={() => signOut(auth).then(()=>router.push("/login"))} className="rounded-xl h-12 font-bold text-red-600 border-red-100">
          <LogOut className="ml-2" /> تسجيل خروج
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-10">
        {/* المربع الأساسي - البيانات العامة */}
        <Card className="shadow-2xl border-2 rounded-[3.5rem] overflow-hidden bg-white">
          <div className="h-32 bg-primary/10"></div>
          <CardContent className="px-8 md:px-12 pb-12 relative">
            <div className="flex flex-col md:flex-row items-center md:items-end gap-8 -mt-16 mb-12">
              <div className="relative">
                <div className="h-40 w-40 rounded-full border-[8px] border-white shadow-xl overflow-hidden bg-zinc-100">
                  <img src={formData.profilePictureUrl || defaultAvatar} className="w-full h-full object-cover" alt="Profile" />
                </div>
                <button onClick={() => fileInputRef.current?.click()} className="absolute bottom-2 right-2 bg-primary p-3 rounded-xl text-white shadow-lg border-2 border-white">
                  <Camera size={20}/>
                </button>
                <input type="file" ref={fileInputRef} className="hidden" accept="image/*" onChange={(e)=>handleFileUpload(e, 'profilePictureUrl')} />
              </div>
              <div className="flex-1 text-center md:text-right">
                <h2 className="text-3xl font-black flex items-center justify-center md:justify-start gap-2">
                  {formData.fullName}
                  {profile?.isVerified && <VerifiedBadge className="h-6 w-6 text-blue-500" />}
                </h2>
                <Badge variant="outline" className="mt-2 text-primary font-bold">{profile?.role === 'mufhem' ? 'مُفهم' : 'مُستفهم'}</Badge>
                {profile?.role === 'mufhem' && publicProfileHref(profile?.publicId) && (
                  <a href={publicProfileHref(profile?.publicId) as string} target="_blank" rel="noreferrer" className="mt-2 block text-xs font-black text-primary underline">
                    عرض بروفايلي العام
                  </a>
                )}
                {profile?.publicId && (
                  <p className="mt-3 text-sm font-black text-zinc-500">الرقم التعريفي: <span className="font-mono tracking-[0.25em] text-zinc-900 bg-zinc-100 rounded-lg px-3 py-1 select-all" dir="ltr">{profile.publicId}</span></p>
                )}
              </div>
            </div>

            {!profile?.profilePicturePending && profile?.profilePictureRejectReason && (
              <div className="bg-red-50 p-4 rounded-xl text-red-700 font-black text-xs border border-red-100 mb-8">
                تم رفض صورتك الشخصية: {profile.profilePictureRejectReason}
              </div>
            )}
            {profile?.profilePicturePending && (
              <div className="bg-orange-50 p-4 rounded-xl flex items-center gap-3 text-orange-700 font-black text-xs border border-orange-100 mb-8">
                <Clock size={16} className="shrink-0 animate-pulse" />
                <span>صورتك الشخصية الجديدة قيد المراجعة حالياً. ستظهر للآخرين فور اعتمادها.</span>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
              <div className="space-y-2">
                <Label className="font-black">الاسم بالكامل</Label>
                <Input value={formData.fullName} onChange={(e)=>setFormData({...formData, fullName: e.target.value})} className="h-14 rounded-xl border-2" />
              </div>
              <div className="space-y-2">
                <Label className="font-black">تاريخ الميلاد</Label>
                <Input type="date" value={formData.birthDate} onChange={(e)=>setFormData({...formData, birthDate: e.target.value})} className="h-14 rounded-xl border-2" />
              </div>
              <div className="space-y-2">
                <Label className="font-black">رقم الهاتف</Label>
                <div className="flex flex-wrap gap-2" dir="ltr">
                  <div className="w-32 shrink-0">
                    <Select value={phoneCountry} onValueChange={setPhoneCountry}>
                      <SelectTrigger className="h-14 rounded-xl border-2 font-black">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="max-h-80">
                        {COUNTRIES.map((c) => (
                          <SelectItem key={`${c.code}-${c.name}`} value={c.code} className="font-bold">
                            <span className="text-xl ml-2">{c.flag}</span>
                            <span>+{c.code}</span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <Input value={formData.phoneNumber} onChange={(e)=>{ const n = normalizePhoneInput(phoneCountry, e.target.value); if (n.code !== phoneCountry) setPhoneCountry(n.code); setFormData({...formData, phoneNumber: n.local}); }} placeholder={`${getCountry(phoneCountry)?.length} أرقام بدون 0 البداية`} maxLength={getCountry(phoneCountry)?.length} className="h-14 rounded-xl border-2 font-mono flex-1 min-w-[9rem]" dir="ltr" />
                  {phoneVerified ? (
                    <Badge className="h-14 px-4 rounded-xl bg-emerald-600 text-white font-bold gap-1"><CheckCircle2 size={16} /> موثّق</Badge>
                  ) : (
                    <div className="flex gap-2 w-full">
                    <Button type="button" onClick={startInboundPhoneCode} disabled={pvBusy || pvCountdown > 0} className="h-14 rounded-xl font-bold bg-emerald-600 hover:bg-emerald-700 flex-1">
                      {pvBusy ? <Loader2 className="animate-spin" size={18} /> : pvCountdown > 0 ? `إعادة المحاولة بعد ${pvCountdown}` : "توثيق برسالة واتساب"}
                    </Button>
                    <Button type="button" onClick={sendPhoneCode} disabled={pvBusy || pvCountdown > 0} variant="outline" className="h-14 rounded-xl font-bold border-primary text-primary">
                      إرسال كود
                    </Button>
                    </div>
                  )}
                </div>
                {!phoneVerified && pvSent && (
                  <div className="flex gap-2 pt-2" dir="ltr">
                    <Input value={pvCode} onChange={(e)=>setPvCode(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="000000" inputMode="numeric" maxLength={6} className="h-14 rounded-xl border-2 font-black text-center text-2xl tracking-[0.4em]" />
                    <Button type="button" onClick={confirmPhoneCode} disabled={pvBusy || pvCode.length !== 6} className="h-14 rounded-xl px-6 font-black">تأكيد</Button>
                  </div>
                )}
              </div>
              <div className="md:col-span-2 space-y-2">
                <Label className="font-black">نبذة تعريفية</Label>
                <Textarea value={formData.bio} onChange={(e)=>setFormData({...formData, bio: e.target.value})} className="h-32 rounded-xl border-2" placeholder="اشرح مهاراتك أو ما تبحث عنه..." />
              </div>
            </div>
            <Button onClick={handleSaveBasic} disabled={isSaving} className="w-full h-16 mt-10 rounded-2xl font-black text-xl shadow-xl">
              {isSaving ? <Loader2 className="animate-spin ml-2" /> : "حفظ التغييرات العامة"}
            </Button>
          </CardContent>
        </Card>
        <CertificatesSection />
      </div>
    </div>
  );
}
