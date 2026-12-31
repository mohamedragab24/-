"use client";

/**
 * تصنيفات فهمت — المصدر الوحيد: دالة السيرفر getCategories.
 *
 * قواعد إلزامية:
 *  - ممنوع تكرار التصنيفات في أي كومبوننت. أي شاشة بتستخدم useCategories أو CATEGORY_FALLBACK من هنا بس.
 *  - الفلترة بالمعرّفات: categoryGroupId / categoryOptionId — مش بالنص.
 *  - التخزين: categoryGroupId · categoryOptionId · categoryPath · categoryOtherText
 *    مع مزامنة الحقل القديم `category` = categoryPath عشان الشاشات القديمة متتكسرش.
 */
import { useEffect, useState } from "react";
import { getApp } from "firebase/app";
import { getFunctions, httpsCallable } from "@/lib/fn-client";

export type CategoryOption = { id: string; label: string; path: string; freeText?: boolean };
export type CategoryGroup = { id: string; name: string; options: CategoryOption[] };

export type CategoryValue = {
  categoryGroupId: string;
  categoryOptionId: string;
  categoryPath: string;
  categoryOtherText: string;
};

export const EMPTY_CATEGORY: CategoryValue = {
  categoryGroupId: "",
  categoryOptionId: "",
  categoryPath: "",
  categoryOtherText: "",
};

/**
 * نسخة مؤقتة من المواصفة — تُستخدم فقط لو getCategories لسه مش لايف أو فشلت.
 * مكان واحد مركزي: لما الدالة تنزل لايف بنشيلها من هنا وبس.
 */
export const CATEGORY_FALLBACK: CategoryGroup[] = [
  {
    id: "academic",
    name: "التعليم الأكاديمي",
    options: [
      { id: "primary", label: "الابتدائية", path: "التعليم ما قبل الجامعي › الابتدائية" },
      { id: "prep", label: "الإعدادية", path: "التعليم ما قبل الجامعي › الإعدادية" },
      { id: "sec_sci", label: "الثانوية (علمي)", path: "التعليم ما قبل الجامعي › الثانوية (علمي)" },
      { id: "sec_art", label: "الثانوية (أدبي)", path: "التعليم ما قبل الجامعي › الثانوية (أدبي)" },
      { id: "uni_medical", label: "كليات طبية (أكاديمي)", path: "التعليم الجامعي › كليات طبية (أكاديمي)" },
      { id: "uni_eng", label: "كليات هندسية", path: "التعليم الجامعي › كليات هندسية" },
      { id: "uni_theory", label: "كليات نظرية", path: "التعليم الجامعي › كليات نظرية" },
      { id: "lang_ar", label: "لغة عربية", path: "إتقان اللغات › لغة عربية" },
      { id: "lang_en", label: "لغة إنجليزية", path: "إتقان اللغات › لغة إنجليزية" },
      { id: "lang_other", label: "لغات أخرى", path: "إتقان اللغات › لغات أخرى", freeText: true },
    ],
  },
  {
    id: "tech",
    name: "التقنية والبرمجة",
    options: [
      { id: "web_dev", label: "برمجة الويب", path: "البرمجيات › برمجة الويب" },
      { id: "mobile_dev", label: "تطبيقات الجوال", path: "البرمجيات › تطبيقات الجوال" },
      { id: "ai", label: "الذكاء الاصطناعي", path: "الذكاء الاصطناعي" },
      { id: "tech_sol", label: "حلول تقنية", path: "حلول تقنية" },
    ],
  },
  {
    id: "design",
    name: "التصميم والإبداع",
    options: [
      { id: "graphic", label: "الجرافيك", path: "الجرافيك" },
      { id: "montage", label: "المونتاج", path: "المونتاج" },
      { id: "design_other", label: "غير ذلك", path: "غير ذلك", freeText: true },
    ],
  },
  {
    id: "crafts",
    name: "مهارات وحرف",
    options: [
      { id: "maintenance", label: "صيانة", path: "صيانة" },
      { id: "handwork", label: "أعمال يدوية", path: "أعمال يدوية" },
      { id: "cooking", label: "الطبخ", path: "الطبخ" },
      { id: "crafts_other", label: "غير ذلك", path: "غير ذلك", freeText: true },
    ],
  },
  {
    id: "work_self",
    name: "العمل والذات",
    options: [
      { id: "marketing", label: "التسويق", path: "العمل الحر › التسويق" },
      { id: "development", label: "تطوير", path: "العمل الحر › تطوير" },
      { id: "soft_skills", label: "مهارات شخصية", path: "العمل الحر › مهارات شخصية" },
      { id: "freelance_other", label: "غير ذلك", path: "العمل الحر › غير ذلك", freeText: true },
    ],
  },
  {
    id: "other",
    name: "غير ذلك",
    options: [{ id: "other_text", label: "غير ذلك", path: "غير ذلك", freeText: true }],
  },
];

