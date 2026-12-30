"use client";

import { useState } from "react";
import { useFirestore, useCollection, useMemoFirebase } from "@/firebase";
import { collection, query, orderBy, doc, setDoc, getDoc, deleteDoc, updateDoc } from "firebase/firestore";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Plus, Trash2, Ticket, Banknote, Calendar, CheckCircle2, XCircle, Loader2, Pencil } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";

/**
 * إدارة الكوبونات — خصم بمبلغ ثابت على الكورسات (قرار محمد ٣١ ديسمبر ٢٠٢٦).
 *
 * المجموعة `coupons` ومستندها معرّفه كود الكوبون (حروف كبيرة).
 * الشكل اللي بيتكتب: amount (مبلغ ثابت بالجنيه) + expiresAtMs + maxUses + usedCount + active.
 * وبنكتب معاهم الحقول القديمة (type/value/expiryDate/status) لحد ما يتشالوا نهائيًا.
 *
 * التحقق النهائي من الكوبون (الصلاحية، الحد، التكرار، السقف) على السيرفر في resolveCharge —
 * الواجهة دي بتحفظ التعريف بس، ومفيش أي حساب خصم هنا.
 */

type Form = { code: string; amount: string; expiryDate: string; maxUses: string };
const EMPTY: Form = { code: "", amount: "", expiryDate: "", maxUses: "" };

