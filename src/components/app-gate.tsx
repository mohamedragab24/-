"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Smartphone } from "lucide-react";

/**
 * وضع التذكير: "reminder" = «ليس الآن» يقفل النافذة ويكمّل العملية.
 * لو القرار بقى حظر كامل غيّر القيمة لـ "block" (سطر واحد) فتفضل النافذة بدون تكملة.
 */
export const APP_GATE_MODE: "reminder" | "block" = "reminder";

export type AppGateKind = "course" | "group" | "istifham";

const TEXTS: Record<AppGateKind, string> = {
  course: "عشان تشتري الكورس وتتابع دروسه بأمان، لازم تحمّل تطبيق فهمت. مشاهدة الكورس بتتم داخل التطبيق فقط.",
  group: "عشان تنشئ مجموعتك وتتابع طلابك وحصصك بسهولة، لازم تحمّل تطبيق فهمت. إدارة المجموعة بتتم من التطبيق.",
  istifham: "عشان تطلب استفهام وتدخل جلسة التفهيم مع المفهّم، لازم تحمّل تطبيق فهمت. جلسات الاستفهام بتتم داخل التطبيق.",
};

/**
 * الويب ما يقدرش يعرف إن التطبيق متثبت على الجهاز فعلاً. بنعتبر "داخل التطبيق" لو:
 * الصفحة مفتوحة جوه WebView التطبيق (UA فيه wv أو FahemtApp)، أو PWA مثبتة (standalone)،
 * أو في علامة fahemt_app=1 اتحطت من التطبيق (?app=1). غير كده بنذكّر المستخدم.
 */
function looksLikeApp(): boolean {
  try {
    const ua = navigator.userAgent || "";
    if (/FahemtApp|; wv\)|Fahemt\//i.test(ua)) return true;
    if (window.matchMedia?.("(display-mode: standalone)").matches) return true;
    const p = new URLSearchParams(window.location.search);
    if (p.get("app") === "1") localStorage.setItem("fahemt_app", "1");
    if (localStorage.getItem("fahemt_app") === "1") return true;
  } catch (_) {}
  return false;
}

export function useAppGate() {
  const router = useRouter();
  const [kind, setKind] = useState<AppGateKind | null>(null);
  const pending = useRef<null | (() => void)>(null);

  /** true = كمّل فورًا. false = ظهرت النافذة (ولو الوضع reminder هتكمّل بعد «ليس الآن»). */
  const guard = useCallback((k: AppGateKind, proceed: () => void): boolean => {
    if (looksLikeApp()) return true;
    pending.current = proceed;
    setKind(k);
    return false;
  }, []);

  const close = () => {
    const run = pending.current;
    pending.current = null;
    setKind(null);
    if (APP_GATE_MODE === "reminder" && run) setTimeout(run, 0);
  };

  const install = () => {
    pending.current = null;
    setKind(null);
    router.push("/app");
  };

  const modal = (
    <Dialog open={kind !== null} onOpenChange={(o) => { if (!o) close(); }}>
      <DialogContent className="rounded-3xl max-w-md text-center" dir="rtl">
        <DialogHeader className="items-center space-y-3">
          <div className="bg-primary w-16 h-16 rounded-2xl flex items-center justify-center text-white mx-auto">
            <Smartphone size={32} />
          </div>
          <DialogTitle className="text-2xl font-black text-center">حمّل تطبيق فهمت أولًا</DialogTitle>
          <DialogDescription className="text-base font-bold leading-relaxed text-center">{kind ? TEXTS[kind] : ""}</DialogDescription>
        </DialogHeader>
        <DialogFooter className="flex-col gap-2 sm:flex-col sm:space-x-0">
          <Button onClick={install} className="w-full h-12 rounded-xl font-black text-lg">تثبيت التطبيق</Button>
          <Button variant="outline" onClick={close} className="w-full h-12 rounded-xl font-black">ليس الآن</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  return { guard, modal };
}
