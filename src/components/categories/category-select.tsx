"use client";

/**
 * اختيار التصنيف — select واحد بـ optgroup لكل group، ونص كل خيار = path.
 * لو الخيار freeText بيظهر مربع كتابة حر جنبه ولازم يتملى.
 * التصنيفات بتيجي من useCategories (getCategories على السيرفر) — مفيش أي قائمة مكتوبة هنا.
 */
import { useMemo } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  CategoryValue,
  buildCategoryValue,
  findCategory,
  useCategories,
  CategoryGroup,
} from "@/lib/categories";

type Props = {
  value: CategoryValue;
  onChange: (v: CategoryValue) => void;
  label?: string;
  required?: boolean;
  className?: string;
  groups?: CategoryGroup[];
  /** نص اختياري أول القائمة (للفلترة) — مثال: «كل التصنيفات» */
  allLabel?: string;
  hint?: string;
};

export function CategorySelect({ value, onChange, label = "التصنيف", required, className, groups: given, allLabel, hint }: Props) {
  const { groups: fetched } = useCategories();
  const groups = given || fetched;

  const hit = useMemo(() => findCategory(groups, value.categoryOptionId), [groups, value.categoryOptionId]);
  const needsText = !!hit?.option.freeText;

  const handleSelect = (optionId: string) => {
    if (!optionId) { onChange(buildCategoryValue(groups, "")); return; }
    const prevText = value.categoryOtherText;
    onChange(buildCategoryValue(groups, optionId, prevText));
  };

  return (
    <div className={`space-y-2 ${className || ""}`}>
      {label ? (
        <Label className="font-black flex items-center gap-1">
          {label} {required ? <span className="text-red-600">*</span> : null}
        </Label>
      ) : null}
      <select
        value={value.categoryOptionId}
        onChange={(e) => handleSelect(e.target.value)}
        className="h-12 w-full rounded-xl border-2 px-3 font-bold bg-white"
        required={required}
      >
        <option value="">{allLabel || "اختر التصنيف"}</option>
        {groups.map((g) => (
          <optgroup key={g.id} label={g.name}>
            {g.options.map((o) => (
              <option key={`${g.id}:${o.id}`} value={o.id}>{o.path}</option>
            ))}
          </optgroup>
        ))}
      </select>

      {needsText && (
        <div className="space-y-1">
          <Input
            value={value.categoryOtherText}
            onChange={(e) => onChange({ ...value, categoryOtherText: e.target.value })}
            placeholder={`اكتب ${hit?.option.label || "التصنيف"} بالتفصيل`}
            className="h-12 rounded-xl font-bold"
            maxLength={120}
            required={required}
          />
          <p className="text-[11px] font-bold text-zinc-500">الخيار ده محتاج كتابة حرة — اكتب التصنيف الدقيق.</p>
        </div>
      )}
      {hint ? <p className="text-[11px] font-bold text-zinc-500">{hint}</p> : null}
    </div>
  );
}

/**
 * فلترة البحث: نفس الـselect بنفس الـoptgroup، وكل group ليها خيار «كل …» لفلترة المجموعة كلها.
 * الفلترة بالمعرّفات: optionId أو groupId — مش بالنص.
 */
export function CategoryFilter({
  groupId,
  optionId,
  onChange,
  label = "التصنيف",
  className,
  groups: given,
}: {
  groupId: string;
  optionId: string;
  onChange: (next: { categoryGroupId: string; categoryOptionId: string }) => void;
  label?: string;
  className?: string;
  groups?: CategoryGroup[];
}) {
  const { groups: fetched } = useCategories();
  const groups = given || fetched;

  const selectValue = optionId ? optionId : groupId ? `group:${groupId}` : "";
  const handle = (v: string) => {
    if (!v) return onChange({ categoryGroupId: "", categoryOptionId: "" });
    if (v.startsWith("group:")) return onChange({ categoryGroupId: v.slice(6), categoryOptionId: "" });
    const found = findCategory(groups, v);
    return onChange({ categoryGroupId: found?.group.id || "", categoryOptionId: v });
  };

  return (
    <div className={`space-y-2 ${className || ""}`}>
      {label ? <Label className="font-black">{label}</Label> : null}
      <select
        value={selectValue}
        onChange={(e) => handle(e.target.value)}
        className="h-12 w-full rounded-xl border-2 px-3 font-bold bg-white"
      >
        <option value="">كل التصنيفات</option>
        {groups.map((g) => (
          <optgroup key={g.id} label={g.name}>
            <option value={`group:${g.id}`}>كل {g.name}</option>
            {g.options.map((o) => (
              <option key={`${g.id}:${o.id}`} value={o.id}>{o.path}</option>
            ))}
          </optgroup>
        ))}
      </select>
    </div>
  );
}

/** هل العنصر المخزّن مطابق للفلتر؟ بالمعرّفات، مع دعم البيانات القديمة بالنص. */
export function matchesCategoryFilter(item: any, groupId: string, optionId: string): boolean {
  if (!groupId && !optionId) return true;
  const ig = String(item?.categoryGroupId || "");
  const io = String(item?.categoryOptionId || "");
  if (optionId) return io === optionId;
  if (groupId) return ig === groupId;
  return true;
}
