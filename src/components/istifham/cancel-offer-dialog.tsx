"use client";

import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Loader2 } from "lucide-react";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { restrictionDaysLeft } from "@/lib/istifham-restriction";

/**
 * ج-٧: حوار إلغاء الاستفهام.
 * قايمة أسباب إجبارية + نص حر لما تختار «سبب آخر».
 * نفس الأكواد لازم تتكتب في التطبيقين (ج-٨ وج-٩): schedule_conflict، student_no_show،
 * out_of_scope، emergency، other.
 */
export const CANCEL_REASON_CODES = [
  { code: "schedule_conflict", label: "تعارض في المواعيد" },
  { code: "student_no_show", label: "المستفهم ما حضرش" },
  { code: "out_of_scope", label: "خارج نطاق تخصصي" },
  { code: "emergency", label: "ظرف طارئ" },
  { code: "other", label: "سبب آخر" },
] as const;

export type CancelReasonCode = (typeof CANCEL_REASON_CODES)[number]["code"];

export function CancelOfferDialog({
  open,
  onOpenChange,
  requestId,
  onCancelled,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  requestId: string;
  onCancelled?: () => void;
}) {
  const { toast } = useToast();
  const [reasonCode, setReasonCode] = useState<CancelReasonCode>("schedule_conflict");
  const [reasonNote, setReasonNote] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) { setReasonCode("schedule_conflict"); setReasonNote(""); setBusy(false); }
  }, [open]);

  const submit = async () => {
    if (!requestId) return;
    const note = reasonNote.trim();
    if (reasonCode === "other" && note.length < 10) {
      toast({ variant: "destructive", title: "اكتب السبب", description: "لما تختار «سبب آخر» اكتب ١٠ حروف على الأقل." });
      return;
    }
    setBusy(true);
    try {
      const r: any = await httpsCallable(getFunctions(), "cancelIstifham")({
        requestId,
        reasonCode,
        reasonNote: note,
      });
      // الرد بيرجّع { ok, restriction } — لو التقييد اتفعّل في نفس اللحظة بنعرضه فورًا
      const restriction = r?.data?.restriction;
      if (restriction) {
        const days = restrictionDaysLeft(Number(restriction.untilMs || 0));
        toast({
          variant: "destructive",
          title: "تقديم العروض مقفول مؤقتًا",
          description: `باقي ${days} يوم، بسبب تكرار الإلغاء.`,
        });
      } else {
        toast({ title: "اتلغى الاستفهام", description: "العرض بقى «ملغي بواسطتك» والمستفهم هيتشعر بالإلغاء." });
      }
      onOpenChange(false);
      onCancelled?.();
    } catch (e: any) {
      toast({ variant: "destructive", title: "تعذّر الإلغاء", description: e?.message || "جرّب تاني بعد شوية." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!busy) onOpenChange(v); }}>
      <DialogContent dir="rtl" className="rounded-3xl max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-2xl font-black text-right">إلغاء الاستفهام</DialogTitle>
          <DialogDescription className="text-right font-bold text-zinc-600">
            الإلغاء بيتحسب في سجل الإلغاءات. ٥ إلغاءات في ٣٠ يوم بتوقف تقديم العروض ١٤ يوم.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 text-right">
          <div className="space-y-2">
            <Label className="font-black">السبب</Label>
            <div className="grid gap-2">
              {CANCEL_REASON_CODES.map((r) => (
                <button
                  key={r.code}
                  type="button"
                  onClick={() => setReasonCode(r.code)}
                  disabled={busy}
                  className={cn(
                    "w-full text-right px-4 py-3 rounded-xl border-2 font-bold transition-all",
                    reasonCode === r.code ? "border-primary bg-primary/5 text-primary" : "border-zinc-100 bg-white text-zinc-600 hover:border-primary/20"
                  )}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <Label className="font-black">{reasonCode === "other" ? "اكتب السبب" : "تفاصيل (اختياري)"}</Label>
            <Textarea
              value={reasonNote}
              onChange={(e) => setReasonNote(e.target.value)}
              maxLength={500}
              disabled={busy}
              placeholder={reasonCode === "other" ? "اكتب سبب الإلغاء" : "أي تفاصيل تحب تضيفها"}
              className="min-h-[90px] rounded-xl"
            />
          </div>

          <div className="flex flex-col gap-2 pt-2">
            <Button onClick={submit} disabled={busy} className="h-12 rounded-xl font-black">
              {busy ? <Loader2 className="animate-spin" /> : "تأكيد الإلغاء"}
            </Button>
            <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy} className="h-11 rounded-xl font-bold text-zinc-500">
              رجوع
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
