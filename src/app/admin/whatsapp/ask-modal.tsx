"use client";

import { useRef, useState, type ReactNode } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AlertTriangle, CheckCircle2, Send, Trash2, HelpCircle } from "lucide-react";

export type AskOptions = {
  title: string;
  tone?: "default" | "success" | "danger";
  confirmText?: string;
  cancelText?: string;
  content?: ReactNode;
  input?: { label: string; placeholder?: string; initial?: string };
};
export type AskResult = { ok: boolean; value?: string };

const TONES = {
  default: { bar: "from-sky-600 to-sky-500", btn: "bg-sky-600 hover:bg-sky-700 text-white", Icon: HelpCircle },
  success: { bar: "from-emerald-600 to-emerald-500", btn: "bg-emerald-600 hover:bg-emerald-700 text-white", Icon: Send },
  danger: { bar: "from-red-600 to-red-500", btn: "bg-red-600 hover:bg-red-700 text-white", Icon: Trash2 },
} as const;

/** مودال تأكيد بهوية المنصة (RTL) بديل confirm/prompt: const { ask, node } = useAsk(); const r = await ask({...}); */
export function useAsk() {
  const [opts, setOpts] = useState<AskOptions | null>(null);
  const [val, setVal] = useState("");
  const resolver = useRef<((r: AskResult) => void) | null>(null);
  const valRef = useRef("");

  const ask = (o: AskOptions) =>
    new Promise<AskResult>((resolve) => {
      resolver.current = resolve;
      valRef.current = o.input?.initial || "";
      setVal(valRef.current);
      setOpts(o);
    });

  const finish = (ok: boolean) => {
    const r = resolver.current;
    resolver.current = null;
    setOpts(null);
    if (r) r({ ok, value: valRef.current });
  };

  const t = TONES[opts?.tone || "default"];
  const node = (
    <Dialog open={!!opts} onOpenChange={(o) => { if (!o) finish(false); }}>
      <DialogContent dir="rtl" className="w-[calc(100%-1.5rem)] max-w-md max-h-[88vh] overflow-y-auto rounded-2xl p-0 gap-0 border-0 text-right">
        {opts && (
          <>
            <div className={`bg-gradient-to-l ${t.bar} text-white pr-12 pl-5 py-4 flex items-center gap-3`}>
              <t.Icon size={22} />
              <DialogTitle className="text-lg font-black text-white text-right">{opts.title}</DialogTitle>
            </div>
            <DialogDescription className="sr-only">{opts.title}</DialogDescription>
            <div className="p-4 space-y-3 text-sm">
              {opts.content}
              {opts.input && (
                <div className="space-y-1">
                  <label className="text-xs font-bold">{opts.input.label}</label>
                  <Input dir="ltr" autoFocus value={val} placeholder={opts.input.placeholder}
                    onChange={(e) => { valRef.current = e.target.value; setVal(e.target.value); }}
                    onKeyDown={(e) => { if (e.key === "Enter") finish(true); }} className="rounded-xl h-11 text-base" />
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2 p-4 pt-0">
              <Button type="button" variant="outline" className="h-12 rounded-xl font-black" onClick={() => finish(false)}>{opts.cancelText || "إلغاء"}</Button>
              <Button type="button" className={`h-12 rounded-xl font-black ${t.btn}`} onClick={() => finish(true)}>{opts.confirmText || "تأكيد"}</Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
  return { ask, node };
}

/** بطاقة رقم صغيرة */
export function Stat({ label, value, tone }: { label: string; value: ReactNode; tone?: "good" | "warn" | "bad" }) {
  const c = tone === "good" ? "bg-emerald-50 text-emerald-800 border-emerald-200" : tone === "warn" ? "bg-amber-50 text-amber-800 border-amber-200" : tone === "bad" ? "bg-red-50 text-red-800 border-red-200" : "bg-muted/50 border-border";
  return (
    <div className={`rounded-xl border p-2 text-center ${c}`}>
      <div className="text-[11px] font-bold opacity-80">{label}</div>
      <div className="text-lg font-black leading-tight">{value}</div>
    </div>
  );
}

export function Notice({ tone, title, children }: { tone: "warn" | "bad" | "good"; title: string; children?: ReactNode }) {
  const c = tone === "bad" ? "bg-red-50 border-red-200 text-red-800" : tone === "good" ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-amber-50 border-amber-200 text-amber-900";
  const I = tone === "good" ? CheckCircle2 : AlertTriangle;
  return (
    <div className={`rounded-xl border p-3 text-xs font-bold leading-6 ${c}`}>
      <div className="flex items-center gap-1 font-black"><I size={14} /> {title}</div>
      {children}
    </div>
  );
}
