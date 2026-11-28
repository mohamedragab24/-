"use client";

import { useEffect, useRef, useState } from "react";
import { useUser } from "@/firebase";
import { getFunctions, httpsCallable } from "@/lib/fn-client";

const fmtCode = (c: string) => String(c).replace(/(.{4})(.{4})/, "$1-$2");

function CodeBox({ s, label }: { s: any; label: string }) {
  if (s.pairingCode) {
    return (
      <div className="space-y-2">
        <div className="text-sm">اربط {label}{s.phone ? ` (${s.phone})` : ""} من موبايله: واتساب ← الإعدادات ← الأجهزة المرتبطة ← ربط جهاز ← «الربط برقم الهاتف بدلاً من ذلك» ← اكتب الكود:</div>
        <div dir="ltr" className="text-center text-4xl font-black tracking-[0.3em] select-all bg-white rounded-lg py-3 border">{fmtCode(s.pairingCode)}</div>
        <div className="text-xs text-amber-800">الكود بيخلص بسرعة ({s.pairingAgeSec} ثانية من لحظة توليده). لو قالك غلط اضغط «كود جديد».</div>
      </div>
    );
  }
  return null;
}

export default function BridgeStatusCard() {
  const [st, setSt] = useState<any>(null);
  const stRef = useRef<any>(null);
  useEffect(() => { stRef.current = st; }, [st]);
  const [err, setErr] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState("");
  const { user } = useUser();
  const uid = user?.uid || "";

  const load = async () => {
    try {
      try { await user?.getIdToken(); } catch (_) {}
      const r: any = await httpsCallable(getFunctions(), "getBridgeStatus")({});
      setSt(r.data); setErr("");
    } catch (_) { /* تحديث دوري: نتجاهل الأخطاء المؤقتة */ }
  };
  useEffect(() => {
    if (!uid) return;
    let alive = true;
    let fails = 0;
    const tick = async () => {
      try {
        try { await user?.getIdToken(); } catch (_) {}
        const r: any = await httpsCallable(getFunctions(), "getBridgeStatus")({});
        fails = 0;
        if (alive) { setSt(r.data); setErr(""); }
      } catch (_) {
        fails++;
        if (alive && fails >= 3) setErr("تعذر قراءة حالة البوت، هنحاول تاني.");
      }
    };
    let timer: any;
    const loop = async () => {
      if (typeof document === "undefined" || document.visibilityState === "visible") await tick();
      if (!alive) return;
      const cur: any = stRef.current;
      const waiting = !cur || (cur.slots ? ((!cur.slots.main.up) || (cur.slots.backup.configuredPhone && !cur.slots.backup.up)) : !cur.up);
      timer = setTimeout(loop, waiting ? 5000 : 30000);
    };
    loop();
    const onVis = () => { if (document.visibilityState === "visible") tick(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { alive = false; clearTimeout(timer); document.removeEventListener("visibilitychange", onVis); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid]);

  const call = async (name: string, data: any, key: string) => {
    setBusy(key); setErr("");
    try { await httpsCallable(getFunctions(), name)(data); await load(); } catch (e: any) { setErr(e?.message || "فشل"); }
    setBusy("");
  };

  if (!st) return err ? <div className="rounded-xl border p-3 text-sm text-red-600" dir="rtl">{err}</div> : null;
  const main = st.slots?.main || { up: st.up, pairingCode: st.pairingCode, pairingAgeSec: st.pairingAgeSec, seenAgoSec: st.seenAgoSec, phone: st.phone };
  const bk = st.slots?.backup;

  const restrictedBox = st.restrictedUntil ? (
    <div className="rounded-xl border-2 border-red-400 bg-red-50 p-3 text-sm text-red-800 space-y-2" dir="rtl">
      <div className="font-bold">⛔ رقم البوت مقيّد من واتساب (مسجّل لحد {new Date(st.restrictedUntil).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" })}).</div>
      <div>الحملات والتجربة متوقفة (ممنوع محادثات جديدة). ردود البوت على المحادثات الموجودة شغالة. كود OTP لرقم جديد ممكن ميوصلش لحد ما القيد ينتهي.</div>
      <button className="underline" onClick={() => call("setBridgeRestriction", { hours: 0 }, "r0")}>القيد خلص، رجّع الإرسال</button>
    </div>
  ) : (
    <button className="text-xs underline text-muted-foreground" dir="rtl" onClick={() => call("setBridgeRestriction", { hours: 5 }, "r5")}>واتساب قيّد الرقم؟ سجّل قيد 5 ساعات (بيوقف الحملات)</button>
  );

  const mainBox = main.up ? (
    <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-800" dir="rtl">● الرقم الأساسي متصل وشغال{st.primary === "backup" ? " (الاحتياطي هو الأساسي حاليًا)" : ""}.</div>
  ) : (
    <div className="rounded-xl border-2 border-amber-400 bg-amber-50 p-4 space-y-3" dir="rtl">
      <div className="font-bold text-amber-900">الرقم الأساسي مش متصل دلوقتي.{bk?.up && bk?.sendEnabled ? " الإرسال (OTP) بيتحوّل للرقم الاحتياطي." : " مفيش رسايل بتتبعت (ولا OTP ولا حملات)."}</div>
      {main.pairingCode ? <CodeBox s={main} label="الرقم الأساسي" /> : (
        <div className="text-sm">بيجهّز كود ربط جديد... استنى لحد 30 ثانية وهيظهر هنا. {main.seenAgoSec != null ? `(آخر إشارة من البوت من ${main.seenAgoSec} ثانية)` : "(البوت مبعتش أي إشارة)"}</div>
      )}
    </div>
  );

  let backupBox;
  if (!bk?.configuredPhone) {
    backupBox = (
      <div className="rounded-xl border p-3 space-y-2" dir="rtl">
        <div className="text-sm font-semibold">رقم واتساب احتياطي</div>
        <div className="text-xs text-muted-foreground">اكتب الرقم بالصيغة الدولية من غير + (مثال 2012XXXXXXXX). هيتولد له كود ربط، ومش هيبعت أي رسالة غير لما تفعّل الإرسال بنفسك.</div>
        <div className="flex gap-2">
          <input dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="2012XXXXXXXX" className="flex-1 border rounded-lg px-3 py-2 text-sm bg-background" inputMode="numeric" />
          <button disabled={!phone.trim() || busy === "add"} onClick={() => call("setBridgeSlot", { action: "add", phone }, "add").then(() => setPhone(""))} className="rounded-lg bg-primary text-primary-foreground px-4 py-2 text-sm disabled:opacity-50">{busy === "add" ? "..." : "إضافة وتوليد كود"}</button>
        </div>
      </div>
    );
  } else {
    backupBox = (
      <div className={"rounded-xl border-2 p-4 space-y-3 " + (bk.up ? "border-emerald-300 bg-emerald-50" : "border-amber-400 bg-amber-50")} dir="rtl">
        <div className="flex items-center justify-between gap-2">
          <div className="font-bold text-sm">{bk.up ? "● الرقم الاحتياطي متصل" : "الرقم الاحتياطي مش متصل"} <span dir="ltr">({bk.configuredPhone})</span></div>
          <button className="text-xs underline text-red-700" disabled={busy === "rm"} onClick={() => call("setBridgeSlot", { action: "remove" }, "rm")}>إزالة الرقم</button>
        </div>
        {!bk.up && bk.pairingCode ? <CodeBox s={{ ...bk, phone: bk.configuredPhone }} label="الرقم الاحتياطي" /> : null}
        {!bk.up && !bk.pairingCode ? (
          <div className="text-sm">{bk.state === "idle" ? "الكود انتهى ومحدش ربط. اضغط «كود جديد»." : "بيجهّز كود الربط... استنى لحد 30 ثانية."}</div>
        ) : null}
        {!bk.up ? <button className="rounded-lg border px-3 py-1.5 text-sm bg-white" disabled={busy === "code"} onClick={() => call("setBridgeSlot", { action: "code" }, "code")}>{busy === "code" ? "..." : "كود جديد"}</button> : null}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={!!bk.sendEnabledCfg} onChange={(e) => call("setBridgeSlot", { action: "send", value: e.target.checked }, "send")} />
          فعّل الإرسال من الرقم ده (تحويل تلقائي لـ OTP والحملات والردود لما الأساسي يفصل). مقفول = ربط بس ومفيش أي رسالة بتتبعت.
        </label>
        {bk.up ? (
          <button className="text-xs underline" onClick={() => call("setBridgeSlot", { action: "primary", value: st.primary === "backup" ? "main" : "backup" }, "prim")}>
            {st.primary === "backup" ? "رجّع الأساسي الأصلي كرقم أساسي" : "اجعل الاحتياطي هو الأساسي"}
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {err ? <div className="text-xs text-red-600" dir="rtl">{err}</div> : null}
      {restrictedBox}
      {mainBox}
      {backupBox}
    </div>
  );
}
