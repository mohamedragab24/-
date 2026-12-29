"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { getApp } from "firebase/app";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { PackageOpen, UploadCloud, Smartphone, Monitor } from "lucide-react";

/**
 * WEB-05 — ملفات التطبيقات (توزيع من المنصة بس).
 *
 * كل إصدار بيتخزن في R2 بتاع فهمت، والتحميل بيمر على /api/app-download برابط موقّع ١٥ دقيقة.
 * النشر من هنا بيسحب الملف من رابط https ويحطه في R2 (مفيش اعتماد على GitHub في التشغيل).
 */

type Rel = { version: string; size: number; publishedAt: string; sha256: string; label: string };

const mb = (n: number) => (n ? `${(n / 1048576).toFixed(1)} م.ب` : "—");

function PublishForm({ platform, onDone }: { platform: "android" | "windows"; onDone: () => void }) {
  const [version, setVersion] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const publish = async () => {
    setErr(""); setMsg(""); setBusy(true);
    try {
      const fn = httpsCallable(getFunctions(getApp(), "us-central1"), "adminPublishAppRelease");
      const r: any = await fn({ platform, version: version.trim(), sourceUrl: url.trim() });
      setMsg(`تم النشر: ${r?.data?.version} — ${mb(Number(r?.data?.size || 0))}`);
      setVersion(""); setUrl("");
      onDone();
    } catch (e: any) {
      setErr(String(e?.message || "تعذر النشر"));
    } finally { setBusy(false); }
  };

  return (
    <div className="space-y-3 rounded-2xl border-2 border-dashed p-4">
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-1">
          <Label className="text-xs font-black">رقم الإصدار</Label>
          <Input value={version} onChange={(e) => setVersion(e.target.value)} placeholder={platform === "android" ? "1.1.116" : "1.1.142"} />
        </div>
        <div className="space-y-1">
          <Label className="text-xs font-black">رابط الملف (https)</Label>
          <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" dir="ltr" />
        </div>
      </div>
      <Button onClick={() => void publish()} disabled={busy || !version.trim() || !url.trim()} className="font-black">
        {busy ? "جارٍ التنزيل والتخزين…" : "انشر الإصدار"}
      </Button>
      {msg && <p className="text-sm font-black text-emerald-700">{msg}</p>}
      {err && <p className="text-sm font-black text-red-600">{err}</p>}
    </div>
  );
}

export default function AppBinariesPage() {
  const [rels, setRels] = useState<Record<string, Rel> | null>(null);
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    try {
      const fn = httpsCallable(getFunctions(getApp(), "us-central1"), "getAppReleases");
      const r: any = await fn({});
      setRels(r?.data?.releases || {});
    } catch (e: any) { setErr(String(e?.message || "تعذر تحميل سجل الإصدارات")); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const Row = ({ platform, title, icon }: { platform: "android" | "windows"; title: string; icon: React.ReactNode }) => {
    const r = rels?.[platform];
    return (
      <Card className="rounded-2xl">
        <CardHeader><CardTitle className="text-base font-black flex items-center gap-2">{icon} {title}</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {r?.version ? (
            <div className="space-y-1">
              <p className="font-black">الإصدار {r.version}</p>
              <p className="text-xs font-bold text-muted-foreground">الحجم: {mb(Number(r.size || 0))} · النشر: {String(r.publishedAt || "").slice(0, 16).replace("T", " ")}</p>
              {r.sha256 ? <p className="text-[10px] font-mono text-muted-foreground break-all" dir="ltr">SHA-256: {r.sha256}</p> : null}
              <Badge variant="outline" className="font-black">متاح للتحميل من /install</Badge>
            </div>
          ) : (
            <p className="text-sm font-black text-amber-700">مفيش إصدار منشور — التحميل هيقول «غير متاح».</p>
          )}
          <PublishForm platform={platform} onDone={() => void load()} />
        </CardContent>
      </Card>
    );
  };

  return (
    <div className="p-4 md:p-8 space-y-6" dir="rtl">
      <div className="flex items-center gap-3">
        <PackageOpen className="text-primary" size={28} />
        <h1 className="text-2xl md:text-3xl font-black">ملفات التطبيقات</h1>
      </div>
      <p className="text-sm font-bold text-muted-foreground flex items-center gap-2">
        <UploadCloud size={16} /> التوزيع من المنصة بس: الملف بيتخزن في R2 بتاع فهمت، والتحميل برابط موقّع ١٥ دقيقة. مفيش GitHub ولا متاجر.
      </p>
      {err && <p className="text-sm font-black text-red-600">{err}</p>}
      <div className="grid gap-6 md:grid-cols-2">
        <Row platform="android" title="أندرويد (APK)" icon={<Smartphone size={18} />} />
        <Row platform="windows" title="ويندوز (exe)" icon={<Monitor size={18} />} />
      </div>
    </div>
  );
}
