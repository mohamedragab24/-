"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useUser, useFirestore, useCollection, useMemoFirebase } from "@/firebase";
import { collection, query, where } from "firebase/firestore";
import { Button } from "@/components/ui/button";
import { Layout, Plus } from "lucide-react";

const STATUS_LABEL: Record<string, string> = {
  approved: "منشور",
  pending_approval: "قيد المراجعة",
  rejected: "مرفوض",
};

export default function ManagePortfolioPage() {
  const router = useRouter();
  const { user, isUserLoading } = useUser();
  const firestore = useFirestore();

  const itemsQuery = useMemoFirebase(() => {
    if (!firestore || !user?.uid) return null;
    return query(collection(firestore, "portfolio"), where("mufhemId", "==", user.uid));
  }, [firestore, user?.uid]);
  const { data: items, isLoading } = useCollection(itemsQuery);

  if (!isUserLoading && !user) {
    return (
      <div className="p-20 text-center space-y-4" dir="rtl">
        <p className="font-black text-xl text-zinc-700">سجّل الدخول لعرض معرض أعمالك.</p>
        <Button onClick={() => router.push("/login")} className="rounded-xl font-black">تسجيل الدخول</Button>
      </div>
    );
  }

  const sorted = [...(items || [])].sort((a: any, b: any) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));

  return (
    <div className="bg-[#F8FAFC] min-h-screen pb-24 p-6 md:p-12 text-right" dir="rtl">
      <div className="max-w-5xl mx-auto space-y-8">
        <div className="flex items-center justify-between gap-4">
          <h1 className="text-3xl font-black text-zinc-800">معرض أعمالي</h1>
          <Button asChild className="rounded-xl font-black gap-2">
            <Link href="/portfolio/add"><Plus size={18} /> إضافة عمل</Link>
          </Button>
        </div>

        {isLoading || isUserLoading ? (
          <div className="py-20 text-center animate-pulse font-black text-xl opacity-30">جاري تحميل أعمالك...</div>
        ) : sorted.length === 0 ? (
          <div className="py-24 text-center bg-white rounded-[3rem] border-4 border-dashed border-zinc-100">
            <Layout size={56} className="mx-auto text-zinc-200 mb-4" />
            <p className="text-xl font-black text-zinc-500">لا توجد أعمال في معرضك بعد.</p>
            <p className="text-sm font-bold text-zinc-400 mt-2">أضف أول عمل لك وسيظهر هنا بعد مراجعته.</p>
            <Button asChild className="mt-6 rounded-xl font-black">
              <Link href="/portfolio/add">إضافة أول عمل</Link>
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {sorted.map((item: any) => (
              <Link key={item.id} href={`/portfolio/${item.id}`} className="group block space-y-3">
                <div className="aspect-[4/3] rounded-[1.5rem] overflow-hidden bg-zinc-200 shadow-md">
                  {item.mediaType === "video" ? (
                    <video src={item.mediaUrl} className="w-full h-full object-cover" muted playsInline />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={item.mediaUrl} alt={item.title} className="w-full h-full object-cover" />
                  )}
                </div>
                <div className="px-2">
                  <h3 className="font-black text-lg text-zinc-800 line-clamp-2">{item.title}</h3>
                  <p className="text-xs font-bold text-zinc-400 mt-1">{STATUS_LABEL[item.status] || item.status || ""}</p>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
