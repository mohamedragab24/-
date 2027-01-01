"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { getApp } from "firebase/app";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { ShieldCheck, MonitorSmartphone, Info } from "lucide-react";

/**
 * WEB-07 — صفحة «أمان الحساب والأجهزة» وقسم «جهازي».
 *
 * - بيعرض الجهاز المربوط (النوع، الاسم، تاريخ الربط) لو موجود.
 * - زرار «طلب تغيير الجهاز» بيفتح فورم: الجهاز الحالي (مقروء) + الجهاز الجديد (مقروء من البصمة) + السبب.
 * - حالات الطلب: قيد المراجعة / مقبول / مرفوض بنصوصها.
 * - المتصفح مستثنى من ربط الجهاز، والصفحة بتقول ده صريح.
 */

type DeviceInfo = {
  linked: boolean;
  deviceName?: string;
  deviceId?: string;
  lockedAtMs?: number;
  lastSeenAtMs?: number;
  lastIp?: string;
};

const fmt = (ms?: number) => (ms ? new Date(ms).toLocaleDateString("ar-EG", { year: "numeric", month: "long", day: "numeric" }) : "—");

/** آخر شبكة: بنعرض أول جزئين بس من عنوان IP — مش العنوان الكامل. */
const maskIp = (ip?: string) => {
  const s = String(ip || "").trim();
  if (!s) return "";
  const parts = s.split(".");
  return parts.length === 4 ? `${parts[0]}.${parts[1]}.•.•` : s.slice(0, 6) + "…";
};

/** بصمة مبسّطة للمتصفح الحالي (مش معرّف تتبّع — بتتحسب محليًا ومش بتتخزن غير لو المستخدم طلب تغيير الجهاز) */
function browserFingerprint() {
  const parts = [
    navigator.userAgent,
    String(screen.width) + "x" + String(screen.height),
    String(new Date().getTimezoneOffset()),
    navigator.language,
  ];
  let h = 0;
  const s = parts.join("|");
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return "web-" + h.toString(16);
}

function deviceTypeLabel(name?: string) {
  const n = String(name || "").toLowerCase();
  if (/android|هاتف|جوال/.test(n)) return "هاتف أندرويد";
  if (/windows|pc|لابتوب|كمبيوتر/.test(n)) return "كمبيوتر ويندوز";
  if (/ipad|تابلت|tablet/.test(n)) return "تابلت";
  return n ? "جهاز مربوط" : "—";
}

const STATUS_TEXT: Record<string, string> = {
  none: "مفيش طلب تغيير جهاز.",
  pending: "طلبك قيد المراجعة عند الإدارة. هيتفعّل الجهاز الجديد بعد الموافقة.",
  approved: "تمت الموافقة على طلب تغيير الجهاز.",
  rejected: "تم رفض طلب تغيير الجهاز.",
};

