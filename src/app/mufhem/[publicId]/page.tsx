"use client";

import React, { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { Loader2, Star, Users, PlayCircle, BookOpen, Layout } from "lucide-react";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { VerifiedBadge } from "@/components/verified-badge";
import { R2MediaImage } from "@/components/r2-media-image";
import { useFirestore } from "@/firebase";
import { collection, getDocs, limit, query, where } from "firebase/firestore";

export default function MufhemPublicProfilePage() {
  const params = useParams();
  const firestore = useFirestore();
  const publicId = decodeURIComponent(String((params as any)?.publicId || ""));
  const [data, setData] = useState<any>(null);
  const [state, setState] = useState<"loading" | "ok" | "missing" | "error">("loading");

  useEffect(() => {
    if (!publicId) return;
    let live = true;
    setState("loading");

    // أي قراءة لازم يكون ليها سقف زمني: قبل كده كانت الصفحة تفضل على السبينر للأبد
    // لو قراءة Firestore أو نداء السيرفر ما ردّوش.
    const withTimeout = <T,>(p: Promise<T>, ms: number) =>
      Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);

    // المصدر الأول: دالة السيرفر getPublicProfile (بترجع البروفايل + الأعمال + الكورسات).
    // الدالة عامة: بنناديها من غير توكن على طول (من غير انتظار جلسة Firebase — ده كان بيأخر الصفحة ~١٠ ثواني).
    const fromFunction = async () => {
      try {
        const res = await withTimeout(fetch("/api/fn/getPublicProfile", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ data: { publicId } }),
        }), 6000);
        const json: any = await res.json().catch(() => null);
        if (res.ok && json && !json.error) return json.data || null;
        if (res.status === 404 && String(json?.error?.code || "").includes("not-found")) {
          throw Object.assign(new Error(json?.error?.message || "not found"), { code: "functions/not-found" });
        }
        throw Object.assign(new Error(json?.error?.message || "public call failed"), { code: `functions/${json?.error?.code || "internal"}` });
      } catch (e: any) {
        if (String(e?.code || "").includes("not-found") || /not-found/.test(String(e?.message || ""))) throw e;
        // لو النداء العام فشل لأي سبب، نجرب بالتوكن
        const r: any = await withTimeout(httpsCallable(getFunctions(), "getPublicProfile")({ publicId }), 6000);
        return r?.data || null;
      }
    };

    // مسار احتياطي: قراءة مجموعة `profiles` العامة لو الدالة فشلت لسبب غير «غير موجود».
    const fromProfiles = async () => {
      if (!firestore) return null;
      const snap = await withTimeout(getDocs(query(
        collection(firestore, "profiles"),
        where("publicIdStr", "==", publicId),
        limit(1),
      )), 6000);
      if (snap.empty) return null;
      const docSnap = snap.docs[0];
      const profile: any = { ...docSnap.data(), id: docSnap.id };
      if (profile.accountDeleted === true || profile.status === "deleted") return null;
      const uid = docSnap.id;
      const [worksSnap, coursesSnap] = await Promise.all([
        withTimeout(getDocs(query(collection(firestore, "portfolio"), where("mufhemId", "==", uid), limit(300))), 6000).catch(() => null),
        withTimeout(getDocs(query(collection(firestore, "courses"), where("instructorId", "==", uid), limit(300))), 6000).catch(() => null),
      ]);
      const works = (worksSnap?.docs || [])
        .map((d) => ({ id: d.id, ...(d.data() as any) }))
        .filter((w) => w.status === "approved")
        .slice(0, 60);
      const courses = (coursesSnap?.docs || [])
        .map((d) => ({ id: d.id, ...(d.data() as any) }))
        .filter((c) => c.isPublished === true)
        .slice(0, 60)
        .map((c) => ({
          id: c.id, title: c.title || "", coverUrl: c.coverUrl || "",
          price: Number(c.price || 0),
          promotionalPrice: c.promotionalPrice != null ? Number(c.promotionalPrice) : null,
          studentsCount: Number(c.totalEnrollments || 0),
        }));
      return { profile, works, courses, worksTotal: works.length, coursesTotal: courses.length };
    };

    (async () => {
      let payload: any = null;
      let missing = false;
      try {
        payload = await fromFunction();
      } catch (e: any) {
        missing = String(e?.code || "").includes("not-found");
      }
      if (!payload && !missing) {
        try { payload = await fromProfiles(); } catch (_) { payload = null; }
      }
      if (!live) return;
      if (!payload) { setState(missing ? "missing" : "error"); return; }
      setData(payload);
      setState("ok");
    })();

    return () => { live = false; };
  }, [publicId, firestore]);

  if (state === "loading") return <div className="flex justify-center py-32"><Loader2 className="animate-spin" /></div>;
  if (state !== "ok") {
    return (
      <div className="max-w-xl mx-auto py-24 text-center space-y-4" dir="rtl">
        <p className="text-xl font-black">{state === "missing" ? "الحساب غير موجود" : "تعذر تحميل البروفايل، حاول مرة أخرى."}</p>
        <Link href="/teachers" className="underline font-bold">رجوع لقائمة المفهمين</Link>
      </div>
    );
  }

  const p = data.profile || {};
  const works: any[] = data.works || [];
  const courses: any[] = data.courses || [];

  return (
    <div className="max-w-5xl mx-auto px-4 py-10 space-y-10" dir="rtl">
      <section className="flex flex-col md:flex-row items-center gap-6 bg-white rounded-[2rem] border-2 p-6 md:p-8">
        <div className="h-28 w-28 rounded-full overflow-hidden bg-zinc-100 shrink-0 border-4 border-white shadow">
          {p.profilePictureUrl ? <R2MediaImage src={p.profilePictureUrl} alt={p.fullName || ""} className="w-full h-full object-cover" /> : null}
        </div>
        <div className="flex-1 text-center md:text-right space-y-2">
          <h1 className="text-2xl md:text-3xl font-black flex items-center justify-center md:justify-start gap-2">
            {p.fullName}
            {p.isVerified && <VerifiedBadge className="h-6 w-6 text-blue-500" />}
          </h1>
          {p.specialization ? <p className="font-bold text-primary">{p.specialization}</p> : null}
          {p.bio ? <p className="text-sm text-muted-foreground font-medium leading-relaxed whitespace-pre-line">{p.bio}</p> : null}
          <div className="flex flex-wrap gap-4 justify-center md:justify-start text-sm font-black pt-2">
            {typeof p.rating === "number" && p.rating > 0 ? <span className="flex items-center gap-1"><Star className="h-4 w-4 text-amber-500" /> {Number(p.rating).toFixed(1)}</span> : null}
            {typeof p.followersCount === "number" ? <span className="flex items-center gap-1"><Users className="h-4 w-4" /> {p.followersCount} متابع</span> : null}
            <span className="flex items-center gap-1"><Layout className="h-4 w-4" /> {data.worksTotal || 0} عمل</span>
            <span className="flex items-center gap-1"><BookOpen className="h-4 w-4" /> {data.coursesTotal || 0} كورس</span>
          </div>
        </div>
      </section>

      <section className="space-y-4">
        <h2 className="text-xl font-black">معرض الأعمال</h2>
        {works.length === 0 ? <p className="text-muted-foreground font-bold">لا توجد أعمال معتمدة بعد.</p> : (
          <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
            {works.map((w) => (
              <div key={w.id} className="rounded-2xl border-2 overflow-hidden bg-white">
                <div className="aspect-video bg-zinc-100 relative">
                  {w.mediaType === "video" ? (
                    <>
                      <video src={w.mediaUrl} className="w-full h-full object-cover" controls playsInline preload="metadata" />
                      <PlayCircle className="absolute top-2 left-2 h-5 w-5 text-white drop-shadow pointer-events-none" />
                    </>
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={w.mediaUrl} alt={w.title} className="w-full h-full object-cover" />
                  )}
                </div>
                <p className="p-3 font-black text-sm truncate">{w.title}</p>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-4">
        <h2 className="text-xl font-black">الكورسات</h2>
        {courses.length === 0 ? <p className="text-muted-foreground font-bold">لا توجد كورسات منشورة.</p> : (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
            {courses.map((c) => (
              <Link key={c.id} href={`/courses/${c.id}`} className="rounded-2xl border-2 overflow-hidden bg-white hover:shadow-lg transition-shadow block">
                <div className="aspect-video bg-zinc-100">
                  {c.coverUrl ? <R2MediaImage src={c.coverUrl} alt={c.title} className="w-full h-full object-cover" /> : null}
                </div>
                <div className="p-3 space-y-1">
                  <p className="font-black text-sm truncate">{c.title}</p>
                  <p className="text-xs font-bold text-muted-foreground">
                    {c.price <= 0 ? "مجاني" : `${c.promotionalPrice != null && c.promotionalPrice < c.price ? c.promotionalPrice : c.price} ج.م`}
                    {c.studentsCount ? ` · ${c.studentsCount} طالب` : ""}
                  </p>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
