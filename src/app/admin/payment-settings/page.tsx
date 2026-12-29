"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { paymentsAdminGet, paymentsAdminPost } from "@/lib/payments-admin";
import { CreditCard, Loader2, Lock, RefreshCw, Save, ShieldCheck, AlertTriangle } from "lucide-react";

/** أسماء المفاتيح زي ما هي في لوحة Paymob — بتظهر في الشاشة عشان اللي بيظبط يعرف يجيب إيه منين. */
const SECRETS: { key: string; label: string; where: string }[] = [
  { key: "secretKey", label: "Secret Key", where: "Settings ← API Keys ← View beside Secret key (بيختلف بين Test و Live)" },
  { key: "publicKey", label: "Public Key", where: "Settings ← API Keys ← View beside Public key" },
  { key: "apiKey", label: "API Key", where: "Settings ← API Keys ← View beside API key (نفسه في Test و Live)" },
  { key: "hmacSecret", label: "HMAC Secret", where: "Settings ← Account Info ← خانة HMAC (إجباري لتوقيع الـwebhook)" },
];

const METHODS: { key: string; label: string }[] = [
  { key: "card", label: "بطاقة بنكية" },
  { key: "vodafone_cash", label: "فودافون كاش (تحويل يدوي)" },
  { key: "instapay", label: "إنستاباي (تحويل يدوي)" },
  { key: "bank_transfer", label: "تحويل بنكي (تحويل يدوي)" },
];