export default function SecurityPage() {
  const fns = () => getFunctions(getApp(), "us-central1");
  const [info, setInfo] = useState<DeviceInfo | null>(null);
  const [status, setStatus] = useState<{ status: string; note?: string }>({ status: "none" });
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState("");
  const [browserLabel, setBrowserLabel] = useState("");
  const [fp, setFp] = useState("");

  const load = useCallback(async () => {
    try {
      const a: any = await httpsCallable(fns(), "getMyDeviceInfo")({});
      setInfo(a?.data || { linked: false });
      const b: any = await httpsCallable(fns(), "getDeviceRequestStatus")({});
      setStatus(b?.data || { status: "none" });
    } catch (_) {
      setInfo({ linked: false });
    }
  }, []);

  useEffect(() => {
    // القيم دي بتتحسب في المتصفح بس (الصفحة بتتبني على السيرفر كمان)
    setFp(browserFingerprint());
    setBrowserLabel(`متصفح — ${navigator.userAgent.includes("Mobile") ? "موبايل" : "كمبيوتر"}`);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const submit = async () => {
    setErr("");
    setSending(true);
    try {
      await httpsCallable(fns(), "requestDeviceChange")({
        deviceId: fp || browserFingerprint(),
        fingerprint: fp || browserFingerprint(),
        deviceName: browserLabel || "متصفح",
        reason: reason.trim(),
      });
      setOpen(false);
      setReason("");
      await load();
    } catch (e: any) {
      setErr(String(e?.message || "تعذر إرسال الطلب"));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="p-6 md:p-10 max-w-3xl mx-auto space-y-6" dir="rtl">
      <div className="flex items-center gap-3">
        <ShieldCheck className="text-primary" size={28} />
        <h1 className="text-2xl md:text-3xl font-black">أمان الحساب والأجهزة</h1>
      </div>

      <Card className="rounded-3xl border-2">
        <CardHeader>
          <CardTitle className="text-lg font-black flex items-center gap-2"><MonitorSmartphone size={20} /> جهازي</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {!info && <p className="text-sm font-bold text-muted-foreground">جارٍ التحميل…</p>}

          {info && (
            <>
              {info.linked ? (
                <div className="grid gap-3 md:grid-cols-3">
                  <div className="rounded-2xl border p-4">
                    <p className="text-xs font-black text-muted-foreground">النوع</p>
                    <p className="font-black">{deviceTypeLabel(info.deviceName)}</p>
                  </div>
                  <div className="rounded-2xl border p-4">
                    <p className="text-xs font-black text-muted-foreground">الاسم</p>
                    <p className="font-black">{info.deviceName || "—"}</p>
                  </div>
                  <div className="rounded-2xl border p-4">
                    <p className="text-xs font-black text-muted-foreground">تاريخ الربط</p>
                    <p className="font-black">{fmt(info.lockedAtMs)}</p>
                  </div>
                </div>
              ) : (
                <p className="text-sm font-black text-emerald-700 bg-emerald-50 rounded-xl p-3">
                  مفيش جهاز مربوط بحسابك. المتصفح مش محتاج ربط.
                </p>
              )}

              <p className="text-xs font-bold text-muted-foreground flex items-start gap-2">
                <Info size={16} className="shrink-0 mt-0.5" />
                المتصفح مستثنى من ربط الجهاز: تقدر تفتح حسابك من أي متصفح وعلى أي عدد من الأجهزة. ربط الجهاز الواحد بيخص تطبيقَي أندرويد وويندوز بس.
              </p>

              <div className="flex flex-wrap items-center gap-3">
                <Button onClick={() => setOpen(true)} className="font-black rounded-xl">طلب تغيير الجهاز</Button>
                <Badge variant={status.status === "pending" ? "secondary" : status.status === "rejected" ? "destructive" : "outline"} className="font-black">
                  {status.status === "pending" ? "قيد المراجعة" : status.status === "approved" ? "مقبول" : status.status === "rejected" ? "مرفوض" : "لا يوجد طلب"}
                </Badge>
              </div>
              <p className="text-sm font-bold text-muted-foreground">
                {STATUS_TEXT[status.status] || STATUS_TEXT.none}
                {status.note ? ` — ملاحظة الإدارة: ${status.note}` : ""}
              </p>
            </>
          )}
        </CardContent>
      </Card>

      <Card className="rounded-3xl border-2">
        <CardHeader>
          <CardTitle className="text-lg font-black flex items-center gap-2"><MonitorSmartphone size={20} /> أجهزتي</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {/* WEB-11: قايمة الأجهزة — الجهاز الحالي (المتصفح) + الجهاز المربوط بالتطبيقات */}
          <div className="rounded-2xl border p-4 space-y-1">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <Badge variant="secondary" className="font-black">الجهاز الحالي</Badge>
              <p className="font-black">{browserLabel || "متصفح"}</p>
            </div>
            <p className="text-xs font-bold text-muted-foreground">جلسة متصفح — مفيش ربط مطلوب، وتقدر تفتح حسابك من أي متصفح.</p>
          </div>

          {info?.linked ? (
            <div className="rounded-2xl border p-4 space-y-1">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <Badge className="font-black">مربوط</Badge>
                <p className="font-black">{info.deviceName || "جهاز مربوط"}</p>
              </div>
              <p className="text-xs font-bold text-muted-foreground">
                {deviceTypeLabel(info.deviceName)} · تاريخ الربط: {fmt(info.lockedAtMs)}
                {info.lastSeenAtMs ? ` · آخر ظهور: ${fmt(info.lastSeenAtMs)}` : ""}
                {info.lastIp ? ` · آخر شبكة: ${maskIp(info.lastIp)}` : ""}
              </p>
            </div>
          ) : (
            <p className="text-sm font-black text-emerald-700 bg-emerald-50 rounded-xl p-3">
              مفيش أجهزة مربوطة بحسابك دلوقتي.
            </p>
          )}

          <p className="text-xs font-bold text-muted-foreground">
            الأجهزة دي بس اللي بتفتح تطبيقي أندرويد وويندوز. أي جهاز تاني هيقدر يدخل بعد موافقة الإدارة على طلب تغيير الجهاز من كارت «جهازي» فوق.
          </p>
        </CardContent>
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent dir="rtl" className="rounded-3xl">
          <DialogHeader><DialogTitle className="text-xl font-black">طلب تغيير الجهاز</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1">
              <Label className="font-black">الجهاز الحالي</Label>
              <Input readOnly value={info?.deviceName || "مفيش جهاز مربوط"} className="bg-muted font-bold" />
            </div>
            <div className="space-y-1">
              <Label className="font-black">الجهاز الجديد</Label>
              <Input readOnly value={browserLabel || "متصفح"} className="bg-muted font-bold" />
            </div>
            <div className="space-y-1">
              <Label className="font-black">سبب التغيير (اختياري)</Label>
              <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="مثال: غيّرت الهاتف" className="font-bold" />
            </div>
            {err && <p className="text-sm font-black text-red-600">{err}</p>}
          </div>
          <DialogFooter>
            <Button onClick={() => void submit()} disabled={sending} className="font-black rounded-xl">
              {sending ? "جارٍ الإرسال…" : "أرسل الطلب"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
