"use client";

import { useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { initializeFirebase } from "@/firebase";
import { Users } from "lucide-react";

type Row = { uid: string; name: string; courseId: string; percent: number; completedLessons: number; totalLessons: number; lastActivityMs: number | null; completedAtMs: number | null };

const fmt = (ms: number | null) => (ms ? new Date(ms).toLocaleDateString("ar-EG", { year: "numeric", month: "short", day: "numeric" }) : "-");

/** تقدم الطلاب: لمفهم الكورس (courseId) أو للأدمن (بدون courseId = آخر نشاط على كل الكورسات). */
export function CourseProgressPanel({ courseId, title }: { courseId?: string; title?: string }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const { firebaseApp } = initializeFirebase();
        const r: any = await httpsCallable(getFunctions(firebaseApp, "us-central1"), "listCourseProgress")(courseId ? { courseId } : {});
        if (alive) setRows(r?.data?.items || []);
      } catch (e: any) { if (alive) setErr(e?.message || "تعذر تحميل التقدم"); }
    })();
    return () => { alive = false; };
  }, [courseId]);

  return (
    <Card className="rounded-3xl border-2 bg-white shadow-sm" dir="rtl">
      <CardContent className="p-6 space-y-4">
        <h3 className="font-black text-lg flex items-center gap-2"><Users className="text-primary" /> {title || "تقدم الطلاب"}</h3>
        {err && <p className="text-sm font-bold text-red-600">{err}</p>}
        {!err && rows === null && <p className="text-sm font-bold text-muted-foreground">جاري التحميل...</p>}
        {rows && rows.length === 0 && <p className="text-sm font-bold text-muted-foreground">لا يوجد تقدم مسجل بعد.</p>}
        {rows && rows.length > 0 && (
          <div className="space-y-3">
            {rows.map((r) => (
              <div key={`${r.uid}_${r.courseId}`} className="rounded-2xl border p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-black text-sm">{r.name || r.uid}</span>
                  <span className="font-mono font-black text-primary">{r.percent}%</span>
                </div>
                <Progress value={r.percent} className="h-2" />
                <div className="flex flex-wrap gap-x-4 text-[11px] font-bold text-muted-foreground">
                  <span>{r.completedLessons} من {r.totalLessons} دروس</span>
                  <span>آخر نشاط: {fmt(r.lastActivityMs)}</span>
                  {r.completedAtMs ? <span className="text-emerald-600">أتم الكورس: {fmt(r.completedAtMs)}</span> : null}
                  {!courseId && <span dir="ltr">{r.courseId}</span>}
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
