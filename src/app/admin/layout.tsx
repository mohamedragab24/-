"use client";

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard, FileCheck, Video, ClipboardList, Users, BadgeCent, Palette,
  MessageCircle, Activity, Settings2, ChevronDown, ShieldAlert, Loader2, Menu, X
} from "lucide-react";
import { doc } from "firebase/firestore";
import { cn } from "@/lib/utils";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useUser, useFirestore, useDoc, useMemoFirebase } from "@/firebase";
// كتالوج الأقسام مشترك مع السيرفر (src/server/admin-sections.js)
// eslint-disable-next-line @typescript-eslint/no-var-requires
const catalog = require("@/server/admin-sections.js");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { MASTER_EMAILS } = require("@/server/master-admins.js");

const GROUP_ICONS: Record<string, any> = {
  home: LayoutDashboard, approvals: FileCheck, complaints: Video, orders: ClipboardList,
  users: Users, finance: BadgeCent, content: Palette, support: MessageCircle, system: Activity,
};

/**
 * تخطيط لوحة التحكم: قائمة مجمّعة منطقيًا (قابلة للطي) + فلترة حسب صلاحيات الأدمن المحدود.
 * ملاحظة: الحجب هنا للعرض فقط؛ الحماية الفعلية على السيرفر (api/fn) وقواعد Firestore.
 */
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "/admin";
  const { user, isUserLoading } = useUser();
  const firestore = useFirestore();
  const meRef = useMemoFirebase(() => (firestore && user?.uid) ? doc(firestore, "users", user.uid) : null, [firestore, user?.uid]);
  const { data: me, isLoading: meLoading } = useDoc(meRef) as any;

  // الصفة من توكن الدخول (claim) كمصدر أساسي، فلا يظهر للموظف الواجهة الكاملة حتى لو تأخر مستند الحساب
  const [claimStaff, setClaimStaff] = useState<boolean | null>(null);
  const [claimMaster, setClaimMaster] = useState<boolean | null>(null);
  useEffect(() => {
    if (!user) { setClaimStaff(isUserLoading ? null : false); setClaimMaster(isUserLoading ? null : false); return; }
    let ok = true;
    (user as any).getIdTokenResult()
      .then((r: any) => {
        if (!ok) return;
        setClaimStaff(r?.claims?.staff === true);
        setClaimMaster(r?.claims?.master === true || r?.claims?.admin === true);
      })
      .catch(() => { if (ok) { setClaimStaff(false); setClaimMaster(false); } });
    return () => { ok = false; };
  }, [user, isUserLoading]);

  // WEB-22: الماستر من الـclaim مش من قايمة إيميلات
  const isMaster = claimMaster === true;
  const isStaff = !isMaster && (claimStaff === true || (me as any)?.isStaff === true);
  const sections: string[] = isStaff ? ((me as any)?.staffSections || []) : [];

  const canSee = (section: string) => {
    if (section === "owner") return isMaster;
    if (section === "admin") return !isStaff;
    return !isStaff || sections.includes(section);
  };

  const groups = useMemo(() =>
    (catalog.NAV as any[])
      .map((g) => ({ ...g, items: g.items.filter((it: any) => canSee(it.section)) }))
      .filter((g) => g.items.length > 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isStaff, isMaster, JSON.stringify(sections)]);

  const [open, setOpen] = useState<Record<string, boolean>>({});
  useEffect(() => {
    const g = (catalog.NAV as any[]).find((x) => x.items.some((it: any) => it.href === pathname || (it.href !== "/admin" && pathname.startsWith(it.href + "/"))));
    if (g) setOpen((o) => ({ ...o, [g.id]: true }));
  }, [pathname]);

  // ٢٦ ديسمبر (بند محمد): على الموبايل القايمة الجانبية بتتقفل وبتتفتح بزر،
  // عشان الصفحة تبقى شاشة واحدة. على الديسكتوب زي ما هو.
  const [navOpen, setNavOpen] = useState(false);
  useEffect(() => { setNavOpen(false); }, [pathname]);

  // حارس المسار
  const needed: string | null = catalog.sectionForPath(pathname);
  const loading = isUserLoading || (!!user && (meLoading || claimStaff === null));
  let denied = false;
  if (!loading && isStaff) {
    if (pathname !== "/admin") denied = needed === null ? true : !canSee(needed);
  }
  if (!loading && !isStaff && needed === "owner" && !isMaster) denied = true;

  return (
    <div className="flex h-[calc(100vh-64px)] bg-zinc-50 overflow-hidden" dir="rtl">
      {navOpen && (
        <div
          onClick={() => setNavOpen(false)}
          className="lg:hidden fixed inset-0 bg-black/40 z-40"
          aria-hidden="true"
        />
      )}
      <aside
        className={cn(
          "w-72 bg-white border-l shadow-xl shrink-0 z-50 flex-col",
          navOpen ? "fixed inset-y-0 right-0 flex" : "hidden lg:flex",
        )}
      >
        <div className="p-5 border-b bg-zinc-900 text-white relative">
          <h2 className="text-xl font-black flex items-center gap-2">
            <Settings2 className="text-primary" /> لوحة المسؤول
          </h2>
          <p className="text-[11px] text-zinc-400 font-bold mt-1">
            {isStaff ? `${(me as any)?.jobTitle || "أدمن"} · صلاحيات محدودة` : "صلاحيات كاملة"}
          </p>
          <button
            type="button"
            onClick={() => setNavOpen(false)}
            className="lg:hidden absolute top-3 left-3 h-8 w-8 grid place-items-center rounded-lg bg-white/10 text-white"
            title="قفل القايمة"
          >
            <X size={16} />
          </button>
        </div>
        <ScrollArea className="flex-1">
          <div className="p-3 space-y-1">
            {loading && <div className="p-6 flex justify-center"><Loader2 className="animate-spin text-zinc-400" /></div>}
            {!loading && groups.map((group: any) => {
              const Icon = GROUP_ICONS[group.id] || Settings2;
              const single = group.items.length === 1;
              const isOpen = single || !!open[group.id];
              const activeInGroup = group.items.some((it: any) => it.href === pathname);
              return (
                <div key={group.id}>
                  {!single && (
                    <button
                      type="button"
                      onClick={() => setOpen((o) => ({ ...o, [group.id]: !o[group.id] }))}
                      className={cn("w-full flex items-center gap-3 px-3 py-2.5 rounded-xl font-black text-sm transition-all hover:bg-zinc-100",
                        activeInGroup ? "text-primary" : "text-zinc-800")}
                    >
                      <Icon size={18} className="text-primary" />
                      <span className="flex-1 text-right">{group.title}</span>
                      <span className="text-[10px] text-zinc-400 font-bold">{group.items.length}</span>
                      <ChevronDown size={14} className={cn("transition-transform text-zinc-400", isOpen && "rotate-180")} />
                    </button>
                  )}
                  {isOpen && (
                    <div className={cn("space-y-0.5", !single && "mr-5 pr-3 border-r border-zinc-200 mb-2")}>
                      {group.items.map((item: any) => {
                        const active = pathname === item.href;
                        return (
                          <Link
                            key={item.href}
                            href={item.href}
                            className={cn(
                              "flex items-center gap-2 px-3 py-2 rounded-lg transition-all font-bold text-[13px]",
                              active ? "bg-primary text-white shadow-md" : "text-zinc-600 hover:bg-zinc-100"
                            )}
                          >
                            {single && <Icon size={18} className={active ? "text-white" : "text-primary"} />}
                            <span>{item.label}</span>
                          </Link>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </ScrollArea>
      </aside>

      <main className="flex-1 min-w-0 overflow-y-auto bg-zinc-100/50">
        {/* شريط الموبايل: زر فتح القايمة */}
        <div className="lg:hidden sticky top-0 z-30 h-12 flex items-center gap-2 border-b bg-white px-3">
          <button
            type="button"
            onClick={() => setNavOpen(true)}
            className="h-9 w-9 grid place-items-center rounded-xl border text-zinc-700 hover:bg-zinc-50"
            title="القائمة"
          >
            <Menu size={18} />
          </button>
          <span className="font-black text-sm text-zinc-800">لوحة المسؤول</span>
        </div>
        <div className="max-w-7xl mx-auto pb-24">
          {loading ? (
            <div className="p-20 flex justify-center"><Loader2 className="animate-spin text-zinc-400" /></div>
          ) : denied ? (
            <div className="p-16 text-center space-y-3" dir="rtl">
              <ShieldAlert className="mx-auto text-red-500" size={48} />
              <h1 className="text-2xl font-black">ليس لديك صلاحية لهذه الصفحة</h1>
              <p className="text-zinc-500 font-bold">حسابك يملك أقسامًا محددة فقط. اختر من القائمة، أو اطلب من المالك إضافة هذا القسم.</p>
            </div>
          ) : isStaff && pathname === "/admin" && !sections.includes("overview") ? (
            <div className="p-16 text-center space-y-2" dir="rtl">
              <h1 className="text-2xl font-black">أهلًا {(me as any)?.firstName || ""} 👋</h1>
              <p className="text-zinc-500 font-bold">اختر القسم المسموح لك من القائمة الجانبية.</p>
            </div>
          ) : children}
        </div>
      </main>
    </div>
  );
}
