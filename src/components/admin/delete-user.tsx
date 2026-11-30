"use client";

import React, { useState } from "react";
import { Loader2, Search, Trash2 } from "lucide-react";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";

const call = async (name: string, data: any) => {
  const r: any = await httpsCallable(getFunctions(), name)(data);
  return r?.data;
};

/** زر حذف حساب نهائي من لوحة الأدمن: يعرض الموانع والتحذيرات ويطلب كتابة اسم الحساب بالظبط. */
export function DeleteUserButton({ uid, name, onDeleted, compact }: { uid: string; name?: string; onDeleted?: () => void; compact?: boolean }) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState<any>(null);
  const [typed, setTyped] = useState("");

  const start = async () => {
    setOpen(true); setInfo(null); setTyped(""); setBusy(true);
    try { setInfo(await call("adminDeleteUser", { uid, action: "lookup" })); }
    catch (e: any) { setInfo({ error: e?.message || "تعذر فحص الحساب" }); }
    finally { setBusy(false); }
  };
  const doDelete = async () => {
    setBusy(true);
    try {
      await call("adminDeleteUser", { uid, action: "delete", confirmName: typed });
      toast({ title: "تم حذف الحساب" });
      setOpen(false); onDeleted?.();
    } catch (e: any) { toast({ variant: "destructive", title: "فشل الحذف", description: e?.message || "" }); }
    finally { setBusy(false); }
  };
  const expected = String(info?.name || name || "");
  const blocked = !!info?.blockers?.length;

  return (
    <>
      <Button type="button" variant="outline" onClick={start} className={(compact ? "h-10 rounded-xl text-sm " : "w-full h-14 rounded-2xl ") + "font-black text-red-600 border-2 border-red-200 hover:bg-red-50"}>
        <Trash2 className="ml-2 h-5 w-5" /> حذف الحساب نهائيًا
      </Button>
      <Dialog open={open} onOpenChange={(v) => !busy && setOpen(v)}>
        <DialogContent dir="rtl" className="rounded-3xl max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-black text-red-600">حذف حساب {expected}</DialogTitle>
            <DialogDescription className="text-right">يمسح البيانات الشخصية وصور الهوية وصورة البروفايل ويقفل تسجيل الدخول. السجلات المالية بتتحفظ. لا يمكن التراجع.</DialogDescription>
          </DialogHeader>
          {busy && !info ? <div className="flex justify-center py-6"><Loader2 className="animate-spin" /></div> : null}
          {info?.error ? <p className="text-sm font-bold text-red-600">{info.error}</p> : null}
          {info?.found ? (
            <div className="space-y-3 text-sm font-bold">
              {info.blockers?.map((b: any) => <p key={b.code} className="bg-red-50 text-red-700 rounded-xl p-3">⛔ {b.message}</p>)}
              {info.warnings?.map((w: string, i: number) => <p key={i} className="bg-amber-50 text-amber-800 rounded-xl p-3">⚠️ {w}</p>)}
              {!blocked ? (
                <>
                  <p>اكتب اسم الحساب بالظبط للتأكيد: <span className="font-black">{expected}</span></p>
                  <Input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={expected} className="h-12 rounded-xl" />
                  <Button type="button" disabled={busy || typed.trim() !== expected.trim()} onClick={doDelete} className="w-full h-12 rounded-xl bg-red-600 hover:bg-red-700 text-white font-black">
                    {busy ? <Loader2 className="animate-spin" /> : "تأكيد الحذف النهائي"}
                  </Button>
                </>
              ) : <p className="text-muted-foreground">لازم الموانع دي تتحل الأول قبل الحذف.</p>}
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

/** بحث بالموبايل أو الإيميل أو الرقم العام أو الاسم بالكامل، وحذف مباشر للحساب. */
export function AdminUserSearch() {
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [users, setUsers] = useState<any[] | null>(null);
  const [err, setErr] = useState("");

  const search = async () => {
    setBusy(true); setErr(""); setUsers(null);
    try { setUsers((await call("adminSearchUsers", { q }))?.users || []); }
    catch (e: any) { setErr(e?.message || "فشل البحث"); }
    finally { setBusy(false); }
  };
  const roleLabel = (r: string) => (r === "mufhem" ? "مُفهم" : r === "mustafhem" ? "مُستفهم" : r || "");

  return (
    <div className="rounded-3xl border-2 bg-white p-5 space-y-4 mt-8" dir="rtl">
      <h3 className="font-black text-lg">بحث وحذف حساب (بالموبايل أو الإيميل أو الرقم العام)</h3>
      <div className="flex gap-2">
        <Input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && q.trim().length >= 3) search(); }} placeholder="01xxxxxxxxx أو name@mail.com أو الرقم العام" className="h-12 rounded-xl" />
        <Button type="button" onClick={search} disabled={busy || q.trim().length < 3} className="h-12 rounded-xl px-6">{busy ? <Loader2 className="animate-spin" /> : <Search />}</Button>
      </div>
      {err ? <p className="text-sm font-bold text-red-600">{err}</p> : null}
      {users && users.length === 0 ? <p className="text-sm font-bold text-muted-foreground">مفيش حساب مطابق.</p> : null}
      <div className="space-y-3">
        {users?.map((u) => (
          <div key={u.uid} className="rounded-2xl border p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-black">{u.fullName || "(بدون اسم)"} <span className="text-xs text-muted-foreground font-bold">{roleLabel(u.role)} {u.publicId ? `· #${u.publicId}` : ""}</span></p>
              {u.deleted ? <span className="text-xs font-black text-zinc-500">محذوف</span> : null}
            </div>
            <p className="text-xs font-bold text-muted-foreground break-all">{u.email} {u.phone ? `· ${u.phone}` : ""}</p>
            {u.isAdmin ? <p className="text-xs font-black text-amber-700">حساب إدارة، لا يُحذف من هنا.</p>
              : u.deleted ? null
              : <DeleteUserButton uid={u.uid} name={u.fullName} onDeleted={() => setUsers((x) => (x || []).filter((y) => y.uid !== u.uid))} />}
          </div>
        ))}
      </div>
    </div>
  );
}
