"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { getApp } from "firebase/app";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { MailCheck, KeyRound, ShieldCheck } from "lucide-react";

/**
 * WEB-16 — إعدادات البريد.
 *
 * المفتاح بيتحفظ مشفّر على السيرفر في settings/email (نفس تشفير settings/payments:
 * AES-256-GCM بمفتاح مشتق من FIREBASE_SERVICE_ACCOUNT_JSON)، ومش بيرجع للواجهة أبدًا.
 * الاختبار اليومي بيقرا من هنا.
 */

type Status = {
  configured: boolean;
  source: "settings" | "env" | "none";
  from: string;
  updatedAt: string;
  encryptionAvailable: boolean;
  hasStoredKey: boolean;
};

export default function EmailSettingsPage() {
  const [st, setSt] = useState<Status | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [from, setFrom] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    try {
      const fn = httpsCallable(getFunctions(getApp(), "us-central1"), "getEmailSettingsStatus");
      const r: any = await fn({});
      setSt(r?.data || null);
      if (r?.data?.from) setFrom(String(r.data.from));
    } catch (e: any) { setErr(String(e?.message || "تعذر تحميل الإعدادات")); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    setErr(""); setMsg(""); setBusy(true);
    try {
      const fn = httpsCallable(getFunctions(getApp(), "us-central1"), "saveEmailSettings");
      await fn({ apiKey: apiKey.trim() || undefined, from: from.trim() || undefined });
      setApiKey("");
      setMsg("تم الحفظ. المفتاح متخزن مشفّر ومش هيتعرض تاني.");
      await load();
    } catch (e: any) {
      setErr(String(e?.message || "تعذر الحفظ"));
    } finally { setBusy(false); }
  };

  return (
    <div className="p-4 md:p-8 max-w-3xl mx-auto space-y-6" dir="rtl">
      <div className="flex items-center gap-3">
        <MailCheck className="text-primary" size={28} />
        <h1 className="text-2xl md:text-3xl font-black">إعدادات البريد</h1>
      </div>

      <Card className="rounded-2xl">
        <CardHeader><CardTitle className="text-base font-black">الحالة</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {!st && <p className="text-sm font-bold text-muted-foreground">جارٍ التحميل…</p>}
          {st && (
            <>
              <p className="flex items-center gap-2 font-black">
                <Badge variant={st.configured ? "default" : "destructive"}>{st.configured ? "مضبوط" : "مش مضبوط"}</Badge>
                <span className="text-sm font-bold text-muted-foreground">
                  المصدر: {st.source === "settings" ? "إعدادات السيرفر" : st.source === "env" ? "متغيرات البيئة" : "لا شيء"}
                </span>
              </p>
              <p className="text-sm font-bold">المرسل: <span dir="ltr">{st.from}</span></p>
              <p className="text-sm font-bold text-muted-foreground">بريد الدعم المستلم: <span dir="ltr">{SUPPORT_EMAIL}</span></p>
              {st.updatedAt && <p className="text-xs font-bold text-muted-foreground">آخر تحديث: {st.updatedAt.slice(0, 16).replace("T", " ")}</p>}
              {!st.encryptionAvailable && (
                <p className="text-sm font-black text-red-600">التشفير غير متاح على السيرفر (مفيش FIREBASE_SERVICE_ACCOUNT_JSON) — الحفظ هيفشل.</p>
              )}
            </>
          )}
        </CardContent>
      </Card>

      <Card className="rounded-2xl">
        <CardHeader><CardTitle className="text-base font-black flex items-center gap-2"><KeyRound size={18} /> حفظ مفتاح Resend</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1">
            <Label className="text-xs font-black">API Key (يبدأ بـ re_)</Label>
            <Input value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="re_…" dir="ltr" type="password" />
            <p className="text-[11px] font-bold text-muted-foreground">
              بيتخزن مشفّر في settings/email ومش بيظهر تاني في أي شاشة.
            </p>
          </div>
          <div className="space-y-1">
            <Label className="text-xs font-black">عنوان المرسل (اختياري)</Label>
            <Input value={from} onChange={(e) => setFrom(e.target.value)} placeholder="Fahemt <no-reply@fahemt.online>" dir="ltr" />
          </div>
          {msg && <p className="text-sm font-black text-emerald-700">{msg}</p>}
          {err && <p className="text-sm font-black text-red-600">{err}</p>}
          <Button onClick={() => void save()} disabled={busy || (!apiKey.trim() && !from.trim())} className="font-black">
            {busy ? "جارٍ الحفظ…" : "حفظ"}
          </Button>
        </CardContent>
      </Card>

      <p className="text-xs font-bold text-muted-foreground flex items-start gap-2">
        <ShieldCheck size={16} className="shrink-0 mt-0.5" />
        الاختبار اليومي بيشتغل جوه كرون tick6 الساعة 3 UTC وبيسجل النتيجة في systemChecks/supportEmail، وتشوفها في /admin/system-check.
      </p>
    </div>
  );
}
