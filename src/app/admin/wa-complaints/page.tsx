"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { Loader2, MessageSquareWarning, ShieldAlert, Ban, CheckCircle2, XCircle } from "lucide-react";

type C = { ref: string; phone: string; contactName: string; text: string; type: string; userUid: string | null; userName: string; verified: boolean; multipleAccounts: boolean; status: string; createdAtMs: number; lecturerUid: string | null; lecturerName: string; resolution: string; sessionId?: string | null; sessionTitle?: string; hasRecording?: boolean; mufhemId?: string | null; mufhemName?: string };
type L = { uid: string; name: string; email: string; publicId: string; isLecturer: boolean; warningCount: number; status: string };

const TYPES: Record<string, string> = { all: "الكل", lectures: "المحاضرات والمُفَهِّمين", groups: "الجروبات", courses: "الكورسات", payments: "المدفوعات", technical: "تقنية", general: "عامة" };
const STATUS: Record<string, string> = { new: "جديدة", approved: "معتمدة (بانتظار إجراء)", returned: "اترجعت", warned: "اتحذر المُفَهِّم", banned: "اتحظر", dismissed: "مرفوضة", reviewed: "اتراجعت" };
const call = async (name: string, data: any = {}) => {
  const res: any = await httpsCallable(getFunctions(), name)(data);
  return res?.data;
};

