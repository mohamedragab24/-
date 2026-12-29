"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { callGroupFn, fnErrorMessage } from "@/lib/groups";
import { FileCheck2, RefreshCcw, Download, UploadCloud } from "lucide-react";

/**
 * WEB-10 — شاشة إدارة قبول الشروط.
 * بتعرض النسخة السارية (رقمها وبصمتها وتاريخ النشر)، وتوزيع المستخدمين على النسخ،
 * وعدّاد اللي لسه على نسخة قديمة، وسطور acceptance_log مع ip وuser_agent والمنصة،
 * وفلتر بالتاريخ والنسخة والمنصة، وتصدير CSV، ونشر نسخة جديدة (بتحسب البصمة).
 */

type Row = {
  id: string; uid: string; email: string; version: string; previousVersion: string;
  platform: string; acceptedAt: string; ip: string; userAgent: string;
};
type Report = {
  current: { version: string; publishedAt: string; hash: string };
  versions: { version: string; hash: string; publishedAt: string }[];
  distribution: { version: string; users: number | null }[];
  staleUsers: number | null;
  rows: Row[];
  truncated: boolean;
};

export default function AdminTermsPage() {
  const [rep, setRep] = useState<Report | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const [version, setVersion] = useState("");
  const [platform, setPlatform] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const [newVersion, setNewVersion] = useState("");
  const [newText, setNewText] = useState("");
  const [publishing, setPublishing] = useState(false);

  const load = useCallback(async () => {
    setBusy(true); setErr("");
    try {
      const r = await callGroupFn<Report>("getTermsAcceptanceReport", {
        version: version || undefined,
        platform: platform || undefined,
        from: from || undefined,
        to: to || undefined,
      });
      setRep(r);
    } catch (e: any) {
      setErr(fnErrorMessage(e));
    } finally { setBusy(false); }
  }, [version, platform, from, to]);

  useEffect(() => { void load(); }, [load]);

  const exportCsv = () => {
    if (!rep) return;
    const head = ["المستخدم", "البريد", "النسخة", "النسخة السابقة", "المنصة", "وقت القبول", "IP", "المتصفح"];
    const lines = [head.join(",")].concat(rep.rows.map((r) => [
      r.uid, r.email, r.version, r.previousVersion, r.platform, r.acceptedAt, r.ip,
      String(r.userAgent || "").replace(/"/g, "'"),
    ].map((v) => `"${String(v ?? "")}"`).join(",")));
    const blob = new Blob(["\ufeff" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `terms-acceptance-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const publish = async () => {
    if (!newVersion.trim() || newText.trim().length < 200) return;
    if (!confirm(`نشر نسخة ${newVersion}؟ كل مستخدم هيتطلب منه قبول جديد قبل أي عملية.`)) return;
    setPublishing(true);
    try {
      const r: any = await callGroupFn("publishTermsVersion", { version: newVersion.trim(), text: newText });
      alert(`تم النشر. البصمة: ${r.hash}`);
      setNewVersion(""); setNewText("");
      await load();
    } catch (e: any) {
      alert(fnErrorMessage(e));
    } finally { setPublishing(false); }
  };

  return (
    <div className="p-4 md:p-8 space-y-6" dir="rtl">
      <div className="flex items-center gap-3">
        <FileCheck2 className="text-primary" size={28} />
        <h1 className="text-2xl md:text-3xl font-black">قبول الشروط والإصدارات</h1>
      </div>

      {err && <div className="rounded-xl border-2 border-red-200 bg-red-50 p-4 font-bold text-red-700">{err}</div>}

      <div className="grid gap-4 md:grid-cols-3">
        <Card className="rounded-2xl">
          <CardHeader><CardTitle className="text-base font-black">النسخة السارية</CardTitle></CardHeader>
          <CardContent className="space-y-1">
            <p className="text-2xl font-black">{rep?.current?.version || "—"}</p>
            <p className="text-xs font-bold text-muted-foreground break-all">البصمة: {rep?.current?.hash || "—"}</p>
            <p className="text-xs font-bold text-muted-foreground">تاريخ النشر: {rep?.current?.publishedAt || "—"}</p>
          </CardContent>
        </Card>
        <Card className="rounded-2xl">
          <CardHeader><CardTitle className="text-base font-black">على نسخة قديمة</CardTitle></CardHeader>
          <CardContent>
            <p className="text-2xl font-black">{rep?.staleUsers ?? "—"}</p>
            <p className="text-xs font-bold text-muted-foreground">مستخدم محتاج إعادة قبول قبل أي عملية</p>
          </CardContent>
        </Card>
        <Card className="rounded-2xl">
          <CardHeader><CardTitle className="text-base font-black">توزيع المستخدمين</CardTitle></CardHeader>
          <CardContent className="space-y-1">
            {(rep?.distribution || []).map((d) => (
              <p key={d.version} className="text-sm font-bold flex items-center justify-between gap-2">
                <span>{d.version}</span>
                <Badge variant="outline">{d.users ?? "—"}</Badge>
              </p>
            ))}
            {!rep?.distribution?.length && <p className="text-xs font-bold text-muted-foreground">مفيش إصدارات مسجلة بعد</p>}
          </CardContent>
        </Card>
      </div>

      <Card className="rounded-2xl">
        <CardHeader className="flex-row items-center justify-between gap-3">
          <CardTitle className="text-base font-black">سجل القبول</CardTitle>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => void load()} disabled={busy}>
              <RefreshCcw size={16} className="ml-1" /> تحديث
            </Button>
            <Button size="sm" variant="outline" onClick={exportCsv} disabled={!rep?.rows?.length}>
              <Download size={16} className="ml-1" /> CSV
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 md:grid-cols-4">
            <div className="space-y-1">
              <Label className="text-xs font-black">النسخة</Label>
              <Input value={version} onChange={(e) => setVersion(e.target.value)} placeholder="v9-2026-12-27" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-black">المنصة</Label>
              <Input value={platform} onChange={(e) => setPlatform(e.target.value)} placeholder="web / android / windows" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-black">من تاريخ</Label>
              <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-black">إلى تاريخ</Label>
              <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-right border-b">
                  <th className="p-2 font-black">المستخدم</th>
                  <th className="p-2 font-black">البريد</th>
                  <th className="p-2 font-black">النسخة</th>
                  <th className="p-2 font-black">قبلها</th>
                  <th className="p-2 font-black">المنصة</th>
                  <th className="p-2 font-black">وقت القبول</th>
                  <th className="p-2 font-black">IP</th>
                </tr>
              </thead>
              <tbody>
                {(rep?.rows || []).map((r) => (
                  <tr key={r.id} className="border-b last:border-0">
                    <td className="p-2 font-mono text-xs" dir="ltr">{r.uid}</td>
                    <td className="p-2 font-bold" dir="ltr">{r.email}</td>
                    <td className="p-2 font-bold">{r.version}</td>
                    <td className="p-2 font-bold text-muted-foreground">{r.previousVersion || "—"}</td>
                    <td className="p-2 font-bold">{r.platform}</td>
                    <td className="p-2 font-bold text-xs">{r.acceptedAt}</td>
                    <td className="p-2 font-mono text-xs" dir="ltr">{r.ip || "—"}</td>
                  </tr>
                ))}
                {!rep?.rows?.length && (
                  <tr><td colSpan={7} className="p-4 text-center font-bold text-muted-foreground">مفيش سطور مطابقة</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {rep?.truncated && <p className="text-xs font-black text-amber-700">النتيجة مقطوعة عند ٥٠٠ سطر — ضيّق الفلتر بالتاريخ.</p>}
        </CardContent>
      </Card>

      <Card className="rounded-2xl">
        <CardHeader><CardTitle className="text-base font-black flex items-center gap-2"><UploadCloud size={18} /> نشر نسخة جديدة</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-1">
            <Label className="text-xs font-black">رقم النسخة</Label>
            <Input value={newVersion} onChange={(e) => setNewVersion(e.target.value)} placeholder="v10-2027-01-15" />
          </div>
          <div className="space-y-1">
            <Label className="text-xs font-black">النص الكامل للشروط</Label>
            <Textarea value={newText} onChange={(e) => setNewText(e.target.value)} className="h-48 font-bold" placeholder="الصق النص الكامل هنا" />
          </div>
          <Button onClick={() => void publish()} disabled={publishing || !newVersion.trim() || newText.trim().length < 200} className="font-black">
            {publishing ? "جارٍ النشر…" : "انشر النسخة"}
          </Button>
          <p className="text-xs font-bold text-muted-foreground">
            النشر بيحسب بصمة SHA-256 للنص، ويحفظ النص في terms_versions، ويحدّث config/legal — وكل مستخدم هيتطلب منه قبول جديد.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
