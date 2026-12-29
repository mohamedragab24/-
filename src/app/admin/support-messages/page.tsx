"use client";

import { useMemo, useState } from "react";
import { useFirestore, useCollection, useMemoFirebase } from "@/firebase";
import { collection, query, orderBy, doc, updateDoc, limit } from "firebase/firestore";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Inbox, Mail } from "lucide-react";
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from "@/lib/contact";

/**
 * WEB-16 — صندوق رسائل صفحة «اتصل بنا».
 * الرسائل بيكتبها السيرفر (submitSupportMessage) والقواعد بتسمح للأدمن بالقراءة بس.
 */
export default function SupportMessagesPage() {
  const firestore = useFirestore();
  const q = useMemoFirebase(
    () => (firestore ? query(collection(firestore, "supportMessages"), orderBy("createdAt", "desc"), limit(200)) : null),
    [firestore],
  );
  const { data: rows, isLoading } = useCollection(q);
  const [busy, setBusy] = useState("");

  const items = useMemo(() => (rows || []).map((d: any) => ({ id: d.id, ...d })), [rows]);

  const mark = async (id: string, status: string) => {
    if (!firestore) return;
    setBusy(id);
    try { await updateDoc(doc(firestore, "supportMessages", id), { status, handledAt: new Date().toISOString() }); }
    finally { setBusy(""); }
  };

  return (
    <div className="p-4 md:p-8 space-y-6" dir="rtl">
      <div className="flex items-center gap-3">
        <Inbox className="text-primary" size={28} />
        <h1 className="text-2xl md:text-3xl font-black">رسائل «اتصل بنا»</h1>
      </div>

      <p className="text-sm font-bold text-muted-foreground flex items-center gap-2">
        <Mail size={16} /> الرد بيتم من بريد الدعم:
        <a href={SUPPORT_MAILTO} className="underline font-black" dir="ltr">{SUPPORT_EMAIL}</a>
      </p>

      {isLoading && <p className="font-bold text-muted-foreground">جارٍ التحميل…</p>}
      {!isLoading && !items.length && <p className="font-bold text-muted-foreground">مفيش رسائل لسه.</p>}

      <div className="grid gap-4">
        {items.map((m: any) => (
          <Card key={m.id} className="rounded-2xl">
            <CardHeader className="flex-row items-start justify-between gap-3">
              <CardTitle className="text-base font-black">
                {m.name} · <span dir="ltr" className="text-sm font-bold text-muted-foreground">{m.email}</span>
              </CardTitle>
              <div className="flex items-center gap-2">
                <Badge variant="outline" dir="ltr">{m.referenceNumber || m.id.slice(-6)}</Badge>
                <Badge className={m.status === "new" ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-800"}>
                  {m.status === "new" ? "جديدة" : "تمت المعالجة"}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {m.subject ? <p className="font-black">{m.subject}</p> : null}
              <p className="text-sm font-bold leading-relaxed whitespace-pre-wrap">{m.body}</p>
              <p className="text-xs font-bold text-muted-foreground">{m.at || ""}</p>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" asChild>
                  <a href={`mailto:${m.email}?subject=${encodeURIComponent("رد على رسالتك في فهمت " + (m.referenceNumber || ""))}`}>رد بالبريد</a>
                </Button>
                {m.status === "new" && (
                  <Button size="sm" disabled={busy === m.id} onClick={() => void mark(m.id, "handled")}>تمت المعالجة</Button>
                )}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