/** شكاوى واتساب: مقسمة بالنوع، ومراجعة ثم تحذير ثم حظر اختياري (كله متسجل في سجل الأدمن) */
export default function WaComplaintsPage() {
  const { toast } = useToast();
  const [items, setItems] = useState<C[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [tab, setTab] = useState("all");
  const [onlyNew, setOnlyNew] = useState(true);
  const [open, setOpen] = useState("");
  const [q, setQ] = useState("");
  const [lec, setLec] = useState<L | null>(null);
  const [reason, setReason] = useState("");
  const [days, setDays] = useState("7");
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    try { const r = await call("adminListWaComplaints"); setItems(r.items || []); setErr(""); }
    catch (e: any) { setErr(e?.message || "حصل خطأ"); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const counts = useMemo(() => {
    const m: Record<string, number> = { all: 0 };
    items.filter((i) => !onlyNew || i.status === "new" || i.status === "approved").forEach((i) => { m.all++; m[i.type] = (m[i.type] || 0) + 1; });
    return m;
  }, [items, onlyNew]);
  const isOpen = (s: string) => s === "new" || s === "approved";
  const shown = items.filter((i) => (tab === "all" || i.type === tab) && (!onlyNew || isOpen(i.status)));
  const perLecturer = useMemo(() => { const m: Record<string, number> = {}; items.forEach((i) => { if (i.mufhemId) m[i.mufhemId] = (m[i.mufhemId] || 0) + 1; }); return m; }, [items]);

  const openC = (c: C) => { setOpen(open === c.ref ? "" : c.ref); setLec(null); setQ(""); setReason(""); };
  const find = async () => {
    setBusy("find");
    try { setLec(await call("adminLookupLecturer", { query: q })); } catch (e: any) { setLec(null); toast({ variant: "destructive", title: e?.message || "ملقيناش المستخدم" }); } finally { setBusy(""); }
  };
  const act = async (name: string, data: any, ok: string, c: C) => {
    setBusy(c.ref + name);
    try { await call(name, data); toast({ title: ok }); setOpen(""); await load(); } catch (e: any) { toast({ variant: "destructive", title: e?.message || "فشل" }); } finally { setBusy(""); }
  };
  const ban = async (c: C) => {
    if (!lec || !reason.trim()) { toast({ variant: "destructive", title: "اكتب السبب" }); return; }
    if (!confirm(`تحظر ${lec.name || lec.email} لمدة ${days} يوم؟`)) return;
    setBusy(c.ref + "ban");
    try {
      await call("setUserBan", { uid: lec.uid, days: Number(days) || 1, reason });
      await call("adminMarkWaComplaint", { ref: c.ref, status: "banned", lecturerUid: lec.uid, note: reason });
      toast({ title: "اتحظر" }); setOpen(""); await load();
    } catch (e: any) { toast({ variant: "destructive", title: e?.message || "فشل الحظر" }); } finally { setBusy(""); }
  };

  if (loading) return <div className="p-10 text-center"><Loader2 className="inline animate-spin" /></div>;
  return (
    <div className="space-y-4 p-2 md:p-4" dir="rtl">
      <h1 className="flex items-center gap-2 text-xl font-bold"><MessageSquareWarning size={20} /> شكاوى واتساب</h1>
      {err && <p className="text-sm text-red-600">{err}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {Object.keys(TYPES).map((k) => (
          <Button key={k} size="sm" variant={tab === k ? "default" : "outline"} onClick={() => setTab(k)}>{TYPES[k]} ({counts[k] || 0})</Button>
        ))}
        <label className="mr-auto flex items-center gap-1 text-sm"><input type="checkbox" checked={onlyNew} onChange={(e) => setOnlyNew(e.target.checked)} /> الجديدة بس</label>
      </div>
      {shown.length === 0 && <p className="text-sm text-muted-foreground">مفيش شكاوى هنا.</p>}
      {shown.map((c) => (
        <Card key={c.ref}>
          <CardContent className="space-y-2 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge>{c.ref}</Badge>
              <Badge variant="secondary">{TYPES[c.type] || c.type}</Badge>
              <Badge variant={c.status === "new" ? "destructive" : "outline"}>{STATUS[c.status] || c.status}</Badge>
              <span className="text-xs text-muted-foreground">{c.createdAtMs ? new Date(c.createdAtMs).toLocaleString("ar-EG") : ""}</span>
            </div>
            <p className="text-sm">
              رقم واتساب: <span dir="ltr">{c.phone}</span>{" "}
              {c.verified ? <span className="text-green-700">· رقم موثّق: {c.userName || c.userUid}</span> : <span className="text-amber-700">· {c.multipleAccounts ? "الرقم على أكتر من حساب" : "الرقم غير مربوط بحساب موثّق (شكوى عامة)"}</span>}
            </p>
            <p className="whitespace-pre-wrap rounded bg-muted p-2 text-sm">{c.text}</p>
            {c.lecturerName && <p className="text-xs">المُفَهِّم المعني: {c.lecturerName} · {c.resolution}</p>}
            {c.sessionId && <p className="text-xs">الجلسة المرتبطة: {c.sessionTitle || c.sessionId} ({c.sessionId}){c.mufhemName ? ` · المُفَهِّم ${c.mufhemName} (إجمالي شكاواه: ${perLecturer[c.mufhemId || ""] || 1})` : ""}{c.hasRecording ? " · ليها تسجيل" : ""} {c.hasRecording && <a className="text-primary underline" href="/admin/session-recordings">فتح التسجيلات</a>}</p>}
            {isOpen(c.status) && <Button size="sm" variant="outline" onClick={() => openC(c)}>{open === c.ref ? "إغلاق" : c.status === "approved" ? "إجراء" : "مراجعة"}</Button>}
            {open === c.ref && (
              <div className="space-y-2 rounded border p-2">
                <div className="flex gap-2">
                  <Input placeholder="المُفَهِّم المعني: إيميل أو الرقم التعريفي أو الموبايل" value={q} onChange={(e) => setQ(e.target.value)} />
                  <Button size="sm" onClick={find} disabled={busy === "find" || !q.trim()}>{busy === "find" ? <Loader2 className="animate-spin" size={14} /> : "بحث"}</Button>
                </div>
                {lec && c.status !== "approved" && <p className="text-xs text-amber-700">التحذير والحظر بعد اعتماد الشكوى بس. اضغط «اعتماد الشكوى» الأول.</p>}
                {lec && c.status === "approved" && (
                  <div className="space-y-2">
                    <p className="text-sm">{lec.name} · {lec.email} · تحذيرات سابقة: <b>{lec.warningCount}</b>{!lec.isLecturer && <span className="text-amber-700"> (مش مُفَهِّم)</span>}</p>
                    <Input placeholder="السبب (هيظهر للمُفَهِّم في التحذير)" value={reason} onChange={(e) => setReason(e.target.value)} />
                    <div className="flex flex-wrap items-center gap-2">
                      <Button size="sm" disabled={!reason.trim() || !!busy} onClick={() => act("adminWarnFromComplaint", { ref: c.ref, lecturerUid: lec.uid, reason }, "اتبعت التحذير", c)}><ShieldAlert size={14} /> إرسال تحذير</Button>
                      <Input className="w-20" value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, ""))} />
                      <span className="text-xs">يوم</span>
                      <Button size="sm" variant="destructive" disabled={!reason.trim() || !!busy} onClick={() => ban(c)}><Ban size={14} /> حظر</Button>
                    </div>
                  </div>
                )}
                <div className="flex gap-2">
                  {c.status === "new" && <Button size="sm" disabled={!!busy} onClick={() => act("adminMarkWaComplaint", { ref: c.ref, status: "approved", note: reason }, "اتعتمدت الشكوى", c)}><CheckCircle2 size={14} /> اعتماد الشكوى</Button>}
                  {c.status === "new" && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => act("adminMarkWaComplaint", { ref: c.ref, status: "returned", note: reason }, "اترجعت الشكوى", c)}>إرجاع</Button>}
                  <Button size="sm" variant="outline" disabled={!!busy} onClick={() => act("adminMarkWaComplaint", { ref: c.ref, status: "reviewed", note: reason }, "اتعلمت إنها اتراجعت", c)}><CheckCircle2 size={14} /> تمت المراجعة</Button>
                  <Button size="sm" variant="outline" disabled={!!busy} onClick={() => act("adminMarkWaComplaint", { ref: c.ref, status: "dismissed", note: reason }, "اترفضت الشكوى", c)}><XCircle size={14} /> رفض الشكوى</Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
