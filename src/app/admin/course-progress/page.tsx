"use client";

import { CourseProgressPanel } from "@/components/courses/course-progress-panel";

export default function AdminCourseProgressPage() {
  return (
    <div className="p-6 md:p-10 max-w-4xl mx-auto space-y-6" dir="rtl">
      <h1 className="text-3xl font-black">تقدم الطلاب في الكورسات</h1>
      <p className="text-sm font-bold text-muted-foreground">آخر 200 نشاط تقدم على كل الكورسات (المصدر: الخادم).</p>
      <CourseProgressPanel title="آخر نشاط" />
    </div>
  );
}
