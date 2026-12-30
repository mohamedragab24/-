
"use client";

import { useEffect, useState } from "react";
import { useUser, useFirestore, useCollection, useMemoFirebase, initializeFirebase } from "@/firebase";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { collection, query, where, addDoc, orderBy } from "firebase/firestore";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { 
  HelpCircle, 
  History, 
  Plus, 
  Hash, 
  MessageSquare,
  User,
  GraduationCap
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { ActionButton } from "@/components/ui/action-button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";

const FAQS_DATA = {
  general: [
    { q: "ما هي منصة فهمت وما الذي يميزها؟", a: "الفهم اللحظي: ربط مباشر بين من يريد أن يفهم ومن يجيد التفهيم، في جلسات موثقة ومسجلة مع وساطة مالية تضمن حق الطرفين، بالإضافة للكورسات الجاهزة والمجموعات الدراسية التفاعلية." },
    { q: "هل يمكنني استخدام حسابي كمستفهم ومفهم في نفس الوقت؟", a: "نعم، بضغطة زر واحدة يمكنك التحول من واجهة المستفهم لطلب المساعدة، إلى واجهة المفهم لتقديم عروضك ومساعدة الآخرين، دون الحاجة لإنشاء حسابين." },
    { q: "ما هي الموضوعات الممنوع الاستفهام عنها؟", a: "يمنع منعًا باتًا التطرق للسياسة، الفتاوى الدينية، الاستشارات الطبية أو القانونية التي يترتب عليها علاج أو إجراء، وكل ما يخالف الشريعة الإسلامية أو القوانين العامة." },
    { q: "ما هو الإجراء المتبع في حال حدوث خلاف أثناء الجلسة؟", a: "تعتمد المنصة على تسجيل الجلسة كمرجع أساسي (وهو تسجيل مؤقت: يتم حذف تسجيل جلسة الاستفهام تلقائيًا بعد 35 يومًا من انتهاء الجلسة، وتبقى تسجيلات جلسات المجموعات محفوظة حتى يقوم صاحب المجموعة بحذفها أو يتم حذف المجموعة). ويتم تقديم الشكوى خلال 24 ساعة من انتهاء الجلسة، وفي حال وجود شكوى يقوم فريق الدعم الفني بمراجعة التسجيل والتحكيم بين الطرفين بناء على محتوى الشرح." },
    { q: "ما هي الفترة المجانية في المنصة؟", a: "الفترة المجانية الوحيدة هي أسبوع كامل في أول مجموعة تنشئها (بحد أقصى 50 طالبًا و25 جيجابايت)، وتنطبق عليها كل سياسات المنصة وشروطها كما تنطبق على ما بعدها. لا توجد فترة مجانية للاستفهامات أو الكورسات الجاهزة." },
    { q: "متى يكون توثيق الهوية إجباريًا؟", a: "قبل فتح أول مجموعة، أو تقديم أول عرض تفهيم، أو رفع أول كورس، وقبل سحب الأرباح." },
  ],
  student: [
    { q: "كيف أطلب \"استفهاماً\" جديداً؟", a: "من زر طرح استفهام اكتب عنوانًا واضحًا ووصفًا تفصيليًا وهدفك، وحدد ميزانيتك وموعدك، ثم قارن العروض واختر الأنسب." },
    { q: "هل هناك حد أقصى لعدد الاستفهامات؟", a: "لا يوجد حد أقصى؛ يمكنك طرح ما تشاء من الاستفهامات في أي وقت." },
    { q: "كيف أختار أفضل مفهوم من بين المتقدمين؟", a: "يمكنك تصفح الملف الشخصي، والاطلاع على التقييمات السابقة (إن وجد)، ومراجعة معرض أعماله للتأكد من خبرته." },
    { q: "ماذا أفعل إذا لم أفهم الشرح أثناء الجلسة؟", a: "اطلب الإعادة فورًا؛ فالوقت ملكك، وعند إنهاء الجلسة ستسأل: هل حققت هدفك من الاستفهام؟" },
    { q: "هل يمكنني التواصل مع المفهم خارج المنصة؟", a: "يمنع تمامًا تبادل أرقام الهواتف أو الروابط الخارجية. أي تواصل خارج المنصة يلغي حقك في الضمان ويعرض حسابك للإغلاق." },
    { q: "ما هي طرق الدفع المتاحة؟", a: "نوفر وسائل دفع آمنة (بطاقات، محافظ إلكترونية)، ويتم دفع قيمة الجلسة أو الكورس أو الاشتراك مباشرة من وسيلة الدفع. ولا يوجد شحن رصيد أو محفظة داخل المنصة." },
    { q: "هل الجلسة تكون مسجلة دائمًا؟", a: "نعم، الجلسة تسجل لضمان جودة الخدمة ولحماية حقك في حال أردت تقديم شكوى أو مراجعة المعلومة لاحقًا." },
    { q: "ما هو أقل سعر يمكنني وضعه للاستفهام؟", a: "الحد الأدنى للسعر يعتمد على نوع الجلسة ومدتها: 30 دقيقة صوتية: 50 جنيهًا · 30 دقيقة فيديو: 160 جنيهًا · 60 دقيقة صوتية: 100 جنيه · 60 دقيقة فيديو: 320 جنيهًا · 90 دقيقة صوتية: 150 جنيهًا · 90 دقيقة فيديو: 450 جنيهًا · 120 دقيقة صوتية: 200 جنيه · 120 دقيقة فيديو: 600 جنيه. وتشمل جلسة الفيديو الصوت والمحادثة ومشاركة الملفات والسبورة والكاميرا ومشاركة الشاشة، ويستطيع المفهم والمستفهم فتح هذه العناصر، ولكن لا يمكن فتح عنصرين في الوقت نفسه: فإذا فتح أحدهما الكاميرا تغلق الكاميرا ومشاركة الشاشة عند الطرف الآخر، وإذا فتح مشاركة الشاشة تغلق الكاميرا عند الطرف الذي فتحها. فالعنصر المفتوح واحد فقط في أي لحظة: كاميرا، أو مشاركة شاشة، أو مشاركة ملف، أو سبورة، عند المفهم فقط أو المستفهم فقط، وإذا فتح عنصر آخر يغلق العنصر المفتوح. وتشمل جلسة الصوت الصوت والمحادثة ومشاركة الملفات والسبورة فقط، ولا يمكن مشاركة الملفات والسبورة في الوقت نفسه، سواء من طرف واحد أو من الطرفين. وعند التسجيل يتم تسجيل الصوت فقط." },
    { q: "ما الفرق بين «مدفوعاتي» و«مستحقاتي»؟", a: "«مدفوعاتي» هي كل مبلغ دفعته أنت للمنصة (جلسة أو كورس أو اشتراك مجموعة أو ترقية شريحة أو مساحة إضافية)، ومقسومة إلى «خالصة» و«معلقة». و«مستحقاتي» هي كل مبلغ مستحق لك أنت كمُفَهِّم من حصتك في الجلسات والكورسات، وحالاتها: «محجوز» (بعد الجلسة وقبل انتهاء مدة الحجز أو قرار المراجعة)، و«متاح» (جاهز للسحب)، و«مصروف» (تم تحويله)، و«مطالبة» (قيد المراجعة). الحسابان منفصلان تمامًا. وفيه كمان «محفظة» مستقلة تشحنها من صفحة المحفظة عن طريق باي موب، وتقدر تدفع منها في الكورسات والجلسات — والرصيد بيتحسب من الدفتر مش رقم مخزَّن في الحساب." },
    { q: "هل يظهر استفهامي للجميع فور كتابته؟", a: "لا، يخضع الاستفهام للمراجعة من قبل فريقنا للتأكد من عدم مخالفته للشروط، ثم يظهر للمفهمين المناسبين." },
  ],
  teacher: [
    { q: "كيف أبدأ بتقديم عروض تفهيم؟", a: "يجب عليك أولًا إكمال ملفك الشخصي وتوثيق هويتك. بعد موافقة الإدارة، يمكنك البدء في تقديم العروض." },
    { q: "ما هي نسبة المنصة؟", a: "السؤال: «ما هي نسبة المنصة؟» — الإجابة: في جلسة التفهيم نسبة المفهم %80 ونسبة المنصة %20، ويتم خصمهما من حصة المفهم فقط. وفي بيع الكورس الجاهز نسبة المفهم %85 ونسبة المنصة %15. ويدفع المستفهم سعرًا واحدًا، ولا توجد عليه أي نسبة أو رسوم، وتكلفة وسيلة الدفع على المنصة وليست على المستخدم." },
    { q: "ماهو معرض الأعمال وكيف أستفيد منه؟", a: "هو واجهتك الاحترافية؛ احرص على إضافة نماذج شرح فيديوهات قصيرة تعبر عن مهاراتك لزيادة فرص اختيارك." },
    { q: "متى يمكنني سحب أرباحي؟", a: "بعد انتهاء الجلسة وتأكيد المستفهم، تتحول الحصة إلى «محجوزة» في «مستحقاتي»، وتتحول إلى «متاح» بعد 14 يومًا من انتهاء الجلسة إذا لم توجد شكوى، أو بعد قرار المراجعة بحد أقصى 35 يومًا إذا وجدت شكوى. وبعد ذلك يمكنك طلب السحب، والحد الأدنى للسحب هو 5 دولار أو 200 جنيه مصري أو الحد الأدنى لوسيلة السحب." },
    { q: "ماذا يحدث إذا قدم المستفهم شكوى كيدية؟", a: "لا داعي للقلق؛ فريقنا يراجع تسجيل الجلسة بالكامل. إذا ثبت تقديمك للشرح بشكل جيد، سيتم رفض الشكوى وتحويل المبلغ لك." },
    { q: "هل يمكنني الاعتراف بالخطأ إذا لم أستطع إيصال المعلومة؟", a: "نعم، نوفر خيار الاعتراف بالخطأ قبل إنهاء الجلسة لإنهاء النزاع وديًا وتخفيف العواقب الإدارية." },
    { q: "كيف أحافظ على تقييم مرتفع؟", a: "بقراءة التفاصيل جيدًا، التأكد من قدرتك على التفهيم، الالتزام بالموعد، واستخدام أسلوب شرح مبسط." },
    { q: "هل يحق لي رفض تقديم شرح لموضوع معين؟", a: "بالطبع، أنت تختار الاستفهامات التي تناسب خبرتك فقط." },
    { q: "ماذا لو انقطع الإنترنت لدي أثناء الجلسة؟", a: "حاول العودة فورًا. التكرار قد يؤدي لفتح شكوى وضياع قيمة الجلسة عليك." },
    { q: "هل يمكنني تعديل عرضي بعد تقديمه؟", a: "لا يمكنك تعديل القيمة أو التفاصيل بعد النشر، لذا احرص على الدقة قبل الإرسال." },
    { q: "لماذا تم رفض صورة ملفي أو نبذتي أو أحد أعمالي؟", a: "تخضع البيانات للمراجعة اليدوية، وقد يتم الرفض إذا كانت الصورة غير لائقة أو تحتوي النبذة على وسائل تواصل خارجية." },
  ],
  groups: [
    { q: "كم تكلفة إنشاء مجموعة؟", a: "الاشتراك الشهري يدفع مقدمًا حسب الشريحة التي تختارها (سعة الطالب ومساحة التخزين). والجدول الكامل والأسعار الحالية موجودة في صفحة المجموعات. وعند تعدد المجموعات يوجد خصم على قيمة الاشتراك." },
    { q: "هل توجد تجربة مجانية للمجموعات؟", a: "نعم، أسبوع كامل مجاني في أول مجموعة تنشئها فقط، بحد أقصى 50 طالبًا و25 جيجابايت، تضيف فيه طلابك ومحتواك وتجرب كل شيء قبل الدفع." },
    { q: "ماذا يحدث إذا لم أجدد اشتراك المجموعة؟", a: "تمنح 3 أيام سماح بوصول كامل، ثم 10 أيام قراءة فقط لطلابك الحاليين دون إضافة طالب أو محتوى جديد، ثم يعلق الحساب مؤقتًا مع بقاء بياناتك 30 يومًا قبل الحذف النهائي بعد إخطارك." },
    { q: "ماذا يحدث إذا غيرت شريحة اشتراك مجموعتي قبل نهاية الشهر؟", a: "يبدأ اشتراك جديد بالشريحة الجديدة من يوم التغيير ويحتسب شهر كامل من تاريخه، ولا يسترد أو يرحل المتبقي من الشهر السابق." },
    { q: "كيف أبيع كورسًا جاهزًا على المنصة؟", a: "وثق هويتك ثم ارفع كورسك بوصف دقيق. تقتطع المنصة %15 فقط من كل عملية بيع لفترة محدودة، وتحصل أنت على الباقي." },
    { q: "ماذا يحصل الطالب بعد إتمام الكورس؟", a: "يحصل على شهادة موثقة من منصة فهمت تفيد بإتمامه لهذا الكورس ويظهر عليها بيانات الكورس ودرجة الطالب فيه." },
    { q: "هل يمكن للطالب استرداد قيمة الكورس؟", a: "نعم، خلال 14 يومًا من الشراء بشرط ألا يكون قد تجاوز مشاهدة %30 من المحتوى. والتفاصيل في سياسة الاسترجاع." },
    { q: "كيف أحذف حسابي؟ وهل يمكن استعادته؟", a: "من صفحة «حذف حسابي». يتم تأكيد الطلب بكلمة المرور أو كود تحقق، ويغلق الحساب فورًا ويبدأ عداد 14 يومًا يمكنك خلالها إلغاء الطلب. بعد انتهاء المدة تحذف بياناتك ووثائقك نهائيًا، ولا يمكن استعادة الحساب. يجب سداد أي مديونية وإغلاق مجموعاتك وإنهاء أي استرداد معلق أولًا. والحذف لا يعيد قيمة الكورسات أو الاشتراكات." },
    { q: "هل يمكنني استرداد قيمة اشتراك المجموعة؟", a: "الاشتراك غير قابل للاسترداد بعد بدء سريانه، لأن كل مجموعة تبدأ بأسبوع مجاني كامل (حتى 50 طالبًا و25 جيجابايت) يتيح تجربة الخدمة قبل الدفع. والاستثناء الوحيد: إذا كانت المجموعة فارغة تمامًا، ولا يوجد أي محتوى مرفوع ولا أي طالب انضم، يمكنك طلب استرداد كامل خلال 14 يومًا من بداية الاشتراك. وإذا حدثت مشكلة فنية من جانب المنصة وثبتت بالدليل، يتم التعويض حسب ما ترى إدارة المنصة طبقًا للمشكلة." },
    { q: "كيف أوقف اشتراك المجموعة؟", a: "يتم إيقاف الاشتراك بحذف المجموعة وإنهائها من صفحتها بعد تأكيد مزدوج، ويشمل الحذف المحتوى والطلاب والتسجيلات نهائيًا. ولا يوجد زر باسم «إلغاء التجديد»، ولا يتم تجديد الاشتراك إلا بفعل صريح منك." },
  ],
};

export default function SupportPage() {
  const { user } = useUser();
  const firestore = useFirestore();
  const { toast } = useToast();
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [newTicket, setNewTicket] = useState({ subject: "", message: "" });

  const ticketsQuery = useMemoFirebase(() => {
    if (!firestore || !user) return null;
    return query(collection(firestore, "supportTickets"), where("userId", "==", user.uid), orderBy("createdAt", "desc"));
  }, [firestore, user]);

  const { data: tickets } = useCollection(ticketsQuery);

  const handleCreateTicket = async () => {
    if (!firestore || !user || !newTicket.subject || !newTicket.message) {
      toast({ variant: "destructive", title: "بيانات ناقصة" });
      return;
    }
    try {
      await addDoc(collection(firestore, "supportTickets"), {
        userId: user.uid,
        userName: user.displayName || "مستخدم",
        subject: newTicket.subject,
        status: "open",
        createdAt: new Date().toISOString(),
        lastUpdate: new Date().toISOString()
      });
      toast({ title: "تم إرسال التذكرة بنجاح" });
      setNewTicket({ subject: "", message: "" });
      setIsDialogOpen(false);
    } catch (e) {
      toast({ variant: "destructive", title: "خطأ في الإرسال" });
    }
  };

  // SHR-05 / SHR-10: شكوى على جلسة من صفحة الدعم — نفس دالة fileSessionComplaint اللي في التطبيق
  const [complaint, setComplaint] = useState({ sessionRef: "", type: "quality", text: "" });
  const [myComplaints, setMyComplaints] = useState<any[]>([]);
  const [sendingComplaint, setSendingComplaint] = useState(false);
  const loadComplaints = async () => {
    try {
      const r: any = await httpsCallable(getFunctions(initializeFirebase().firebaseApp, "us-central1"), "getMyComplaints")({});
      setMyComplaints(r.data?.rows || []);
    } catch (_) {}
  };
  useEffect(() => { if (user) loadComplaints(); }, [user]);
  const submitComplaint = async () => {
    const ref = complaint.sessionRef.trim();
    if (!ref) { toast({ variant: "destructive", title: "اكتب رقم الجلسة" }); return; }
    if (!complaint.text.trim()) { toast({ variant: "destructive", title: "اكتب تفاصيل الشكوى" }); return; }
    setSendingComplaint(true);
    try {
      const payload: any = { type: complaint.type, text: complaint.text.trim() };
      if (ref.includes("_")) { const [gid, sid] = ref.split("_"); payload.groupId = gid; payload.sessionId = sid; }
      else payload.requestId = ref;
      const r: any = await httpsCallable(getFunctions(initializeFirebase().firebaseApp, "us-central1"), "fileSessionComplaint")(payload);
      toast({ title: `تم تسجيل الشكوى ${r.data?.referenceNumber || ""}`, description: r.data?.status === "auto_approved" ? "تم الاسترداد الكامل تلقائيًا" : "هيظهر قرارها في نفس المكان" });
      setComplaint({ sessionRef: "", type: "quality", text: "" });
      loadComplaints();
    } catch (e: any) {
      toast({ variant: "destructive", title: "تعذر تسجيل الشكوى", description: e?.message });
    } finally { setSendingComplaint(false); }
  };

  return (
    <div className="p-6 md:p-10 max-w-5xl mx-auto space-y-16 mb-24 text-right" dir="rtl">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-6 border-r-8 border-primary pr-6">
        <div>
          <h1 className="text-4xl md:text-5xl font-black font-headline text-zinc-900">الأسئلة الشائعة</h1>
          <p className="text-muted-foreground text-lg font-bold">كل ما تحتاج معرفته حول تجربة التعلم في فهمت.</p>
        </div>
        <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
          <Button onClick={() => setIsDialogOpen(true)} className="h-16 px-10 rounded-2xl font-black text-xl shadow-xl"><Plus className="ml-2"/> تذكرة دعم جديدة</Button>
          <DialogContent className="rounded-[3rem] text-right" dir="rtl">
            <DialogHeader><DialogTitle className="text-right text-3xl font-black">فتح تذكرة دعم</DialogTitle></DialogHeader>
            <div className="py-6 space-y-6">
              <div className="space-y-2">
                <Label className="font-black">الموضوع</Label>
                <Input value={newTicket.subject} onChange={(e)=>setNewTicket({...newTicket, subject: e.target.value})} className="h-14 rounded-xl border-2 font-bold" placeholder="ما هي مشكلتك؟" />
              </div>
              <div className="space-y-2">
                <Label className="font-black">التفاصيل</Label>
                <Textarea value={newTicket.message} onChange={(e)=>setNewTicket({...newTicket, message: e.target.value})} className="h-32 rounded-xl border-2 font-bold" placeholder="اشرح لنا المزيد..." />
              </div>
            </div>
            <DialogFooter><Button onClick={handleCreateTicket} className="w-full h-16 rounded-2xl font-black text-lg">إرسال التذكرة الآن</Button></DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      <section className="space-y-12">
        <div className="space-y-8">
          <h3 className="text-3xl font-black flex items-center gap-3"><HelpCircle className="text-primary"/> أولاً: أسئلة عامة</h3>
          <Accordion type="single" collapsible className="w-full space-y-4">
            {FAQS_DATA.general.map((faq, i) => (
              <AccordionItem key={i} value={`gen-${i}`} className="border-2 rounded-[2rem] bg-white px-6 overflow-hidden">
                <AccordionTrigger className="text-xl font-black text-zinc-800 hover:no-underline py-6 text-right">{faq.q}</AccordionTrigger>
                <AccordionContent className="text-lg font-bold text-zinc-500 leading-relaxed pb-6 border-t pt-4 text-right">{faq.a}</AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </div>

        <div className="space-y-8">
          <h3 className="text-3xl font-black flex items-center gap-3"><User className="text-primary"/> ثانياً: أسئلة المُستفهِم</h3>
          <Accordion type="single" collapsible className="w-full space-y-4">
            {FAQS_DATA.student.map((faq, i) => (
              <AccordionItem key={i} value={`stu-${i}`} className="border-2 rounded-[2rem] bg-white px-6 overflow-hidden">
                <AccordionTrigger className="text-xl font-black text-zinc-800 hover:no-underline py-6 text-right">{faq.q}</AccordionTrigger>
                <AccordionContent className="text-lg font-bold text-zinc-500 leading-relaxed pb-6 border-t pt-4 text-right">{faq.a}</AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </div>

        <div className="space-y-8">
          <h3 className="text-3xl font-black flex items-center gap-3"><GraduationCap className="text-primary"/> ثالثاً: أسئلة المُفَهِّم</h3>
          <Accordion type="single" collapsible className="w-full space-y-4">
            {FAQS_DATA.teacher.map((faq, i) => (
              <AccordionItem key={i} value={`tea-${i}`} className="border-2 rounded-[2rem] bg-white px-6 overflow-hidden">
                <AccordionTrigger className="text-xl font-black text-zinc-800 hover:no-underline py-6 text-right">{faq.q}</AccordionTrigger>
                <AccordionContent className="text-lg font-bold text-zinc-500 leading-relaxed pb-6 border-t pt-4 text-right">{faq.a}</AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </div>

        <div className="space-y-8">
          <h3 className="text-3xl font-black flex items-center gap-3"><GraduationCap className="text-primary"/> رابعاً: أسئلة المجموعات والكورسات</h3>
          <Accordion type="single" collapsible className="w-full space-y-4">
            {FAQS_DATA.groups.map((faq, i) => (
              <AccordionItem key={i} value={`grp-${i}`} className="border-2 rounded-[2rem] bg-white px-6 overflow-hidden">
                <AccordionTrigger className="text-xl font-black text-zinc-800 hover:no-underline py-6 text-right">{faq.q}</AccordionTrigger>
                <AccordionContent className="text-lg font-bold text-zinc-500 leading-relaxed pb-6 border-t pt-4 text-right">{faq.a}</AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </div>
      </section>

      <section className="space-y-6 pt-10 border-t">
        <h3 className="text-3xl font-black flex items-center gap-3"><MessageSquare className="text-primary"/> شكوى على جلسة</h3>
        <p className="text-sm font-bold text-muted-foreground">الشكوى على الجودة أو غياب المفهم تُقدَّم خلال 24 ساعة من انتهاء الجلسة، والشكوى على عطل تقني خلال 30 يومًا. اكتب رقم الاستفهام، أو رقم المجموعة والجلسة بالشكل groupId_sessionId.</p>
        <Card className="rounded-3xl border-2 p-6 bg-white space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label className="font-black">رقم الجلسة</Label>
              <Input value={complaint.sessionRef} onChange={(e) => setComplaint({ ...complaint, sessionRef: e.target.value })} className="h-14 rounded-xl border-2 font-bold" placeholder="رقم الاستفهام أو groupId_sessionId" />
            </div>
            <div className="space-y-2">
              <Label className="font-black">نوع الشكوى</Label>
              <select value={complaint.type} onChange={(e) => setComplaint({ ...complaint, type: e.target.value })} className="h-14 w-full rounded-xl border-2 font-bold px-3 bg-white">
                <option value="quality">جودة الشرح</option>
                <option value="absence">غياب المفهم</option>
                <option value="technical">عطل تقني</option>
              </select>
            </div>
          </div>
          <Textarea value={complaint.text} onChange={(e) => setComplaint({ ...complaint, text: e.target.value })} className="h-32 rounded-xl border-2 font-bold" placeholder="اكتب تفاصيل الشكوى" />
          <ActionButton label="قدّم الشكوى" detail="هيظهر لك رقم مرجعي وحالة الشكوى" onClick={submitComplaint} disabled={sendingComplaint} />
        </Card>
        {myComplaints.length > 0 && (
          <div className="grid gap-4">
            {myComplaints.map((c: any) => (
              <Card key={c.complaintId} className="rounded-2xl border-2 p-4 flex flex-row justify-between items-center gap-4 bg-white">
                <div className="text-right space-y-1">
                  <div className="font-black">{c.referenceNumber}</div>
                  <div className="text-xs text-muted-foreground font-bold">{c.type === "technical" ? "عطل تقني" : c.type === "absence" ? "غياب المفهم" : "جودة"} · {c.title || c.requestId}</div>
                </div>
                <Badge className={c.status === "open" ? "bg-orange-100 text-orange-600" : c.outcome === "breach" ? "bg-red-100 text-red-700" : "bg-green-100 text-green-700"}>
                  {c.status === "open" ? "مفتوحة" : c.status === "auto_approved" ? "استرداد كامل" : c.outcome === "breach" ? "مخالفة" : "لا مخالفة"}
                </Badge>
              </Card>
            ))}
          </div>
        )}
      </section>

      {tickets && tickets.length > 0 && (
        <section className="space-y-8 pt-10 border-t">
          <h3 className="text-3xl font-black flex items-center gap-3"><History className="text-primary"/> تذاكرك السابقة</h3>
          <div className="grid gap-6">
            {tickets.map(t => (
              <Card key={t.id} className="rounded-3xl border-2 p-6 flex flex-col md:flex-row justify-between items-center gap-6 bg-white hover:border-primary/20 transition-all">
                <div className="text-right space-y-1">
                  <h4 className="text-xl font-black">{t.subject}</h4>
                  <p className="text-xs text-muted-foreground flex items-center gap-1 justify-end"><Hash size={12}/> {t.id.slice(0,8)}</p>
                </div>
                <Badge className={t.status === 'open' ? 'bg-orange-100 text-orange-600 px-4 py-1 rounded-xl' : 'bg-green-100 text-green-600 px-4 py-1 rounded-xl'}>
                  {t.status === 'open' ? 'بانتظار الرد' : 'تم الرد'}
                </Badge>
              </Card>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