const amountOf = (c: any): number => Number(c?.amount ?? c?.value ?? 0);
const activeOf = (c: any): boolean => (typeof c?.active === "boolean" ? c.active : c?.status === "active");
const usedOf = (c: any): number => Number(c?.usedCount ?? 0);
const maxOf = (c: any): number | null => {
  const m = c?.maxUses;
  return m === null || m === undefined || m === "" || Number(m) <= 0 ? null : Number(m);
};
const expiresOf = (c: any): Date | null => {
  const ms = Number(c?.expiresAtMs || 0);
  if (ms > 0) return new Date(ms);
  const d = c?.expiryDate ? new Date(`${String(c.expiryDate)}T23:59:59`) : null;
  return d && !isNaN(d.getTime()) ? d : null;
};
const dateInput = (d: Date | null) => (d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` : "");

export default function AdminCoupons() {
  const firestore = useFirestore();
  const { toast } = useToast();
  const [form, setForm] = useState<Form>(EMPTY);
  const [editing, setEditing] = useState<any>(null);
  const [busy, setBusy] = useState(false);

  const couponsQuery = useMemoFirebase(() => {
    if (!firestore) return null;
    return query(collection(firestore, "coupons"), orderBy("createdAt", "desc"));
  }, [firestore]);

  const { data: coupons, isLoading } = useCollection(couponsQuery);

  const payloadOf = (f: Form, usedCount: number, active: boolean) => {
    const amount = Math.round(Number(f.amount) * 100) / 100;
    const maxUses = f.maxUses.trim() === "" ? null : Math.floor(Number(f.maxUses));
    const expiresAtMs = f.expiryDate ? new Date(`${f.expiryDate}T23:59:59`).getTime() : null;
    return {
      code: f.code.trim().toUpperCase(),
      type: "fixed",
      amount,
      value: amount,
      expiresAtMs,
      expiryDate: f.expiryDate || "",
      maxUses,
      usedCount,
      active,
      status: active ? "active" : "disabled",
      currency: "EGP",
      updatedAtMs: Date.now(),
    };
  };

  const validate = (f: Form): string | null => {
    if (!f.code.trim()) return "اكتب كود الكوبون";
    const amount = Number(f.amount);
    if (!Number.isFinite(amount) || amount <= 0) return "اكتب مبلغ خصم أكبر من صفر";
    if (f.maxUses.trim() !== "" && (!Number.isFinite(Number(f.maxUses)) || Number(f.maxUses) < 1)) return "حد الاستخدام لازم يكون رقم صحيح";
    return null;
  };

  const create = async () => {
    const err = validate(form);
    if (err) { toast({ variant: "destructive", title: err }); return; }
    if (!firestore) return;
    const id = form.code.trim().toUpperCase();
    setBusy(true);
    try {
      const existing = await getDoc(doc(firestore, "coupons", id));
      if (existing.exists()) { toast({ variant: "destructive", title: "الكود ده موجود بالفعل" }); return; }
      await setDoc(doc(firestore, "coupons", id), { ...payloadOf(form, 0, true), createdAt: new Date().toISOString(), createdAtMs: Date.now() });
      setForm(EMPTY);
      toast({ title: "اتعمل الكوبون", description: id });
    } catch (e: any) {
      toast({ variant: "destructive", title: "تعذر إنشاء الكوبون", description: e?.message });
    } finally { setBusy(false); }
  };

  const saveEdit = async () => {
    const err = validate(form);
    if (err) { toast({ variant: "destructive", title: err }); return; }
    if (!firestore || !editing) return;
    setBusy(true);
    try {
      await updateDoc(doc(firestore, "coupons", editing.id), payloadOf(form, usedOf(editing), activeOf(editing)));
      setEditing(null);
      setForm(EMPTY);
      toast({ title: "اتحفظت التعديلات" });
    } catch (e: any) {
      toast({ variant: "destructive", title: "تعذر الحفظ", description: e?.message });
    } finally { setBusy(false); }
  };

  const toggle = async (c: any) => {
    if (!firestore) return;
    const next = !activeOf(c);
    try {
      await updateDoc(doc(firestore, "coupons", c.id), { active: next, status: next ? "active" : "disabled", updatedAtMs: Date.now() });
      toast({ title: next ? "اتفعّل الكوبون" : "اتوقف الكوبون" });
    } catch (e: any) {
      toast({ variant: "destructive", title: "تعذر التحديث", description: e?.message });
    }
  };

  const remove = async (c: any) => {
    if (!firestore) return;
    if (!window.confirm(`تحذف كود ${c.code}؟`)) return;
    try {
      await deleteDoc(doc(firestore, "coupons", c.id));
      toast({ title: "اتحذف الكوبون" });
    } catch (e: any) {
      toast({ variant: "destructive", title: "تعذر الحذف", description: e?.message });
    }
  };

  const openEdit = (c: any) => {
    setEditing(c);
    setForm({
      code: String(c.code || c.id || ""),
      amount: String(amountOf(c) || ""),
      expiryDate: dateInput(expiresOf(c)),
      maxUses: maxOf(c) == null ? "" : String(maxOf(c)),
    });
  };

  const fields = (
    <div className="space-y-5">
      <div className="space-y-2">
        <Label className="font-bold">الكود</Label>
        <Input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="SAVE50" className="h-12 rounded-xl border-2 font-black uppercase" disabled={!!editing} />
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label className="font-bold">مبلغ الخصم (ج.م)</Label>
          <Input type="number" inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} placeholder="50" className="h-12 rounded-xl border-2 font-bold" />
        </div>
        <div className="space-y-2">
          <Label className="font-bold">حد الاستخدام</Label>
          <Input type="number" inputMode="numeric" value={form.maxUses} onChange={(e) => setForm({ ...form, maxUses: e.target.value })} placeholder="بلا حد" className="h-12 rounded-xl border-2 font-bold" />
        </div>
      </div>
      <div className="space-y-2">
        <Label className="font-bold">تاريخ الانتهاء</Label>
        <Input type="date" value={form.expiryDate} onChange={(e) => setForm({ ...form, expiryDate: e.target.value })} className="h-12 rounded-xl border-2 font-bold" />
      </div>
    </div>
  );

  return (
    <div className="p-6 md:p-10 space-y-10" dir="rtl">
      <div className="border-r-8 border-primary pr-6">
        <h1 className="text-4xl font-black font-headline text-zinc-900">الكوبونات</h1>
        <p className="text-muted-foreground text-lg">خصم بمبلغ ثابت على الكورسات.</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-10">
        <Card className="shadow-xl rounded-[2.5rem] border-2 bg-white h-fit">
          <CardHeader className="bg-primary/5 p-8 border-b">
            <CardTitle className="text-xl font-black flex items-center gap-2"><Plus className="text-primary" /> كوبون جديد</CardTitle>
          </CardHeader>
          <CardContent className="p-8 space-y-6">
            {fields}
            <Button onClick={create} disabled={busy} className="w-full h-14 rounded-2xl font-black text-lg shadow-lg">
              {busy ? <Loader2 className="animate-spin" /> : "إنشاء الكوبون"}
            </Button>
          </CardContent>
        </Card>

        <div className="lg:col-span-2 space-y-6">
          <h3 className="text-2xl font-black flex items-center gap-2"><Ticket className="text-primary" /> الكوبونات ({coupons?.length || 0})</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {isLoading ? (
              <div className="col-span-full py-20 text-center animate-pulse font-bold">جارٍ التحميل…</div>
            ) : coupons?.map((c: any) => {
              const active = activeOf(c);
              const exp = expiresOf(c);
              const max = maxOf(c);
              return (
                <Card key={c.id} className={`rounded-3xl border-2 overflow-hidden bg-white shadow-md ${active ? "" : "opacity-60"}`}>
                  <CardContent className="p-6 space-y-4">
                    <div className="flex justify-between items-start">
                      <div className="p-3 bg-primary/10 rounded-2xl"><Banknote className="text-primary" /></div>
                      <div className="flex gap-1">
                        <Button variant="ghost" size="icon" onClick={() => openEdit(c)} className="rounded-xl h-10 w-10" title="تعديل">
                          <Pencil size={17} />
                        </Button>
                        <Button variant="ghost" size="icon" onClick={() => toggle(c)} className="rounded-xl h-10 w-10" title={active ? "إيقاف" : "تفعيل"}>
                          {active ? <XCircle className="text-orange-500" /> : <CheckCircle2 className="text-green-500" />}
                        </Button>
                        <Button variant="ghost" size="icon" onClick={() => remove(c)} className="rounded-xl h-10 w-10 text-red-500" title="حذف">
                          <Trash2 size={17} />
                        </Button>
                      </div>
                    </div>
                    <div className="text-right space-y-1">
                      <h4 className="text-2xl font-black tracking-widest">{c.code || c.id}</h4>
                      <p className="text-sm font-bold text-muted-foreground">
                        {c.type === "percent" ? `خصم ${amountOf(c)}% (نسبة قديمة — حوّلها لمبلغ)` : `خصم ${amountOf(c)} ج.م`}
                      </p>
                    </div>
                    <div className="pt-4 border-t border-dashed flex justify-between items-center gap-2">
                      <Badge className={active ? "bg-green-100 text-green-700" : "bg-zinc-100 text-zinc-500"}>{active ? "نشط" : "موقوف"}</Badge>
                      <span className="text-[11px] font-bold text-muted-foreground flex items-center gap-1">
                        <Calendar size={12} /> {exp ? `لحد ${dateInput(exp)}` : "بلا انتهاء"}
                      </span>
                      <span className="text-[11px] font-bold text-muted-foreground">
                        {max ? `${usedOf(c)} من ${max}` : `${usedOf(c)} استخدام`}
                      </span>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
            {!isLoading && (coupons?.length || 0) === 0 && (
              <div className="col-span-full py-20 text-center bg-zinc-50 rounded-[2rem] border-2 border-dashed font-bold opacity-50">مفيش كوبونات لسه.</div>
            )}
          </div>
        </div>
      </div>

      <Dialog open={!!editing} onOpenChange={(v) => { if (!v) { setEditing(null); setForm(EMPTY); } }}>
        <DialogContent className="sm:max-w-[520px] rounded-3xl" dir="rtl">
          <DialogHeader>
            <DialogTitle className="text-right text-2xl font-black">تعديل {editing?.code || editing?.id}</DialogTitle>
            <DialogDescription className="text-right">المبلغ والتاريخ والحد بيتغيروا من هنا. الاستخدام الحالي بيفضل زي ما هو.</DialogDescription>
          </DialogHeader>
          <div className="py-4">{fields}</div>
          <DialogFooter>
            <Button onClick={saveEdit} disabled={busy} className="w-full h-12 rounded-2xl font-black">{busy ? <Loader2 className="animate-spin" /> : "حفظ"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
