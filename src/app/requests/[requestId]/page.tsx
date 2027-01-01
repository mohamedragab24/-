"use client";

import { NotFoundCard } from "@/components/not-found-card";
import { useParams, useRouter } from "next/navigation";
import { VerifiedBadge } from "@/components/verified-badge";
import { useUser, useFirestore, useDoc, useMemoFirebase, useCollection, initializeFirebase } from "@/firebase";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { doc, collection, query, orderBy, addDoc, updateDoc, where } from "firebase/firestore";
import { 
  Clock, 
  User, 
  BadgeCent, 
  Calendar, 
  CheckCircle2, 
  Target, 
  FileText, 
  Loader2, 
  Zap, 
  ChevronRight,
  ShieldCheck,
  AlertCircle,
  MessageSquare,
  Star,
  Send,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useEffect, useState } from "react";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { PlaceHolderImages } from "@/lib/placeholder-images";
import { ActionButton } from "@/components/ui/action-button";
import { useIstifhamCancelRestriction, restrictionDaysLeft } from "@/lib/istifham-restriction";
import { usePublicProfiles } from "@/lib/public-profiles";
import { isPlausibleId } from "@/lib/ids";

export default function RequestDetailsPage() {
  const params = useParams();
  const requestId = params?.requestId as string;
  const router = useRouter();
  const firestore = useFirestore();
  const { user: currentUser } = useUser();
  const { toast } = useToast();

  // SHR-05 / SHR-10: شكوى الجلسة بنوعها + رقمها المرجعي وحالتها (بيظهر للطرفين)
  const [complaintType, setComplaintType] = useState("quality");
  const [complaintText, setComplaintText] = useState("");
  const [complaintRef, setComplaintRef] = useState<{ referenceNumber?: string; status?: string; type?: string } | null>(null);
  // SHR-11: إشعار التسجيل بنصه من الإعدادات القانونية — يظهر مرة واحدة لكل جلسة
  const [recordingNotice, setRecordingNotice] = useState<string>("");
  useEffect(() => {
    if (!requestId || !currentUser || !isPlausibleId(requestId)) return;
    const call = (name: string, payload: any) => httpsCallable(getFunctions(initializeFirebase().firebaseApp, "us-central1"), name)(payload);
    call("getRecordingNotice", { requestId }).then((r: any) => setRecordingNotice(String(r.data?.noticeText || ""))).catch(() => {});
    call("getMyComplaints", {}).then((r: any) => {
      const mine = (r.data?.rows || []).find((x: any) => x.requestId === requestId);
      if (mine) setComplaintRef(mine);
    }).catch(() => {});
  }, [requestId, currentUser]);
  
  const settingsRef = useMemoFirebase(() => {
    if (!firestore) return null;
    return doc(firestore, "settings", "general");
  }, [firestore]);
  const { data: settings } = useDoc(settingsRef);

  const requestRef = useMemoFirebase(() => {
    if (!firestore || !requestId) return null;
    return doc(firestore, "istifhams", requestId);
  }, [firestore, requestId]);

  const { data: request, isLoading } = useDoc(requestRef);

  // SHR-40: العروض بقت محمية في القواعد (صاحب العرض أو الأدمن بس)،
  // فصفحة الاستفهام بتقراها من دالة محمية بترجّعها لصاحب الاستفهام.
  const [offers, setOffers] = useState<any[]>([]);
  useEffect(() => {
    let alive = true;
    if (!requestId || !currentUser?.uid) { setOffers([]); return () => { alive = false; }; }
    (async () => {
      try {
        const fn = httpsCallable(getFunctions(), "listRequestOffers");
        const r: any = await fn({ requestId });
        if (alive) setOffers(Array.isArray(r?.data?.offers) ? r.data.offers : []);
      } catch {
        if (alive) setOffers([]);
      }
    })();
    return () => { alive = false; };
  }, [requestId, currentUser?.uid]);


  const userRef = useMemoFirebase(() => {
    if (!firestore || !currentUser?.uid) return null;
    return doc(firestore, "users", currentUser.uid);
  }, [firestore, currentUser?.uid]);

  const { data: profile } = useDoc(userRef);
  // N7: بيانات الناس المعروضة في الصفحة من الخادم (حقول عامة بس) — مفيش قراءة لمجموعة users من المتصفح
  const { data: publicUsers } = usePublicProfiles({
    ids: Array.from(new Set([...(offers || []).map((o: any) => o.mufhemId), request?.mustafhemId].filter(Boolean))) as string[],
  });
  const ownerProfile = (publicUsers || []).find((u: any) => u.id === request?.mustafhemId) || null;

  // ج-٧: التقييد بيتقرا من مستند المستخدم — بيقفل زر تقديم العرض ويظهر بانر بالمدة
  const { active: cancelRestricted, untilMs: restrictionUntilMs } = useIstifhamCancelRestriction();
  const restrictionDays = restrictionDaysLeft(restrictionUntilMs);

  const acceptOffer = (offer: any) => {
    router.push(`/checkout/${requestId}?offerId=${offer.id}`);
  };

  if (isLoading) return (
    <div className="p-20 text-center animate-pulse flex flex-col items-center gap-4 bg-white min-h-screen" dir="rtl">
      <Loader2 className="animate-spin h-12 w-12 text-primary" />
      <p className="font-black text-2xl">جاري تحميل تفاصيل الاستفهام...</p>
    </div>
  );

  if (!request) return (
    <NotFoundCard
      title={isPlausibleId(requestId) ? "الاستفهام غير موجود" : "رابط الاستفهام غير صحيح"}
      note={isPlausibleId(requestId) ? "يمكن صاحبه حذفه، أو إن الرابط قديم. راجع قايمة طلباتك." : "المعرّف في الرابط ناقص أو مش صالح. افتح الطلب من قايمة طلباتك."}
      href="/requests"
      action="رجوع لطلباتي"
    />
  );

  const isOwner = currentUser?.uid === request.mustafhemId;
  const isMufhem = profile?.role === 'mufhem' || (!['mufhem','mustafhem','admin'].includes(profile?.role) && (profile?.mode === 'mofahhem' || profile?.accountType === 'mofahhem'));
  const normG = (g: any) => { const v = String(g || '').trim().toLowerCase(); if (!v) return ''; if (v.startsWith('f') || v.includes('أنث') || v.includes('انث')) return 'female'; if (v.startsWith('m') || v.includes('ذكر')) return 'male'; return ''; };
  const genderBlocked = !!(normG(profile?.gender) && normG(ownerProfile?.gender) && normG(profile?.gender) !== normG(ownerProfile?.gender));
  const myOffer = offers?.find((o: any) => o.mufhemId === currentUser?.uid);

  return (
    <div className="bg-[#F8FAFC] min-h-screen pb-20" dir="rtl">
      <div className="max-w-6xl mx-auto px-4 pt-10">
        <div className="flex items-center justify-between mb-8">
          <Button variant="ghost" onClick={() => router.back()} className="hover:bg-white gap-2 font-black text-zinc-500">
            <ChevronRight size={20} className="rotate-180" /> العودة للاستفهامات
          </Button>
          <Badge className={`px-6 py-2 rounded-xl text-md font-black shadow-sm ${
            request.status === 'paid' ? 'bg-green-100 text-green-600' : 
            request.status === 'cancelled' ? 'bg-zinc-200 text-zinc-700' :
            request.status === 'accepted' ? 'bg-blue-100 text-blue-600' : 'bg-orange-100 text-orange-600'
          }`}>
            {request.status === 'paid' ? 'مدفوع وجاهز' : request.status === 'cancelled' ? 'اتلغى بواسطة المفهم' : request.status === 'accepted' ? 'بانتظار الدفع' : 'مفتوح للعروض'}
          </Badge>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10">
          <div className="lg:col-span-8 space-y-10">
            <Card className="rounded-[3rem] border-none shadow-xl bg-white overflow-hidden">
              <CardContent className="p-10 md:p-14 space-y-12">
                <div className="space-y-4 text-right">
                  <div className="flex flex-wrap items-center gap-3 justify-start mb-2">
                    <span className="bg-primary/10 text-primary px-4 py-1.5 rounded-full text-xs font-black">{request.category}</span>
                    {request.categorySub && <span className="bg-primary/5 text-primary/70 px-4 py-1.5 rounded-full text-xs font-black">{request.categorySub}</span>}
                    {request.categoryOpt && <span className="bg-primary/5 text-primary/50 px-4 py-1.5 rounded-full text-xs font-black">{request.categoryOpt}</span>}
                    <span className="text-zinc-400 text-xs font-bold flex items-center gap-1 mr-auto"><Clock size={14}/> منذ {new Date(request.createdAt).toLocaleDateString('ar-EG')}</span>
                  </div>
                  <h1 className="text-4xl md:text-5xl font-black text-zinc-900 leading-tight">
                    {request.title}
                  </h1>
                </div>

                <div className="space-y-6">
                  <div className="flex items-center gap-3 justify-start text-zinc-800 font-black text-lg uppercase tracking-widest">
                    <FileText size={22} className="text-primary" />
                    <span>تفاصيل الاستفهام</span>
                  </div>
                  <div className="text-lg text-zinc-700 leading-relaxed font-medium bg-zinc-50/50 p-10 rounded-[2.5rem] border-2 border-dashed border-zinc-100">
                    {request.description}
                  </div>
                </div>

                {request.goal && (
                  <div className="space-y-6">
                    <div className="flex items-center gap-3 justify-start text-zinc-800 font-black text-lg uppercase tracking-widest">
                      <Target size={22} className="text-accent" />
                      <span>الهدف المرجو تحقيقه</span>
                    </div>
                    <div className="text-lg text-zinc-800 font-bold italic bg-accent/5 p-10 rounded-[2.5rem] border-2 border-accent/10 border-dashed">
                      "{request.goal}"
                    </div>
                  </div>
                )}

                {!isOwner && isMufhem && request.status === 'active' && !myOffer && (
                  <div className="pt-10 space-y-2">
                    {cancelRestricted && (
                      <div className="rounded-2xl border-2 border-amber-200 bg-amber-50 p-5 text-right space-y-1">
                        <p className="font-black text-amber-900">تقديم العروض مقفول مؤقتًا — باقي {restrictionDays} يوم، بسبب تكرار الإلغاء.</p>
                      </div>
                    )}
                    <ActionButton
                      block
                      label="قدّم عرضك"
                      detail={cancelRestricted ? `مقفول مؤقتًا ${restrictionDays} يوم` : "اختر سعرك وموعدك"}
                      disabled={genderBlocked || cancelRestricted}
                      onClick={() => router.push(`/requests/${requestId}/make-offer`)}
                      className="h-20 rounded-[2rem] text-2xl bg-primary shadow-2xl hover:scale-[1.02] transition-all"
                    />
                    {genderBlocked && <p className="text-center text-sm font-black text-red-600">لا يمكنك تقديم عرض لهذا المستخدم</p>}
                  </div>
                )}

                {(isOwner || (currentUser && request.mufhemId === currentUser.uid)) && (request.status === 'paid' || request.status === 'completed') && (
                  <div className="pt-6 space-y-4 border-t-2 border-dashed">
                    {recordingNotice && (
                      <p className="text-sm font-bold text-zinc-500 bg-zinc-50 rounded-2xl p-4">{recordingNotice}</p>
                    )}
                    {complaintRef ? (
                      <div className="flex items-center justify-between bg-orange-50 border-2 border-orange-100 rounded-2xl p-4">
                        <span className="font-black text-orange-700">شكوى {complaintRef.referenceNumber}</span>
                        <Badge className={complaintRef.status === "open" ? "bg-orange-200 text-orange-800" : "bg-green-200 text-green-800"}>
                          {complaintRef.status === "open" ? "قيد المراجعة" : complaintRef.status === "auto_approved" ? "استرداد كامل" : "تم البت"}
                        </Badge>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center gap-2 justify-start text-zinc-800 font-black">
                          <MessageSquare size={18} /> شكوى على الجلسة
                        </div>
                        <select value={complaintType} onChange={(e) => setComplaintType(e.target.value)} className="h-12 w-full rounded-xl border-2 font-bold px-3 bg-white">
                          <option value="quality">جودة الشرح — خلال 24 ساعة</option>
                          <option value="absence">غياب المفهم — خلال 24 ساعة</option>
                          <option value="technical">عطل تقني — خلال 30 يومًا</option>
                        </select>
                        <textarea value={complaintText} onChange={(e) => setComplaintText(e.target.value)} placeholder="اكتب تفاصيل الشكوى (سيراجعها فريق الإدارة مع تسجيل الجلسة)" className="w-full min-h-24 rounded-xl border-2 font-bold p-3" />
                        <ActionButton
                          label="قدّم الشكوى"
                          detail="هيظهر لك رقم مرجعي وحالتها"
                          disabled={complaintText.trim().length < 5}
                          onClick={async () => {
                            try {
                              const { firebaseApp } = initializeFirebase();
                              const r: any = await httpsCallable(getFunctions(firebaseApp, "us-central1"), "fileSessionComplaint")({ requestId, type: complaintType, text: complaintText.trim() });
                              setComplaintRef({ referenceNumber: r.data?.referenceNumber, status: r.data?.status, type: complaintType });
                              setComplaintText("");
                              toast({ title: `تم تسجيل الشكوى ${r.data?.referenceNumber || ""}` });
                            } catch (e: any) { toast({ variant: "destructive", title: "تعذر إرسال الشكوى", description: e?.message }); }
                          }}
                        />
                      </>
                    )}
                  </div>
                )}

                {isOwner && request.status === 'paid' && !request.recordingStartedAtMs && !request.recordingStopped && (
                  <div className="pt-4">
                    {/* SHR-09: العدول قبل بدء الجلسة — رد كامل بنفس وسيلة الدفع خلال 7 أيام من التعاقد */}
                    <ActionButton
                      label="ألغِ الجلسة"
                      detail="رد كامل بنفس وسيلة الدفع"
                      variant="outline"
                      onClick={async () => {
                        if (!window.confirm("إلغاء الجلسة قبل بدئها؟ هيتم رد المبلغ كامل بنفس وسيلة الدفع.")) return;
                        try {
                          const { firebaseApp } = initializeFirebase();
                          const r: any = await httpsCallable(getFunctions(firebaseApp, "us-central1"), "cancelIstifham")({ requestId, choice: "refund" });
                          toast({ title: "تم إلغاء الجلسة", description: r.data?.refundId ? "طلب الاسترداد اتفتح على نفس وسيلة الدفع." : undefined });
                        } catch (e: any) { toast({ variant: "destructive", title: "تعذر الإلغاء", description: e?.message }); }
                      }}
                    />
                  </div>
                )}

                {isOwner && request.status === 'paid' && (
                  <div className="pt-6">
                    <ActionButton block variant="outline" label="أكّد اكتمال الجلسة" detail="حصة المفهم تتحول محجوزة" className="h-14 rounded-2xl" onClick={async () => {
                      try {
                        const { firebaseApp } = initializeFirebase();
                        await httpsCallable(getFunctions(firebaseApp, "us-central1"), "completeIstifham")({ requestId });
                        toast({ title: "تم تأكيد اكتمال الجلسة", description: "حصة المفهم بقت محجوزة في مستحقاته وتتحرر بعد 14 يومًا من انتهاء الجلسة إذا مفيش شكوى." });
                      } catch (e: any) { toast({ variant: "destructive", title: "تعذر التأكيد", description: e?.message }); }
                    }} />
                  </div>
                )}

                {myOffer && !isOwner && request.status === 'active' && (
                  <div className="p-8 bg-blue-50 rounded-3xl border-2 border-dashed border-blue-200 space-y-4">
                    <div className="flex justify-between items-center">
                      <h4 className="text-blue-700 font-black text-xl flex items-center gap-2"><CheckCircle2/> لقد قدمت عرضاً بالفعل</h4>
                      <Badge className="bg-blue-600">قيد الانتظار</Badge>
                    </div>
                    <p className="text-blue-600 font-bold italic">"{myOffer.details}"</p>
                    <div className="pt-4 border-t border-blue-100 flex justify-between items-center text-blue-800 font-black">
                      <span>سعرك: {myOffer.amount} ج.م</span>
                      <ActionButton label="عدّل العرض" detail="قبل قبول المستفهم" variant="ghost" size="sm" onClick={()=>router.push(`/requests/${requestId}/make-offer`)} className="text-blue-600 hover:bg-blue-100" />
                    </div>
                  </div>
                )}

                {isOwner && request.status === 'active' && (
                  <div className="space-y-8 pt-10">
                    <h3 className="text-2xl font-black border-r-8 border-primary pr-4 flex items-center gap-3">
                      العروض المقدمة ({offers?.length || 0})
                    </h3>
                    <div className="grid gap-6">
                      {offers?.map((offer: any) => {
                        const offerer = (publicUsers || []).find((u: any) => u.id === offer.mufhemId);
                        return (
                          <Card key={offer.id} className="rounded-3xl border-2 hover:border-primary/20 transition-all shadow-md overflow-hidden bg-white">
                            <CardContent className="p-6 flex flex-col md:flex-row justify-between items-center gap-6">
                              <div className="flex items-start gap-4 text-right flex-1">
                                <Avatar className="h-16 w-16 border-2 border-white shadow-lg">
                                  <AvatarImage src={offer.mufhemAvatar} />
                                  <AvatarFallback className="bg-primary/10 text-primary font-black">{offer.mufhemName?.charAt(0)}</AvatarFallback>
                                </Avatar>
                                <div>
                                  <div className="flex items-center gap-2">
                                    <h4 className="font-black text-xl flex items-center gap-1">
                                      {offer.mufhemName}
                                      {offerer?.isVerified && <VerifiedBadge size={16} className="text-blue-500" />}
                                    </h4>
                                    <Badge className="bg-yellow-50 text-yellow-600 border-none font-black text-[10px]">5.0 <Star size={10} className="fill-yellow-500 mr-1"/></Badge>
                                    {offer.status?.startsWith('cancelled') && (
                                      <Badge className="bg-zinc-200 text-zinc-700 border-none font-black text-[10px]">ملغي</Badge>
                                    )}
                                  </div>
                                  <p className="text-sm text-zinc-600 font-medium mt-1 line-clamp-2">"{offer.details}"</p>
                                  <div className="flex gap-4 mt-3 text-[10px] font-bold text-zinc-400">
                                    <span className="flex items-center gap-1"><Clock size={12}/> الموعد: {offer.duration} يوم</span>
                                    <span className="flex items-center gap-1"><BadgeCent size={12}/> السعر: {offer.amount} ج.م</span>
                                  </div>
                                </div>
                              </div>
                              <div className="flex flex-col gap-2 w-full md:w-auto">
                                <ActionButton label="اقبل وابدأ" detail={`${offer.amount} ج.م`} onClick={() => acceptOffer(offer)} className="bg-green-600 hover:bg-green-700 rounded-xl" />
                                <ActionButton label="استفسر" detail="افتح المحادثة" variant="outline" onClick={() => router.push('/messages')} className="rounded-xl border-primary text-primary" />
                              </div>
                            </CardContent>
                          </Card>
                        );
                      })}
                      {(!offers || offers.length === 0) && (
                        <div className="py-16 text-center text-muted-foreground font-bold italic border-2 border-dashed rounded-3xl bg-zinc-50">
                          لا توجد عروض مقدمة بعد.
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {isOwner && request.status === 'accepted' && (
                  <div className="relative group animate-in slide-in-from-bottom-6 duration-700">
                    <div className="absolute -inset-4 bg-gradient-to-r from-blue-600 to-primary rounded-[4rem] blur-xl opacity-20 group-hover:opacity-30 transition-opacity"></div>
                    <div className="relative bg-white border-4 border-blue-500/20 p-10 md:p-14 rounded-[3.5rem] shadow-2xl flex flex-col items-center text-center space-y-8">
                      <div className="bg-blue-100 w-24 h-24 rounded-[2rem] flex items-center justify-center text-blue-600 shadow-inner">
                        <ShieldCheck size={56} />
                      </div>
                      <div className="space-y-3">
                        <h3 className="text-3xl md:text-4xl font-black text-zinc-900">جاهز لبدء التعلم؟</h3>
                        <p className="text-xl text-zinc-500 font-bold max-w-lg mx-auto">
                          لقد قبل المفهم <span className="text-blue-600 underline decoration-dotted">{request.mufhemName}</span> طلبك. يرجى تأمين الرصيد لتفعيل غرفة المحاضرة.
                        </p>
                      </div>
                      
                      <div className="w-full max-w-md p-6 bg-zinc-50 rounded-[2rem] border-2 border-dashed flex justify-between items-center px-10">
                        <span className="text-zinc-400 font-black text-sm uppercase">إجمالي المطلوب</span>
                        <span className="text-4xl font-black text-primary">{request.amount} <span className="text-lg">ج.م</span></span>
                      </div>

                      <ActionButton
                        block
                        label="أتمم الدفع"
                        detail={`${request.amount} ج.م — يفتح المحاضرة بعد التأكيد`}
                        onClick={() => router.push(`/checkout/${requestId}`)}
                        className="h-24 rounded-[2.5rem] bg-blue-600 hover:bg-blue-700 text-white text-2xl shadow-2xl shadow-blue-600/30 transition-all hover:scale-[1.02] active:scale-95"
                      />
                    </div>
                  </div>
                )}

                {(isOwner || isMufhem) && request.status === 'paid' && (
                  <div className="bg-green-50 p-12 rounded-[3.5rem] border-4 border-dashed border-green-200 flex flex-col items-center text-center space-y-8 animate-in zoom-in">
                    <div className="bg-white p-6 rounded-full shadow-xl text-green-600">
                      <Zap size={48} className="fill-current" />
                    </div>
                    <div className="space-y-2">
                      <h4 className="text-3xl font-black text-green-900">المحاضرة مدفوعة وجاهزة!</h4>
                      <p className="text-lg text-green-700 font-bold">تم تأمين الرصيد بنجاح. اضغط أدناه للدخول للغرفة المباشرة.</p>
                    </div>
                    <ActionButton
                      label="ادخل المحاضرة"
                      detail="تفتح في التطبيق"
                      onClick={() => { window.location.href = `fahmny://meeting/${request.id}`; }}
                      className="h-20 rounded-[2rem] bg-green-600 hover:bg-green-700 text-2xl shadow-2xl shadow-green-600/20 transition-all hover:scale-105"
                    />
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          <div className="lg:col-span-4 space-y-8">
            <Card className="rounded-[2.5rem] bg-white p-8 space-y-8 shadow-xl border-none">
              <div className="space-y-6">
                <div className="flex justify-between items-center">
                  <span className="text-zinc-400 font-black text-xs uppercase tracking-widest">الميزانية</span>
                  <span className="text-primary font-black text-4xl tabular-nums">{request.amount} <span className="text-sm">ج.م</span></span>
                </div>
                <div className="pt-6 border-t border-dashed space-y-2 text-right">
                  <span className="text-zinc-400 font-black text-xs uppercase tracking-widest block mb-2">الموعد المطلوب</span>
                  <div className="flex items-center gap-3 justify-end text-zinc-800 font-black">
                    <Calendar size={18} className="text-primary" />
                    <span className="text-lg">{new Date(request.meetingTime).toLocaleDateString('ar-EG', { weekday: 'long', day: 'numeric', month: 'long' })}</span>
                  </div>
                  <div className="flex items-center gap-3 justify-end text-zinc-500 font-bold mr-7">
                    <Clock size={16} />
                    <span>الساعة {new Date(request.meetingTime).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}</span>
                  </div>
                </div>
              </div>
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}