export default function PaymentSettingsPage() {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [s, setS] = useState<any>(null);
  const [newSecrets, setNewSecrets] = useState<Record<string, string>>({});
  const [ingestNew, setIngestNew] = useState("");
  const [costPct, setCostPct] = useState("0");
  const [costFixed, setCostFixed] = useState("0");
  const [methods, setMethods] = useState<Record<string, boolean>>({});
  const [integrationIds, setIntegrationIds] = useState<Record<string, string>>({});
  const [iframeId, setIframeId] = useState("");
  const [mode, setMode] = useState("test");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await paymentsAdminGet("settings");
      setS(r);
      setMode(r.mode || "test");
      setCostPct(String(r?.providerCost?.pct ?? 0));
      setCostFixed(String(r?.providerCost?.fixed ?? 0));
      setIframeId(r.iframeId || "");
      setIntegrationIds(r.integrationIds || {});
      const m: Record<string, boolean> = {};
      (r.methods || []).forEach((x: any) => { m[x.key] = x.active !== false; });
      setMethods(m);
      setNewSecrets({});
    } catch (e: any) {
      toast({ variant: "destructive", title: "تعذر تحميل إعدادات الدفع", description: e?.message });
    } finally { setLoading(false); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    setBusy("save");
    try {
      const patch: any = {
        enabled: !!s?.enabled,
        mode,
        iframeId,
        integrationIds,
        providerCost: { pct: Number(costPct) || 0, fixed: Number(costFixed) || 0 },
        methods: Object.keys(methods).filter((k) => methods[k]).map((k) => ({
          key: k,
          label: METHODS.find((x) => x.key === k)?.label || k,
          provider: k === "card" ? "paymob" : "manual",
          integrationId: integrationIds[k] || "",
          active: true,
        })),
        ingestEnabled: !!s?.ingest?.enabled,
      };
      const filled = Object.fromEntries(Object.entries(newSecrets).filter(([, v]) => String(v || "").trim()));
      if (Object.keys(filled).length) patch.secrets = filled;
      const r = await paymentsAdminPost({ action: "save-settings", patch });
      toast({ title: "تم الحفظ", description: `الحقول المتغيرة: ${(r.changed || []).join(", ") || "لا شيء"}` });
      setNewSecrets({});
      await load();
    } catch (e: any) {
      toast({ variant: "destructive", title: "تعذر الحفظ", description: e?.message });
    } finally { setBusy(null); }
  };

  const rotate = async () => {
    if (ingestNew.trim().length < 24) { toast({ variant: "destructive", title: "السر الجديد لازم 24 حرفًا على الأقل" }); return; }
    setBusy("rotate");
    try {
      const r = await paymentsAdminPost({ action: "rotate-ingest", newSecret: ingestNew.trim(), keepOld: true });
      toast({ title: "تم تدوير السر", description: `المفعّل: ${r.active} — القديم لسه شغال كـdeprecated (${r.deprecated})` });
      setIngestNew("");
      await load();
    } catch (e: any) {
      toast({ variant: "destructive", title: "تعذر التدوير", description: e?.message });
    } finally { setBusy(null); }
  };

  if (loading) return <div className="flex justify-center p-16"><Loader2 className="animate-spin" /></div>;
  if (!s) return <div className="p-8 text-center font-bold">تعذر تحميل الإعدادات</div>;

  const ready = s.readiness?.ready;

  return (
    <div dir="rtl" className="mx-auto max-w-3xl space-y-6 p-6">
      <div className="flex items-center justify-between">
        <h1 className="flex items-center gap-2 text-3xl font-black"><CreditCard /> إعدادات الدفع</h1>
        <Button variant="outline" onClick={load} className="rounded-xl"><RefreshCw className="ml-1 h-4 w-4" /> تحديث</Button>
      </div>

      <Card className="rounded-3xl border-2">
        <CardContent className="flex flex-wrap items-center gap-3 p-5">
          <Badge className={ready ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}>
            {ready ? "البوابة مكتملة الإعدادات" : "البوابة غير مكتملة"}
          </Badge>
          {!ready && (s.readiness?.missing || []).length ? (
            <span className="text-xs font-bold text-amber-700">ناقص: {(s.readiness.missing || []).join(" / ")}</span>
          ) : null}
          <label className="mr-auto flex items-center gap-2 text-sm font-black">
            <input type="checkbox" checked={!!s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} />
            تفعيل الدفع على المنصة
          </label>
        </CardContent>
      </Card>

      {s.encryption?.decryptFailed && (
        <Card className="rounded-3xl border-2 border-red-300 bg-red-50">
          <CardContent className="flex items-start gap-2 p-4 text-sm font-bold text-red-800">
            <AlertTriangle className="mt-0.5 h-4 w-4" />
            {s.encryption?.note || "فيه مفاتيح متخزّنة مش بتتفك بمفتاح التشفير الحالي — لازم تتكتب تاني من الشاشة."}
          </CardContent>
        </Card>
      )}

      {!s.encryption?.available && (
        <Card className="rounded-3xl border-2 border-red-300 bg-red-50">
          <CardContent className="flex items-start gap-2 p-4 text-sm font-bold text-red-800">
            <AlertTriangle className="mt-0.5 h-4 w-4" />
            تشفير المفاتيح غير متاح حاليًا، فحفظ أي مفتاح هيترفض. المطلوب: ضبط <code>PAYMENTS_SETTINGS_KEY</code> في متغيرات البيئة (32 بايت hex أو base64).
          </CardContent>
        </Card>
      )}

      <Card className="rounded-3xl border-2">
        <CardHeader><CardTitle className="flex items-center gap-2 text-lg"><Lock className="h-4 w-4" /> مفاتيح Paymob</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center gap-2">
            <Label className="font-black">البيئة</Label>
            {["test", "live"].map((m) => (
              <button key={m} type="button" onClick={() => setMode(m)}
                className={`rounded-lg border-2 px-3 py-1 text-sm font-black ${mode === m ? "border-primary bg-primary/10" : "border-zinc-200"}`}>
                {m === "test" ? "اختبار" : "حقيقي"}
              </button>
            ))}
          </div>
          {SECRETS.map((f) => (
            <div key={f.key} className="space-y-1">
              <Label className="font-black text-sm">
                {f.label}
                {s.secrets?.[f.key]?.configured
                  ? <span className="mr-2 text-[11px] font-bold text-emerald-700">مضبوط ({s.secrets[f.key].masked})</span>
                  : <span className="mr-2 text-[11px] font-bold text-red-700">غير مضبوط</span>}
              </Label>
              <Input type="password" autoComplete="new-password" placeholder="الصق القيمة الجديدة (تُخزَّن مشفّرة، ومش هتظهر كاملة بعد الحفظ)"
                value={newSecrets[f.key] || ""} onChange={(e) => setNewSecrets({ ...newSecrets, [f.key]: e.target.value })} className="h-11 rounded-xl border-2" />
              <p className="text-[11px] font-bold text-zinc-500">{f.where}</p>
            </div>
          ))}
          <div className="space-y-1">
            <Label className="font-black text-sm">iframe ID (اختياري)</Label>
            <Input value={iframeId} onChange={(e) => setIframeId(e.target.value)} placeholder="Developers ← iFrames" className="h-11 rounded-xl border-2" />
          </div>
          <div className="space-y-1">
            <Label className="font-black text-sm">Integration ID للبطاقة</Label>
            <Input value={integrationIds.card || ""} onChange={(e) => setIntegrationIds({ ...integrationIds, card: e.target.value })}
              placeholder="Developers ← Payment Integrations" className="h-11 rounded-xl border-2" />
            <p className="text-[11px] font-bold text-zinc-500">
              في نفس صفحة الـIntegration ID يتسجلوا: Webhook URL = <code>/api/payments/paymob/webhook</code> و Redirect URL = <code>/api/payments/paymob/return</code>
            </p>
          </div>
        </CardContent>
      </Card>

      <Card className="rounded-3xl border-2">
        <CardHeader><CardTitle className="text-lg">وسائل الدفع</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {METHODS.map((m) => (
            <label key={m.key} className="flex items-center gap-3 rounded-xl border-2 p-3 text-sm font-black">
              <input type="checkbox" checked={!!methods[m.key]} onChange={(e) => setMethods({ ...methods, [m.key]: e.target.checked })} />
              {m.label}
            </label>
          ))}
          <p className="text-[11px] font-bold text-zinc-500">المحفظة ممنوعة كوسيلة دفع، وأي محاولة لإضافتها بتترفض من السيرفر.</p>
        </CardContent>
      </Card>

      <Card className="rounded-3xl border-2">
        <CardHeader><CardTitle className="text-lg">تكلفة وسيلة الدفع (على المنصة فقط)</CardTitle></CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1"><Label className="font-black text-sm">نسبة %</Label><Input type="number" step="0.01" value={costPct} onChange={(e) => setCostPct(e.target.value)} className="h-11 rounded-xl border-2" /></div>
          <div className="space-y-1"><Label className="font-black text-sm">مبلغ ثابت (ج.م)</Label><Input type="number" step="0.01" value={costFixed} onChange={(e) => setCostFixed(e.target.value)} className="h-11 rounded-xl border-2" /></div>
          <p className="sm:col-span-2 text-[11px] font-bold text-zinc-500">بتتسجل على عملية الدفع في providerCost وتتخصم من صافي المنصة بس — ممنوع تظهر للمستخدم في أي شاشة أو نص أو في الدفتر.</p>
        </CardContent>
      </Card>

      <Button onClick={save} disabled={busy === "save"} className="w-full rounded-xl font-black">
        {busy === "save" ? <Loader2 className="animate-spin" /> : <><Save className="ml-1 h-4 w-4" /> حفظ الإعدادات</>}
      </Button>

      <Card className="rounded-3xl border-2">
        <CardHeader><CardTitle className="flex items-center gap-2 text-lg"><ShieldCheck className="h-4 w-4" /> سر مسار الإيصالات (ingest)</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs font-bold text-zinc-600">
            المسار ده بيسجّل إيصالات التحويل للمراجعة بس (مفيش تفعيل تلقائي ولا تليجرام). التدوير بيضيف سر جديد فعّال ويعلّم القديم deprecated — يفضل شغال لحد ما تقفله.
          </p>
          <div className="flex flex-wrap gap-2">
            {(s.ingest?.secrets || []).map((x: any) => (
              <Badge key={x.id} className={x.status === "active" ? "bg-emerald-100 text-emerald-800" : "bg-zinc-100 text-zinc-700"}>
                {x.id} · {x.masked} · {x.status === "active" ? "فعّال" : "قديم"}
              </Badge>
            ))}
            {!(s.ingest?.secrets || []).length && <span className="text-xs font-bold text-zinc-500">مفيش سرّات مسجّلة</span>}
          </div>
          <div className="flex gap-2">
            <Input value={ingestNew} onChange={(e) => setIngestNew(e.target.value)} placeholder="سر جديد (24 حرفًا على الأقل)" className="h-11 rounded-xl border-2" />
            <Button onClick={rotate} disabled={busy === "rotate"} className="rounded-xl font-black">{busy === "rotate" ? <Loader2 className="animate-spin" /> : "تدوير"}</Button>
          </div>
          <label className="flex items-center gap-2 text-sm font-black">
            <input type="checkbox" checked={!!s.ingest?.enabled} onChange={(e) => setS({ ...s, ingest: { ...(s.ingest || {}), enabled: e.target.checked } })} />
            المسار مفتوح (لو قفلته أي إيصال جاي بيترفض)
          </label>
        </CardContent>
      </Card>
    </div>
  );
}
