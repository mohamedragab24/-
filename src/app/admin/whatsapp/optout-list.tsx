"use client";

import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { useToast } from "@/hooks/use-toast";

export default function OptOutList() {
  const { toast } = useToast();
  const [items, setItems] = useState<{ id: string; atMs: number }[] | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState("");
  const [q, setQ] = useState("");

  const load = async () => {
    setBusy("load");
    try {
      const r: any = await httpsCallable(getFunctions(), "listWhatsappOptOut")({});
      setItems(r.data.items || []);
    } catch (e: any) {
      toast({ variant: "destructive", title: "تعذر تحميل القايمة", description: e?.message || "" });
    }
    setBusy("");
  };
  const remove = async (id: string) => {
    if (!window.confirm("ترجّع الرقم ده يستقبل الحملات تاني؟ اتأكد إنه هو اللي طلب.")) return;
    setBusy(id);
    try {
      await httpsCallable(getFunctions(), "removeFromWhatsappOptOut")({ waIds: [id] });
      setItems((cur) => (cur || []).filter((x) => x.id !== id));
      toast({ title: "اترجّع للحملات" });
    } catch (e: any) {
      toast({ variant: "destructive", title: "فشل", description: e?.message || "" });
    }
    setBusy("");
  };
  const list = (items || []).filter((x) => !q || x.id.includes(q.replace(/\D/g, "")));

  return (
    <Card className="rounded-2xl" dir="rtl">
      <CardHeader className="pb-2">
        <CardTitle className="text-base flex items-center justify-between">
          <span>اللي لغوا الاشتراك (Opt-out)</span>
          <Button size="sm" variant="outline" onClick={() => { const n = !open; setOpen(n); if (n && items === null) load(); }}>{open ? "إخفاء" : "عرض"}</Button>
        </CardTitle>
      </CardHeader>
      {open && (
        <CardContent className="space-y-2">
          <p className="text-xs text-muted-foreground leading-6">كل رسالة حملة بتتبعت فيها سطر «لإيقاف الرسائل ارسل "إلغاء"». لما العميل يرد بـ إلغاء أو إيقاف أو stop بيتضاف هنا تلقائيًا ومابيجيلوش حملات.</p>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ابحث برقم" dir="ltr" className="w-full border rounded-lg px-3 py-2 text-sm bg-background" />
          {busy === "load" && <p className="text-sm">بيحمّل...</p>}
          {items && !list.length && <p className="text-sm text-muted-foreground">مفيش أرقام.</p>}
          <div className="max-h-72 overflow-auto divide-y">
            {list.map((x) => (
              <div key={x.id} className="flex items-center justify-between py-2 text-sm">
                <span dir="ltr">+{x.id}</span>
                <span className="text-xs text-muted-foreground">{x.atMs ? new Date(x.atMs).toLocaleString("ar-EG") : ""}</span>
                <Button size="sm" variant="outline" disabled={busy === x.id} onClick={() => remove(x.id)}>رجّعه للحملات</Button>
              </div>
            ))}
          </div>
          {items && items.length >= 300 && <p className="text-xs text-muted-foreground">بيعرض آخر 300 رقم.</p>}
        </CardContent>
      )}
    </Card>
  );
}
