"use client";

import { useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { callGroupFn, fnErrorMessage, formatBytes } from "@/lib/groups";
import { HardDrive, Trash2, AlertTriangle } from "lucide-react";

/**
 * WEB-13 — لوحة «تفريغ مساحة» في صفحة المجموعة.
 *
 * - بتعرض كل محتوى المجموعة (فيديوهات، ملفات PDF، تسجيلات جلسات، اختبارات) بالعنوان والنوع
 *   والحجم والتاريخ، مع تحديد متعدد وإجمالي «المساحة التي سيتم تحريرها».
 * - الحذف بيتنفذ بـ deleteGroupContent عنصر عنصر (نفس الدالة الموجودة، مفيش مسار حذف جديد)،
 *   وبعد كل حذف الأرقام بتتحسب من getGroupUsage على السيرفر مش من g.storageBytes.
 * - اللوحة بتظهر جنب خيارَي الترقية والإضافة، مش بدلهم.
 */

export type FreeSpaceItem = {
  kind: "videos" | "files" | "quizzes" | "recordings";
  id: string;
  title?: string;
  size?: number;
  at?: string;
};

const KIND_LABEL: Record<string, string> = {
  videos: "فيديو درس",
  files: "ملف PDF",
  quizzes: "اختبار",
  recordings: "تسجيل جلسة",
};

export function FreeSpacePanel({
  groupId,
  items,
  onChanged,
}: {
  groupId: string;
  items: FreeSpaceItem[];
  onChanged?: () => void;
}) {
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [usage, setUsage] = useState<any>(null);

  const keyOf = (it: FreeSpaceItem) => `${it.kind}:${it.id}`;
  const chosen = useMemo(() => items.filter((it) => picked[keyOf(it)]), [items, picked]);
  const chosenBytes = useMemo(() => chosen.reduce((s, it) => s + Math.max(0, Number(it.size || 0)), 0), [chosen]);

  const toggle = (it: FreeSpaceItem) => setPicked((p) => ({ ...p, [keyOf(it)]: !p[keyOf(it)] }));

  const refreshUsage = async () => {
    try {
      const u: any = await callGroupFn("getGroupUsage", { groupId });
      setUsage(u);
    } catch (_) {}
  };

  const remove = async () => {
    if (!chosen.length) return;
    const msg = `سيتم حذف ${chosen.length} عنصر بإجمالي ${formatBytes(chosenBytes)} نهائيًا. هل تريد المتابعة؟`;
    if (!confirm(msg)) return;
    setBusy(true); setErr("");
    try {
      for (const it of chosen) {
        await callGroupFn("deleteGroupContent", { groupId, kind: it.kind, id: it.id });
        setPicked((p) => { const n = { ...p }; delete n[keyOf(it)]; return n; });
        await refreshUsage();
      }
      onChanged?.();
    } catch (e: any) {
      setErr(fnErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="rounded-2xl border-2">
      <CardHeader className="flex-row items-center justify-between gap-3">
        <CardTitle className="text-base font-black flex items-center gap-2">
          <HardDrive size={18} /> تفريغ مساحة
        </CardTitle>
        {usage && (
          <Badge variant="outline" className="font-black">
            {formatBytes(Number(usage.usedBytes || 0))} من {formatBytes(Number(usage.limitBytes || 0))}
          </Badge>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-xs font-bold text-muted-foreground">
          اختار اللي مش محتاجه وامسحه بدل ما ترقّي الشريحة أو تزوّد المساحة.
        </p>

        <div className="max-h-72 overflow-y-auto divide-y rounded-xl border">
          {items.map((it) => {
            const k = keyOf(it);
            return (
              <label key={k} className="flex items-center gap-3 p-2 cursor-pointer hover:bg-muted/40">
                <Checkbox checked={!!picked[k]} onCheckedChange={() => toggle(it)} />
                <span className="flex-1 text-sm font-black truncate">{it.title || it.id}</span>
                <span className="text-[11px] font-bold text-muted-foreground">{KIND_LABEL[it.kind] || it.kind}</span>
                <span className="text-[11px] font-black w-16 text-left">{formatBytes(Number(it.size || 0))}</span>
                <span className="text-[10px] font-bold text-muted-foreground w-24 text-left">{String(it.at || "").slice(0, 10)}</span>
              </label>
            );
          })}
          {!items.length && <p className="p-3 text-sm font-bold text-muted-foreground">مفيش محتوى في المجموعة.</p>}
        </div>

        {err && (
          <p className="flex items-center gap-2 text-xs font-black text-red-600">
            <AlertTriangle size={14} /> {err}
          </p>
        )}

        <Button
          onClick={() => void remove()}
          disabled={busy || !chosen.length}
          className="w-full min-h-[40px] h-auto py-2 font-black whitespace-normal"
        >
          <Trash2 size={16} className="ml-1 shrink-0" />
          <span className="text-center leading-tight">حذف محتوى</span>
        </Button>
        <p style={{ fontSize: 13, lineHeight: "18px", color: "#6B7280" }} className="font-bold text-start">
          سيتم تحرير {formatBytes(chosenBytes)}
        </p>
      </CardContent>
    </Card>
  );
}

export default FreeSpacePanel;