let _cache: { at: number; groups: CategoryGroup[]; version: number } | null = null;
const TTL = 10 * 60 * 1000;

/** ينادي getCategories على السيرفر. أي فشل ⇒ نسخة المواصفة المؤقتة. */
export async function fetchCategories(): Promise<{ groups: CategoryGroup[]; version: number; source: "server" | "fallback" }> {
  if (_cache && Date.now() - _cache.at < TTL) return { groups: _cache.groups, version: _cache.version, source: "server" };
  try {
    const fn = httpsCallable(getFunctions(getApp(), "us-central1"), "getCategories");
    const res: any = await fn({});
    const data = res?.data || {};
    const groups = Array.isArray(data?.groups) ? (data.groups as CategoryGroup[]) : [];
    if (groups.length) {
      const version = Number(data?.version || 1);
      _cache = { at: Date.now(), groups, version };
      return { groups, version, source: "server" };
    }
  } catch (_) {
    /* fall through */
  }
  return { groups: CATEGORY_FALLBACK, version: 0, source: "fallback" };
}

export function useCategories() {
  const [groups, setGroups] = useState<CategoryGroup[]>(CATEGORY_FALLBACK);
  const [version, setVersion] = useState(0);
  const [source, setSource] = useState<"server" | "fallback">("fallback");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let alive = true;
    fetchCategories()
      .then((r) => { if (!alive) return; setGroups(r.groups); setVersion(r.version); setSource(r.source); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);
  return { groups, version, source, loading };
}

/** يلاقي الاختيار ومجموعته بالمعرّف. */
export function findCategory(groups: CategoryGroup[], optionId: string): { group: CategoryGroup; option: CategoryOption } | null {
  if (!optionId) return null;
  for (const g of groups) {
    const o = g.options.find((x) => x.id === optionId);
    if (o) return { group: g, option: o };
  }
  return null;
}

/** يبني القيمة اللي بتتحفظ على المستند من معرّف الاختيار + النص الحر. */
export function buildCategoryValue(groups: CategoryGroup[], optionId: string, otherText = ""): CategoryValue {
  const hit = findCategory(groups, optionId);
  if (!hit) return EMPTY_CATEGORY;
  return {
    categoryGroupId: hit.group.id,
    categoryOptionId: hit.option.id,
    categoryPath: hit.option.path,
    categoryOtherText: hit.option.freeText ? String(otherText || "").trim() : "",
  };
}

/** هل التصنيف مكتمل؟ (النص الحر لازم يتملى لو الخيار freeText). */
export function categoryIsComplete(groups: CategoryGroup[], value: CategoryValue): boolean {
  if (!value.categoryOptionId) return false;
  const hit = findCategory(groups, value.categoryOptionId);
  if (!hit) return false;
  if (hit.option.freeText && !String(value.categoryOtherText || "").trim()) return false;
  return true;
}

/** الشكل اللي بيتكتب في المستند: المعرّفات + النص + الحقل القديم `category` متزامن. */
export function categoryFields(value: CategoryValue) {
  return {
    categoryGroupId: value.categoryGroupId,
    categoryOptionId: value.categoryOptionId,
    categoryPath: value.categoryPath,
    categoryOtherText: value.categoryOtherText,
    category: value.categoryPath || value.categoryOtherText || "",
  };
}

/** نص العرض لعنصر مخزّن (يفضّل categoryPath ثم النص الحر ثم الحقل القديم). */
export function categoryLabelOf(item: any): string {
  return String(item?.categoryPath || item?.categoryOtherText || item?.category || "").trim();
}
