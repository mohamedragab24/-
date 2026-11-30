
"use client";

import { Card, CardContent } from "@/components/ui/card";
import { useFirestore, useDoc, useMemoFirebase } from "@/firebase";
import { doc } from "firebase/firestore";
import { FileText, AlertCircle, ChevronLeft } from "lucide-react";
import Link from "next/link";

export default function TermsPage() {
  const firestore = useFirestore();
  const settingsRef = useMemoFirebase(() => {
    if (!firestore) return null;
    return doc(firestore, "settings", "general");
  }, [firestore]);

  const { data: settings } = useDoc(settingsRef);

  const terms = [
    { title: "عدم إنشاء أكثر من حساب", desc: "يُسمح بحساب واحد فقط لكل شخص؛ إنشاء أكثر من حساب يعرض جميع الحسابات للحظر النهائي." },
    { title: "الاستخدام الشخصي فقط", desc: "المستخدم المسجل هو الوحيد المسؤول عن حسابه، ولا يُسمح لشركات أو فرق عمل باستخدام حساب فردي." },
    { title: "عمولة المنصة على الاستفهامات", desc: "تُقتطع عمولة (20%) من أرباح المُفَهِّم على جلسات التفهيم؛ ولا يحق له طلب تحميلها للمُستَفهِم بشكل إضافي." },
    { title: "عمولة الكورسات الجاهزة", desc: "تُقتطع عمولة (10%) من قيمة كل عملية بيع لكورس جاهز، وذلك لفترة محدودة يُعلن عن انتهائها قبل تطبيق أي نسبة جديدة." },
    { title: "اشتراك المجموعات", desc: "إنشاء المجموعات الدراسية يكون بنظام اشتراك شهري يُدفع مقدمًا، ويحصل كل مستخدم على أسبوع مجاني واحد في أول مجموعة ينشئها فقط (بحد أقصى 50 طالبًا و25 جيجابايت مساحة خلال الأسبوع المجاني). الشرائح الشهرية: 199 جنيهًا (حتى 20 طالبًا و10 جيجابايت)، 499 جنيهًا (حتى 50 طالبًا و25 جيجابايت)، 949 جنيهًا (حتى 100 طالب و50 جيجابايت)، 1,499 جنيهًا (حتى 200 طالب و100 جيجابايت)، 2,999 جنيهًا (حتى 500 طالب و300 جيجابايت)، 3,999 جنيهًا (حتى 1,000 طالب و700 جيجابايت). خصومات تعدد المجموعات: مجموعتان خصم 5% على كلتيهما، من 3 إلى 5 مجموعات خصم 15%، من 6 إلى 10 مجموعات خصم 30%، وأكثر من 10 مجموعات خصم 40%. الأسعار المعلنة شاملة الضرائب إن وجدت." },
    { title: "الدفع الخارجي", desc: "عرض أو طلب الدفع خارج المنصة يؤدي للحظر الفوري والنهائي دون الرجوع للمستخدم." },
    { title: "التواصل الخارجي", desc: "الإصرار على التواصل خارج المنصة دون ضرورة تقنية يرفع يد المنصة عن ضمان الحقوق ويعرضك للحظر." },
    { title: "الوساطة الممنوعة", desc: "يُحظر على المُفَهِّم لعب دور الوسيط (استلام طلب ثم توظيف شخص آخر لتنفيذه)؛ الحساب للأفراد فقط." },
    { title: "المحتوى الفكري", desc: "لا يحق للمستفهم تسجيل الجلسة لاستخدامها خارج المنصة سواء كان استخداماً تجارياً أو غير تجاري، ولا يحق للطالب تحميل أو إعادة بيع أو مشاركة محتوى الكورسات أو المجموعات خارج المنصة." },
    { title: "الاستخدام السياسي والديني", desc: "يُحظر استخدام الموقع لأغراض سياسية أو طائفية أو الإساءة لأي دولة أو معتقد." },
    { title: "الاستشارات والفتاوى", desc: "يمنع منعاً باتاً استخدام المنصة للاستشارات الطبية التي يترتب عليها علاج أو الاستشارات القانونية التي يترتب عليها إجراء أو الفتاوى الدينية عموماً وأي استخدام للمنصة في هذه الأمور فهو على المسؤولية الشخصية للمستخدمين ويعرض الحسابات للتعليق أو الإيقاف." },
    { title: "وسائل الدفع", desc: "يُمنع استخدام بطاقات ائتمانية أو حسابات مسروقة؛ اكتشاف ذلك يؤدي للملاحقة القانونية." },
    { title: "إلغاء الاستفهامات", desc: "إلغاء المُفَهِّم للاستفهامات التي قبلها بشكل متكرر دون سبب جوهري قد يعرض حسابه للتقييد." },
    { title: "حق الحذف", desc: "للمنصة الحق في حذف أي \"استفهام\" أو \"عرض\" أو \"عمل\" أو \"كورس\" أو \"مجموعة\" تراه مخالفاً أو يسبب ضرراً للمستخدمين." },
    { title: "المنازعات القانونية", desc: "تخضع كافة الشروط لقوانين الدولة المقر للمنصة، وتفصل المحاكم بها في حال تعذر الحل الودي." },
    { title: "التوثيق الإلزامي", desc: "توثيق الهوية إجباري قبل فتح أول مجموعة، أو تقديم أول عرض تفهيم، أو رفع أول كورس، ولا يُسمح بسحب الأرباح من الحساب إلا بعد إتمامه." },
    { title: "سن المستخدم", desc: "لا يُسمح باستخدام المنصة لمن هم دون سن 16 عامًا أو لمن لا يملك بطاقة هوية، وفي هذه الحالة فقط يمكن لوليّ الأمر إنشاء حساب باسمه الشخصي وإرسال الاستفهامات نيابةً عن الطفل، وتكون كامل المسؤولية على وليّ الأمر." },
    { title: "الحد الأدنى للسحب", desc: "يمكنك سحب أرباحك بالحد أدنى للسحب الخاص بوسيلة السحب الخاصة بك والمتاحة على المنصة." }
  ];

  return (
    <div className="p-6 md:p-10 max-w-4xl mx-auto space-y-16 mb-20 text-right" dir="rtl">
      <div className="text-center space-y-6 relative py-10">
        <div className="bg-primary/10 w-24 h-24 rounded-[2.5rem] flex items-center justify-center mx-auto text-primary shadow-inner mb-6">
          <FileText size={48} />
        </div>
        <h1 className="text-4xl md:text-7xl font-black font-headline tracking-tight text-zinc-900">
          شروط الاستخدام
        </h1>
        <p className="text-muted-foreground text-xl md:text-2xl max-w-4xl mx-auto leading-relaxed font-bold">
          استخدامك لـ فهمت يعني موافقتك الكاملة على هذه الشروط
        </p>
      </div>

      <div className="space-y-12">
        {terms.map((item, index) => (
          <div key={index} className="space-y-2 border-r-8 border-primary/10 pr-8 transition-all hover:border-primary">
            <h3 className="text-2xl font-black text-zinc-900 block">
              • {item.title}:
            </h3>
            <p className="text-lg text-zinc-600 font-bold leading-relaxed">
              {item.desc}
            </p>
          </div>
        ))}
      </div>

      <Card className="rounded-[3rem] bg-zinc-900 text-white overflow-hidden shadow-2xl border-none mt-20">
        <CardContent className="p-10 md:p-16 text-center space-y-8 relative">
          <div className="flex justify-center">
            <div className="bg-primary/20 p-4 rounded-3xl text-primary shadow-inner">
              <AlertCircle size={48} />
            </div>
          </div>
          <p className="text-zinc-400 text-xl md:text-2xl max-w-3xl mx-auto font-black leading-relaxed">
            يمكن لـ &quot;فهمت&quot; تعديل هذه الشروط في أي وقت، ويعتبر استمرارك في الاستخدام موافقة على التعديلات؛ لذا يرجى متابعة هذه الصفحة باستمرار.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
