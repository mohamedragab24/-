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


/** سبب غياب كود الربط لرقم إضافي (من آخر طلب كود) */
function retryAtOf(bk: any): number {
  const cs = bk.codeStatus;
  if (!cs || (cs.reason !== "rate_hour" && cs.reason !== "gap")) return 0;
  const r = Number(cs.atMs || 0) + Number(cs.waitSec || 0) * 1000;
  return r > 0 ? r : 0;
}
const fmtLeft = (ms: number) => { const t = Math.max(0, Math.ceil(ms / 1000)); const m = Math.floor(t / 60); const sec = t % 60; return m + ":" + String(sec).padStart(2, "0"); };

function codeWhy(bk: any, now: number): { text: string; bad: boolean } | null {
  if (bk.up || bk.pairingCode || bk.state === "limit") return null;
  const rq = Number(bk.requestAt || 0);
  const cs = bk.codeStatus;
  const hm = (ms: number) => new Date(ms).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" });
  const bridgeDead = bk.seenAgoSec === null || bk.seenAgoSec > 120;
  if (rq && now - rq < 180000 && (!cs || Number(cs.requestAt || 0) < rq)) {
    if (bridgeDead) return { bad: true, text: `الطلب اتسجل ${hm(rq)} لكن البريدج مش بيبعت نبض${bk.seenAgoSec === null ? " (الرقم ده عمره ما ظهر من البريدج)" : ` (آخر نبض من ${Math.round(bk.seenAgoSec / 60)} دقيقة)`}. غالبًا البريدج واقف أو بيعيد التشغيل أو لسه ما قرأش إعداد الرقم. استنى دقيقتين وجرب تاني.` };
    return { bad: false, text: `الطلب اتسجل ${hm(rq)} والبريدج شغال، لكن لسه ما ردش. ممكن يكون في حد الدقيقة/الساعة (حد أقصى 4 أكواد في الساعة لكل رقم) أو نسخة البريدج الحالية لا تُبلّغ بالسبب. استنى 30 ثانية.` };
  }
  const ra = retryAtOf(bk);
  if (ra && ra <= now) return null;
  if (cs && cs.reason && Number(cs.requestAt || 0) >= rq && now - Number(cs.atMs || 0) < 3600000) {
    const m: Record<string, string> = {
      waiting: "البريدج استلم الطلب وبيجهّز الكود. استنى لحد 30 ثانية.",
      ok: "الكود اتولّد. لو ما ظهرش قدامك دوس «تحديث» أو استنى ثواني.",
      rate_hour: `وصل الحد: 4 أكواد في الساعة لهذا الرقم. الكود الجديد متاح بعد ${fmtLeft(retryAtOf(bk) - now)}`,
      gap: `لازم نستنى بين كودين. متاح بعد ${fmtLeft(retryAtOf(bk) - now)}`,
      registered: "الرقم ده مربوط بالفعل على جلسة محفوظة، فواتساب مش هيدّي كود جديد. لو عايز تربطه من الأول احذف الرقم وأضفه تاني.",
      already_connected: "الرقم متصل أصلًا، مفيش داعي لكود.",
      not_started: "الرقم ده لسه ما بدأش في البريدج (مش مفعّل أو مرفوض). راجع الإعدادات وحد الأرقام المتصلة.",
      no_phone: "مفيش رقم محفوظ لهذه الخانة.",
      failed: `واتساب رفض توليد الكود${cs.error ? " (" + cs.error + ")" : ""}. جرب بعد دقيقة.`,
    };
    const bad = ["rate_hour", "gap", "registered", "not_started", "no_phone", "failed"].includes(cs.reason);
    return { bad, text: m[cs.reason] || "حالة غير معروفة: " + cs.reason };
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
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNowTick(Date.now()), 1000); return () => clearInterval(t); }, []);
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
      const waiting = !cur || (cur.slots ? Object.values(cur.slots).some((x: any) => (x.id === 'main' || x.configuredPhone) && !x.up) : !cur.up);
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
  const extras: any[] = (st.order || []).filter((i: string) => i !== "main").map((i: string) => st.slots[i]).filter((x: any) => x && x.configuredPhone);
  const anyBackupSend = extras.some((x: any) => x.up && x.sendEnabledCfg && !x.paused);
  const label = (x: any, i: number) => `الرقم ${i + 2} (${x.configuredPhone})`;

  const fmtT = (ms: number) => new Date(ms).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" });
  const restrictLine = (sl: any, slot: string, label: string) => sl?.restrictedUntil ? (
    <div className="rounded-xl border-2 border-red-400 bg-red-50 p-3 text-sm text-red-800 space-y-1" dir="rtl">
      <div className="font-bold">⛔ {label} مقيّد من واتساب لحد {fmtT(sl.restrictedUntil)}{sl.restrictedAuto ? " (اتكشف تلقائيًا من فشل الإرسال)" : " (مسجّل يدويًا)"}.</div>
      <div>الحملات منه متوقفة (ممنوع محادثات جديدة)، وباقي الأرقام المفعّلة بتكمل. الردود على المحادثات الموجودة شغالة. OTP لرقم جديد ممكن ميوصلش منه.</div>
      <button className="underline" onClick={() => call("setBridgeRestriction", { hours: 0, slot }, "r0" + slot)}>القيد خلص، رجّع الإرسال</button>
    </div>
  ) : null;
  const restrictBtn = (slot: string, label: string) => (
    <button className="text-xs underline text-muted-foreground" dir="rtl" onClick={() => call("setBridgeRestriction", { hours: 5, slot }, "r5" + slot)}>واتساب قيّد {label}؟ سجّل قيد 5 ساعات</button>
  );
  const capLine = (sl: any, slot: string) => (
    <div className="flex items-center gap-2 text-xs" dir="rtl">
      <span>حد الحملات اليومي لهذا الرقم:</span>
      <input type="number" min={0} max={1000} defaultValue={sl.dailyCap} key={slot + sl.dailyCap} className="w-20 border rounded px-2 py-1 bg-background" onBlur={(e) => { const v = Number(e.target.value); if (v !== sl.dailyCap) call("setBridgeSlot", { action: "cap", slot, value: v }, "cap" + slot); }} />
      <span className="text-muted-foreground">اتبعت النهارده: {sl.sentToday ?? 0}</span>
    </div>
  );
  const mainProblem = !main.up || !!main.restrictedUntil;
  const mainWhy = main.restrictedUntil
    ? "الرقم الأساسي مقيّد من واتساب"
    : main.lastCloseCode === 403 ? "واتساب منع الرقم الأساسي (حظر محتمل، كود 403)"
    : main.lastCloseCode === 401 ? "الرقم الأساسي اتعمله logout من واتساب (فصل أجهزة أو حظر)"
    : "الرقم الأساسي مفصول";
  const restrictedBox = (
    <div className="space-y-2">
      {restrictLine(main, "main", "الرقم الأساسي")}
      {extras.map((x: any, i: number) => <div key={x.id}>{restrictLine(x, x.id, label(x, i))}</div>)}
    </div>
  );

  const mainBox = main.up ? (
    <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-800" dir="rtl">● الرقم الأساسي متصل وشغال{st.primary !== "main" ? " (رقم تاني هو الأساسي حاليًا)" : ""}{main.paused ? " (واقف: مفيش إرسال منه)" : ""}.</div>
  ) : (
    <div className="rounded-xl border-2 border-amber-400 bg-amber-50 p-4 space-y-3" dir="rtl">
      <div className="font-bold text-amber-900">⚠ {mainWhy}.{anyBackupSend ? " الإرسال (OTP) بيتحوّل لرقم تاني شغال." : " مفيش رسايل بتتبعت (ولا OTP ولا حملات)."}</div>
      {main.pairingCode ? <CodeBox s={main} label="الرقم الأساسي" /> : (
        <div className="text-sm">بيجهّز كود ربط جديد... استنى لحد 30 ثانية وهيظهر هنا. {main.seenAgoSec != null ? `(آخر إشارة من البوت من ${main.seenAgoSec} ثانية)` : "(البوت مبعتش أي إشارة)"}</div>
      )}
    </div>
  );

  const canAdd = (st.order || []).length < (st.maxSlots || 3);
  const addBox = canAdd ? (
    <div className={"rounded-xl p-3 space-y-2 " + (mainProblem ? "border-2 border-blue-500 bg-blue-50" : "border")} dir="rtl">
      <div className="text-sm font-semibold">{mainProblem ? "اربط رقم بديل دلوقتي (اكتب الرقم وهيتولد كود ربط)" : "إضافة رقم واتساب"}</div>
      <div className="text-xs text-muted-foreground">اكتب الرقم بالصيغة الدولية من غير + (مثال 2012XXXXXXXX). هيتولد له كود ربط، ومش هيبعت أي رسالة غير لما تفعّل الإرسال بنفسك. أقصى عدد أرقام متصلة معًا: {st.maxSlots || 3} (حدود ذاكرة الاستضافة المجانية).</div>
      <div className="flex gap-2">
        <input dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="2012XXXXXXXX" className="flex-1 border rounded-lg px-3 py-2 text-sm bg-background" inputMode="numeric" />
        <button disabled={!phone.trim() || busy === "add"} onClick={() => call("setBridgeSlot", { action: "add", phone }, "add").then(() => setPhone(""))} className="rounded-lg bg-primary text-primary-foreground px-4 py-2 text-sm disabled:opacity-50">{busy === "add" ? "..." : "إضافة وتوليد كود"}</button>
      </div>
    </div>
  ) : <div className="text-xs text-muted-foreground" dir="rtl">وصلت للحد الأقصى ({st.maxSlots || 3} أرقام متصلة معًا). احذف رقم عشان تضيف غيره.</div>;

  const slotBox = (bk: any, i: number) => {
    const id = bk.id;
    return (
      <div key={id} className="space-y-1">
        <div className={"rounded-xl border-2 p-4 space-y-3 " + (bk.up ? "border-emerald-300 bg-emerald-50" : bk.state === "limit" ? "border-red-300 bg-red-50" : "border-amber-400 bg-amber-50")} dir="rtl">
          <div className="flex items-center justify-between gap-2">
            <div className="font-bold text-sm">{bk.up ? "● " : ""}{label(bk, i)} {bk.up ? "متصل" : "مش متصل"}{bk.paused ? " | واقف" : ""}</div>
            <button className="text-xs underline text-red-700" disabled={busy === "rm" + id} onClick={() => { if (window.confirm("تأكيد حذف الرقم وفصل جلسته؟")) call("setBridgeSlot", { action: "remove", slot: id }, "rm" + id); }}>إزالة الرقم</button>
          </div>
          {bk.state === "limit" ? <div className="text-sm text-red-700">{bk.error || "وصلت للحد الأقصى للأرقام المتصلة"}</div> : null}
          {!bk.up && bk.pairingCode ? <CodeBox s={{ ...bk, phone: bk.configuredPhone }} label={"الرقم " + (i + 2)} /> : null}
          {(() => { const w = codeWhy(bk, nowTick); return w ? <div className={"text-sm rounded-lg p-2 border " + (w.bad ? "border-red-300 bg-red-50 text-red-800" : "border-blue-300 bg-blue-50 text-blue-900")}>{w.text}</div> : null; })()}
          {!bk.up && !bk.pairingCode && bk.state !== "limit" ? <div className="text-sm">{bk.state === "idle" ? "الكود انتهى ومحدش ربط. اضغط «كود جديد»." : "بيجهّز كود الربط... استنى لحد 30 ثانية."}</div> : null}
          {!bk.up && bk.state !== "limit" ? <button className="rounded-lg border px-3 py-1.5 text-sm bg-white" disabled={busy === "code" + id || retryAtOf(bk) > nowTick} onClick={() => call("setBridgeSlot", { action: "code", slot: id }, "code" + id)}>{busy === "code" + id ? "..." : retryAtOf(bk) > nowTick ? "كود جديد بعد " + fmtLeft(retryAtOf(bk) - nowTick) : "كود جديد"}</button> : null}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={!bk.paused} onChange={(e) => call("setBridgeSlot", { action: "pause", slot: id, value: !e.target.checked }, "pause" + id)} />
            شغال (إلغاؤه = واقف: الرقم يفضل متصل لكن مفيش أي إرسال أو رد منه)
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={!!bk.sendEnabledCfg} onChange={(e) => call("setBridgeSlot", { action: "send", slot: id, value: e.target.checked }, "send" + id)} />
            فعّل الإرسال من الرقم ده (OTP والحملات والردود). مقفول = ربط بس ومفيش أي رسالة بتتبعت.
          </label>
          {bk.up ? (
            <button className="text-xs underline" onClick={() => call("setBridgeSlot", { action: "primary", value: st.primary === id ? "main" : id }, "prim" + id)}>
              {st.primary === id ? "رجّع الأساسي الأصلي كرقم أساسي" : "اجعله الرقم الأساسي"}
            </button>
          ) : null}
        </div>
        <div className="space-y-1">{capLine(bk, id)}{bk.restrictedUntil ? null : restrictBtn(id, "الرقم " + (i + 2))}</div>
      </div>
    );
  };

  return (
    <div className="space-y-2">
      {err ? <div className="text-xs text-red-600" dir="rtl">{err}</div> : null}
      {restrictedBox}
      {mainBox}
      <div className="space-y-1">
        <label className="flex items-center gap-2 text-sm" dir="rtl">
          <input type="checkbox" checked={!main.paused} onChange={(e) => call("setBridgeSlot", { action: "pause", slot: "main", value: !e.target.checked }, "pausemain")} /> الرقم الأساسي شغال
        </label>
        {capLine(main, "main")}{main.restrictedUntil ? null : restrictBtn("main", "الرقم الأساسي")}
      </div>
      {extras.map((x: any, i: number) => slotBox(x, i))}
      {addBox}
    </div>
  );
}
