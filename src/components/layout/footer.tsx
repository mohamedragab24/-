
"use client";

import Link from "next/link";
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from "@/lib/contact";
import { useFirestore, useDoc, useMemoFirebase } from "@/firebase";
import { doc } from "firebase/firestore";
import { 
  ShieldCheck, 
  Info, 
  FileText, 
  HelpCircle, 
  Briefcase, 
  BookOpen, 
  Facebook, 
  Youtube, 
  Send, 
  MessageSquare,
  Globe,
  RefreshCcw,
  Mail,
  Phone,
  Instagram,
  Twitter,
  Linkedin,
  Download
} from "lucide-react";

const ICON_MAP: Record<string, any> = {
  Facebook,
  Youtube,
  Send,
  MessageSquare,
  Instagram,
  Twitter,
  Linkedin,
  Globe
};

export function Footer() {
  const firestore = useFirestore();
  const settingsRef = useMemoFirebase(() => (firestore) ? doc(firestore, "settings", "general") : null, [firestore]);
  const { data: settings } = useDoc(settingsRef);

  // روابط افتراضية حقيقية تظهر قبل تحميل الإعدادات (بدل روابط # الوهمية)
  const DEFAULT_LINKS = [
    { id: 'd1', label: 'تليجرام', url: 'https://t.me/FAHEMNY', icon: 'Send' },
    { id: 'd2', label: 'واتساب', url: 'https://whatsapp.com/channel/0029VbBNt0y0LKZ8hY8BWF1a', icon: 'MessageSquare' },
    { id: 'd3', label: 'فيسبوك', url: 'https://www.facebook.com/profile.php?id=61581756573184', icon: 'Facebook' },
    { id: 'd4', label: 'يوتيوب', url: 'https://youtube.com/channel/UCd5XJWKfw-bOBpvjlW-ML2w?si=4lk8qfXknylih4QV', icon: 'Youtube' },
    { id: 'd5', label: 'لينكد إن', url: 'https://www.linkedin.com/company/111977425/', icon: 'Linkedin' },
  ];
  // يستخرج الرابط فقط (لو الاسم اتكتب جوه الرابط بالغلط) ويتجاهل الروابط الفاضية و#
  const cleanUrl = (u: any) => {
    const m = String(u || "").match(/https?:\/\/[^\s]+/i);
    return m ? m[0] : "";
  };
  const rawLinks = settings?.socialLinks || DEFAULT_LINKS;
  const socialLinks = rawLinks
    .map((l: any) => ({ ...l, url: cleanUrl(l.url) }))
    .filter((l: any) => l.url);

  return (
    <footer className="bg-accent text-white mt-auto py-16" dir="rtl">
      <div className="max-w-7xl mx-auto px-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-12 text-right">
          <div className="space-y-6">
            <h4 className="font-black text-xl text-white">عن المنصة</h4>
            <ul className="space-y-4">
              <FooterLink href="/about" icon={Info} label="عن فهمت" />
              <FooterLink href="/guide" icon={BookOpen} label="الدليل الإرشادي" />
              <li><a href="/apk" className="text-white/90 hover:text-white font-bold text-md flex items-center gap-3 transition-colors group"><Download size={18} className="text-white/70 group-hover:text-white transition-colors" />تحميل تطبيق الأندرويد (APK)</a></li>
            </ul>
          </div>
          <div className="space-y-6">
            <h4 className="font-black text-xl text-white">(الشروط والسياسات)</h4>
            <ul className="space-y-4">
              <FooterLink href="/terms" icon={FileText} label="شروط الاستخدام" />
              <FooterLink href="/privacy-policy" icon={ShieldCheck} label="سياسة الخصوصية" />
              <FooterLink href="/refund-policy" icon={RefreshCcw} label="سياسة الاسترجاع" />
              <FooterLink href="/guarantees" icon={ShieldCheck} label="ضمان الحقوق" />
              <FooterLink href="/delete-account" icon={ShieldCheck} label="حذف حسابي" />
            </ul>
          </div>
          <div className="space-y-6">
            <h4 className="font-black text-xl text-white">المساعدة</h4>
            <ul className="space-y-4">
              <FooterLink href="/contact-us" icon={Phone} label="اتصل بنا" />
              <li>
                <a
                  href={SUPPORT_MAILTO}
                  className="text-white/90 hover:text-white font-bold text-md flex items-center gap-3 transition-colors group"
                  dir="ltr"
                >
                  <Mail size={18} className="text-white/70 group-hover:text-white transition-colors" />
                  {SUPPORT_EMAIL}
                </a>
              </li>
              <FooterLink href="/support" icon={HelpCircle} label="الأسئلة الشائعة" />
              <FooterLink href="/jobs" icon={Briefcase} label="الوظائف" />
            </ul>
          </div>
          <div className="space-y-6">
            <h4 className="font-black text-xl text-white">تابعنا</h4>
            <div className="flex flex-wrap gap-4">
              {socialLinks.map((link: any) => {
                const Icon = ICON_MAP[link.icon] || Globe;
                return (
                  <a 
                    key={link.id} 
                    href={link.url} 
                    target="_blank" 
                    rel="noopener noreferrer"
                    className="p-3 bg-white/10 rounded-xl transition-all hover:scale-110 hover:bg-white/20 hover:shadow-lg text-white"
                    title={link.label}
                  >
                    <Icon size={24} />
                  </a>
                );
              })}
            </div>
          </div>
        </div>
        <div className="pt-12 mt-12 border-t border-white/10 flex flex-col md:flex-row justify-between items-center gap-6">
          <p className="text-white/80 text-sm font-black">جميع الحقوق محفوظة © منصة فهمت 2026</p>
          <p className="text-white/80 text-sm font-black">
            من تطوير{' '}
            <Link href="/mohamed-ragab" className="text-white underline decoration-white/40 hover:decoration-white">
              محمد رجب
            </Link>
          </p>
        </div>
      </div>
    </footer>
  );
}

function FooterLink({ href, icon: Icon, label }: any) {
  return (
    <li>
      <Link 
        href={href} 
        className="text-white/90 hover:text-white font-bold text-md flex items-center gap-3 transition-colors group"
      >
        <Icon size={18} className="text-white/70 group-hover:text-white transition-colors" />
        {label}
      </Link>
    </li>
  );
}
