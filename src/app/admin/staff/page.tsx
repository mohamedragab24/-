"use client";

import React, { useCallback, useEffect, useState } from "react";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { Loader2, ShieldCheck, UserPlus, Trash2, Ban, CheckCircle2, KeyRound, AlertTriangle } from "lucide-react";

type Sec = { key: string; label: string };
type Staff = { uid: string; fullName: string; firstName: string; lastName: string; email: string; jobTitle: string; staffSections: string[]; status: string };

const call = async (name: string, data: any = {}) => {
  const res: any = await httpsCallable(getFunctions(), name)(data);
  return res?.data;
};
const errMsg = (e: any) => e?.message || "حصل خطأ";

/** فريق الإدارة: إنشاء أدمن بصلاحيات محدودة (للمالك فقط) */
export default function StaffPage() {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [denied, setDenied] = useState("");
  const [staff, setStaff] = useState<Staff[]>([]);
  const [sections, setSections] = useState<Sec[]>([]);
  const [rulesOk, setRulesOk] = useState<boolean | null>(null);
  const [rulesReadable, setRulesReadable] = useState(true);
  const [busy, setBusy] = useState("");

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [prefix, setPrefix] = useState("");
  const [password, setPassword] = useState("");
  const [jobTitle, setJobTitle] = useState("");
  const [picked, setPicked] = useState<string[]>([]);

  const load = useCallback(async () => {
    try {
      const r = await call("listStaffAdmins");
      setStaff(r.staff || []);
      setSections(r.sections || []);
      setRulesOk(!!r.rulesPublished);
      setRulesReadable(r.rulesReadable !== false);
      setDenied("");
    } catch (e: any) {
      setDenied(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const toggle = (k: string) => setPicked((p) => (p.includes(k) ? p.filter((x) => x !== k) : [...p, k]));
  const label = (k: string) => sections.find((s) => s.key === k)?.label || k;

  const create = async () => {
    setBusy("create");
    try {
      const r = await call("createStaffAdmin", { firstName, lastName, emailPrefix: prefix, password, jobTitle, sections: picked });
      toast({ title: "تم إنشاء الحساب ✅", description: r.email });
      setFirstName(""); setLastName(""); setPrefix(""); setPassword(""); setJobTitle(""); setPicked([]);
      await load();
    } catch (e: any) {
      toast({ variant: "destructive", title: "تعذر الإنشاء", description: errMsg(e) });
    } finally { setBusy(""); }
  };

  const run = async (key: string, name: string, data: any, okMsg: string) => {
    setBusy(key);
    try { await call(name, data); toast({ title: okMsg }); await load(); }
    catch (e: any) { toast({ variant: "destructive", title: "فشل", description: errMsg(e) }); }
    finally { setBusy(""); }
  };

  const validateRules = async () => {
    setBusy("validate");
    try { await call("publishFirestoreRules", { dryRun: true }); toast({ title: "القواعد سليمة الصياغة ✅ (لم تُنشر)" }); }
    catch (e: any) { toast({ variant: "destructive", title: "في خطأ في القواعد", description: errMsg(e) }); }
    finally { setBusy(""); }
  };
  const publishRules = async () => {
    if (!window.confirm("هتنشر قواعد Firestore الجديدة على المنصة كلها. متأكد؟")) return;
    setBusy("publish");
    try { await call("publishFirestoreRules", { confirm: true }); toast({ title: "تم نشر القواعد ✅" }); await load(); }
    catch (e: any) { toast({ variant: "destructive", title: "لم تُنشر", description: errMsg(e) }); }
    finally { setBusy(""); }
  };

  if (loading) return <div className="p-20 flex justify-center"><Loader2 className="animate-spin" /></div>;
  if (denied) return <div className="p-10 text-center font-black text-red-600" dir="rtl">{denied}</div>;

  return (
    <div className="p-6 space-y-6" dir="rtl">
      <h1 className="text-2xl font-black flex items-center gap-2"><ShieldCheck className="text-primary" /> فريق الإدارة (صلاحيات محدودة)</h1>

      <Card className={rulesOk ? "border-emerald-300" : "border-amber-400"}>
        <CardContent className="p-4 space-y-3">
          <div className="flex items-start gap-2 font-bold text-sm">
            {rulesOk ? <CheckCircle2 className="text-emerald-600 shrink-0" /> : <AlertTriangle className="text-amber-600 shrink-0" />}
            <div>
              {rulesOk
                ? "قواعد Firestore الجديدة منشورة: الأدمن المحدود محمي من جهة قاعدة البيانات."
                : rulesReadable
                  ? "قواعد Firestore الجديدة لسه غير منشورة. لازم تنشرها قبل إنشاء أي أدمن محدود (وإلا الحساب يقدر يوصل لقاعدة البيانات كأدمن كامل). النشر يغيّر قواعد المنصة كلها."
                  : "تعذر قراءة القواعد المنشورة من Firebase. تقدر تفحص القواعد ثم تنشرها."}
            </div>
          </div>
          {!rulesOk && (
            <div className="flex gap-2">
              <Button variant="outline" onClick={validateRules} disabled={!!busy}>{busy === "validate" ? <Loader2 className="animate-spin" /> : "فحص القواعد (من غير نشر)"}</Button>
              <Button onClick={publishRules} disabled={!!busy}>{busy === "publish" ? <Loader2 className="animate-spin" /> : "نشر القواعد"}</Button>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><UserPlus size={20} /> إنشاء أدمن جديد</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="grid md:grid-cols-2 gap-3">
            <Input placeholder="الاسم الأول" value={firstName} onChange={(e) => setFirstName(e.target.value)} />
            <Input placeholder="الاسم الثاني" value={lastName} onChange={(e) => setLastName(e.target.value)} />
            <div className="flex items-center gap-2" dir="ltr">
              <Input placeholder="name" value={prefix} onChange={(e) => setPrefix(e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, ""))} />
              <span className="font-black text-zinc-600 whitespace-nowrap">@fahemt.online</span>
            </div>
            <Input type="password" placeholder="كلمة المرور (8 أحرف على الأقل)" value={password} onChange={(e) => setPassword(e.target.value)} />
            <Input placeholder="اسم المنصب (مثال: مسؤول دعم)" value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} className="md:col-span-2" />
          </div>
          <div>
            <p className="font-black mb-2 text-sm">الأقسام المسموحة (ما عداها ممنوع):</p>
            <div className="grid sm:grid-cols-2 gap-2">
              {sections.map((s) => (
                <label key={s.key} className="flex items-center gap-2 p-2 rounded-lg border cursor-pointer hover:bg-zinc-50 text-sm font-bold">
                  <input type="checkbox" checked={picked.includes(s.key)} onChange={() => toggle(s.key)} />
                  {s.label}
                </label>
              ))}
            </div>
          </div>
          <Button onClick={create} disabled={!!busy || !firstName || !lastName || !prefix || !password || !picked.length}>
            {busy === "create" ? <Loader2 className="animate-spin" /> : "إنشاء الحساب"}
          </Button>
        </CardContent>
      </Card>

      <AllAdmins />

      <Card>
        <CardHeader><CardTitle>الحسابات الحالية ({staff.length})</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {staff.length === 0 && <p className="text-zinc-500 font-bold text-sm">لا توجد حسابات أدمن محدودة بعد.</p>}
          {staff.map((s) => (
            <StaffRow key={s.uid} s={s} sections={sections} label={label} busy={busy} run={run} />
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

function StaffRow({ s, sections, label, busy, run }: { s: Staff; sections: Sec[]; label: (k: string) => string; busy: string; run: (k: string, n: string, d: any, m: string) => Promise<void> }) {
  const [edit, setEdit] = useState(false);
  const [sel, setSel] = useState<string[]>(s.staffSections);
  const [title, setTitle] = useState(s.jobTitle);
  const [pw, setPw] = useState("");
  const disabled = s.status === "disabled";
  return (
    <div className="border rounded-xl p-3 space-y-2">
      <div className="flex flex-wrap items-center gap-2 justify-between">
        <div>
          <div className="font-black">{s.fullName} {disabled && <Badge variant="destructive">موقوف</Badge>}</div>
          <div className="text-xs text-zinc-500 font-bold" dir="ltr">{s.email}</div>
          <div className="text-xs text-zinc-600 font-bold">{s.jobTitle || "بدون منصب"}</div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => setEdit(!edit)}>تعديل</Button>
          <Button size="sm" variant="outline" disabled={!!busy} onClick={() => run("t" + s.uid, "updateStaffAdmin", { uid: s.uid, disabled: !disabled }, disabled ? "تم التفعيل" : "تم الإيقاف")}>
            <Ban size={14} className="ml-1" />{disabled ? "تفعيل" : "إيقاف"}
          </Button>
          <Button size="sm" variant="destructive" disabled={!!busy} onClick={() => { if (window.confirm("حذف الحساب نهائيًا؟")) run("d" + s.uid, "deleteStaffAdmin", { uid: s.uid }, "تم الحذف"); }}>
            <Trash2 size={14} />
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap gap-1">
        {s.staffSections.map((k) => <Badge key={k} variant="secondary">{label(k)}</Badge>)}
      </div>
      {edit && (
        <div className="space-y-3 pt-2 border-t">
          <Input placeholder="المنصب" value={title} onChange={(e) => setTitle(e.target.value)} />
          <div className="grid sm:grid-cols-2 gap-2">
            {sections.map((x) => (
              <label key={x.key} className="flex items-center gap-2 p-2 rounded-lg border text-sm font-bold cursor-pointer">
                <input type="checkbox" checked={sel.includes(x.key)} onChange={() => setSel((p) => p.includes(x.key) ? p.filter((y) => y !== x.key) : [...p, x.key])} />
                {x.label}
              </label>
            ))}
          </div>
          <Button size="sm" disabled={!!busy || !sel.length} onClick={() => run("u" + s.uid, "updateStaffAdmin", { uid: s.uid, sections: sel, jobTitle: title }, "تم الحفظ")}>حفظ الأقسام والمنصب</Button>
          <div className="flex gap-2 items-center">
            <Input type="password" placeholder="كلمة مرور جديدة (8+)" value={pw} onChange={(e) => setPw(e.target.value)} />
            <Button size="sm" variant="outline" disabled={!!busy || pw.length < 8} onClick={() => { run("p" + s.uid, "updateStaffAdmin", { uid: s.uid, password: pw }, "تم تغيير كلمة المرور"); setPw(""); }}>
              <KeyRound size={14} className="ml-1" />تغيير
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

type Adm = { uid: string; fullName: string; email: string; jobTitle: string; status: string; owner: boolean };

function AllAdmins() {
  const { toast } = useToast();
  const [list, setList] = useState<Adm[]>([]);
  const [busy, setBusy] = useState("");
  const load = useCallback(async () => {
    try { const r = await call("listAllAdmins"); setList(r.admins || []); } catch (e: any) { toast({ variant: "destructive", title: "تعذر تحميل الأدمن", description: errMsg(e) }); }
  }, [toast]);
  useEffect(() => { load(); }, [load]);
  const act = async (uid: string, action: string, extra: any, msg: string) => {
    setBusy(uid + action);
    try { await call("updateAdminAccount", { uid, action, ...extra }); toast({ title: msg }); await load(); }
    catch (e: any) { toast({ variant: "destructive", title: "فشل", description: errMsg(e) }); }
    finally { setBusy(""); }
  };
  const del = async (uid: string) => {
    if (!window.confirm("حذف حساب الأدمن نهائيًا؟")) return;
    setBusy(uid + "del");
    try { await call("deleteAdminAccount", { uid }); toast({ title: "تم الحذف" }); await load(); }
    catch (e: any) { toast({ variant: "destructive", title: "فشل", description: errMsg(e) }); }
    finally { setBusy(""); }
  };
  return (
    <Card>
      <CardHeader><CardTitle>حسابات الأدمن الكاملة ({list.length})</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {list.length === 0 && <p className="text-zinc-500 font-bold text-sm">لا توجد حسابات.</p>}
        {list.map((a) => {
          const off = a.status === "disabled" || a.status === "banned";
          return (
            <div key={a.uid} className="border rounded-xl p-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-black">{a.fullName || a.email} {a.owner && <Badge>المالك (محمي)</Badge>} {a.status === "banned" && <Badge variant="destructive">محظور</Badge>} {a.status === "disabled" && <Badge variant="destructive">موقوف</Badge>}</div>
                <div className="text-xs text-zinc-500 font-bold" dir="ltr">{a.email}</div>
                {a.jobTitle && <div className="text-xs text-zinc-600 font-bold">{a.jobTitle}</div>}
              </div>
              {!a.owner && (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" disabled={!!busy} onClick={() => { const t = window.prompt("المنصب", a.jobTitle || ""); if (t !== null) act(a.uid, "edit", { jobTitle: t }, "تم الحفظ"); }}>تعديل المنصب</Button>
                  <Button size="sm" variant="outline" disabled={!!busy} onClick={() => act(a.uid, off ? "enable" : "disable", {}, off ? "تم التفعيل" : "تم الإيقاف")}>{off ? "تفعيل" : "إيقاف"}</Button>
                  {a.status !== "banned" && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => { if (window.confirm("حظر هذا الأدمن؟")) act(a.uid, "ban", {}, "تم الحظر"); }}>حظر</Button>}
                  <Button size="sm" variant="outline" disabled={!!busy} onClick={() => { if (window.confirm("سحب صلاحية الأدمن (يبقى مستخدم عادي)؟")) act(a.uid, "revoke", {}, "تم سحب الصلاحية"); }}>سحب الأدمن</Button>
                  <Button size="sm" variant="destructive" disabled={!!busy} onClick={() => del(a.uid)}><Trash2 size={14} /></Button>
                </div>
              )}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
