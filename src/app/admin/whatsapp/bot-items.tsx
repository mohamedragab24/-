"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Trash2, Plus, ArrowUp, ArrowDown, UserRound, RotateCcw } from "lucide-react";
import { SequenceEditor, legacyToSteps, type Step } from "./bot-extras";

export type BotItem = { id: string; title: string; description: string; showInMenu: boolean; keywords: string[]; messages: Step[]; enabled: boolean };
export type Handoff = { enabled: boolean; showInMenu: boolean; title: string; description: string };

const DEF_TEXT: Record<string, string> = {"courses": "الكورسات المتاحة على المنصة بتظهر في صفحة «الكورسات»، وكل كورس فيه السعر وعدد المحاضرات واسم المُفَهِّم.\nتقدر تشوفها من هنا: https://fahemt.online/courses\nولو عايز كورس معين اكتب اسمه وهساعدك.", "booking": "حجز محاضرة فردية:\n1) سجّل دخول واختار «إنشاء استفهام» من الصفحة الرئيسية.\n2) حدّد المادة والوقت والميزانية.\n3) أول مُفَهِّم يقبل الطلب تبدأ المحاضرة من التطبيق أو المتصفح.\nالمحاضرات الفردية بتبقى بينك وبين المُفَهِّم فقط، وبتتسجل تلقائياً.", "payment": "الدفع على المنصة:\n• محفظة داخلية تشحنها بفودافون كاش أو إنستاباي أو تحويل بنكي.\n• بعد التحويل ارفع صورة الإيصال من «المحفظة» ويتأكد الرصيد.\n• الشراء من الرصيد فوراً بدون انتظار.\nلو حصل خصم مرتين أو الدفع معلّق، اكتب «موظف» وهحوّلك للدعم.", "session": "لو فيه مشكلة في محاضرة:\n• الصوت أو الصورة واقفين: اطلع وادخل تاني، وتأكد من إذن الميكروفون والكاميرا.\n• المحاضرة مش ظاهرة: راجع «طلباتي» ولو الطلب مقبول هتلاقي المحاضرة.\n• تسجيل المحاضرة بيظهر في صفحة «تسجيلات المحاضرات» بعد انتهاء الجلسة بدقايق.\nاكتب «موظف» لو المشكلة لسه موجودة.", "account": "بخصوص حسابك:\n• تسجيل الدخول بنفس البريد أو رقم الموبايل اللي سجلت بيه.\n• نسيت كلمة السر: من صفحة الدخول اختار «نسيت كلمة المرور».\n• لتغيير رقم الموبايل أو بياناتك: من «الملف الشخصي» بعد الدخول.\nلو الحساب موقوف أو محتاج توثيق، اكتب «موظف»."};
const DEF_WORDS: Record<string, string[]> = {"human": ["موظف", "بشري", "حد يرد", "دعم", "مسؤول", "شكوى", "اشتكي", "أشتكي"], "payment": ["دفع", "فلوس", "محفظ", "رصيد", "فودافون", "انستاباي", "إنستاباي", "تحويل", "استرداد", "ريفند", "خصم", "إيصال", "ايصال"], "courses": ["كورس", "كورسات", "دورة", "دورات", "سعر", "اسعار", "أسعار", "بكام", "كام", "اشتري", "شراء", "اشترك"], "booking": ["حجز", "احجز", "محاضرة", "محاضرات", "ميعاد", "موعد", "مفهم", "مُفهم", "استفهام", "طلب"], "session": ["صوت", "فيديو", "ميك", "مايك", "كاميرا", "شاشة", "تسجيل", "مش شغال", "واقف", "تقطيع", "داخل"], "account": ["حساب", "دخول", "باسورد", "كلمة السر", "كلمة المرور", "ايميل", "إيميل", "بريد", "توثيق", "موبايل", "رقم"]};
const DEF_MENU: { id: string; title: string; description: string }[] = [{"id": "courses", "title": "الكورسات والأسعار", "description": "الكورسات المتاحة وطريقة الشراء"}, {"id": "booking", "title": "حجز محاضرة", "description": "محاضرة فردية مع مُفَهِّم خطوة بخطوة"}, {"id": "payment", "title": "الدفع والمحفظة", "description": "الشحن، الإيصال، والخصم المعلّق"}, {"id": "session", "title": "مشكلة في محاضرة", "description": "الصوت، الصورة، أو التسجيل"}, {"id": "account", "title": "حسابي", "description": "الدخول، كلمة السر، البيانات"}, {"id": "human", "title": "التحدث مع موظف", "description": "تحويل المحادثة لفريق الدعم"}];
export const DEF_HANDOFF: Handoff = { enabled: true, showInMenu: true, title: "التحدث مع موظف", description: "تحويل المحادثة لفريق الدعم" };

export const parseKeywords = (raw: string): string[] =>
  Array.from(new Set(raw.split(/[\n,،;؛|]+/).map((k) => k.trim()).filter(Boolean)));

/** العناصر الجاهزة (قابلة للتعديل والحذف) */
export function defaultItems(texts?: Record<string, string>): BotItem[] {
  return DEF_MENU.filter((m) => m.id !== "human").map((m) => ({
    id: m.id, title: m.title, description: m.description, showInMenu: true, enabled: true,
    keywords: [...(DEF_WORDS[m.id] || [])],
    messages: [{ text: (texts && texts[m.id]) || DEF_TEXT[m.id] || "", imageUrl: "" }],
  }));
}
export const defaultHandoffKeywords = (): string[] => [...(DEF_WORDS.human || [])];

const stepsFrom = (x: any): Step[] =>
  Array.isArray(x?.messages) && x.messages.length
    ? x.messages.map((s: any) => ({ text: String(s?.text || ""), imageUrl: String(s?.imageUrl || "") }))
    : legacyToSteps(x?.answer, x?.imageUrl);

/** يبني الحالة من الإعدادات المحفوظة (الجديدة أو يهاجر القديمة: القائمة + الأسئلة + كلمات التحويل) */
export function loadItems(settings: any): { items: BotItem[]; handoff: Handoff; handoffKw: string[] } {
  const texts = (settings && settings.texts) || {};
  if (settings && Array.isArray(settings.botItems)) {
    const h = settings.handoff || {};
    return {
      items: settings.botItems.map((m: any, i: number) => ({
        id: String(m?.id || `item_${i}`), title: String(m?.title || ""), description: String(m?.description || ""),
        showInMenu: m?.showInMenu === true, enabled: m?.enabled !== false,
        keywords: Array.isArray(m?.keywords) ? m.keywords.map(String) : [], messages: stepsFrom(m),
      })),
      handoff: { enabled: h.enabled !== false, showInMenu: h.showInMenu !== false, title: String(h.title || DEF_HANDOFF.title), description: String(h.description || DEF_HANDOFF.description) },
      handoffKw: Array.isArray(settings.handoffKeywords) ? settings.handoffKeywords.map(String) : [],
    };
  }
  // ---- هجرة من الشكل القديم
  const rawMenu: any[] = settings && Array.isArray(settings.menuItems) ? settings.menuItems : [];
  const defs = defaultItems(texts);
  const items: BotItem[] = [];
  const used = new Set<string>();
  for (const m of rawMenu) {
    if (!m || String(m.id) === "human") continue;
    const id = String(m.id);
    const def = defs.find((d) => d.id === id);
    const msgs = stepsFrom(m);
    items.push({
      id, title: String(m.title || def?.title || ""), description: String(m.description || ""),
      showInMenu: m.enabled !== false, enabled: true,
      keywords: def ? [...def.keywords] : [],
      messages: msgs.length ? msgs : def ? def.messages : [],
    });
    used.add(id);
  }
  for (const d of defs) if (!used.has(d.id)) items.push({ ...d, showInMenu: !rawMenu.length });
  const faqs: any[] = settings && Array.isArray(settings.faqs) ? settings.faqs : [];
  faqs.forEach((f, i) => {
    const q = String(f?.question || "").trim();
    if (!q) return;
    const answers = Array.isArray(f.answers) && f.answers.length ? f.answers : f.answer ? [f.answer] : [];
    const msgs = Array.isArray(f.messages) && f.messages.length ? stepsFrom(f) : answers.map((a: any, k: number) => ({ text: String(a), imageUrl: k === 0 ? String(f.imageUrl || "") : "" }));
    const words = q.toLowerCase().split(/[\s,،\/|]+/).filter((w) => w.length >= 3);
    items.push({ id: String(f.id || `faq_${i}_${Date.now()}`), title: q.slice(0, 24), description: "", showInMenu: false, enabled: true, keywords: Array.from(new Set([q.toLowerCase(), ...words])), messages: msgs });
  });
  const hm = rawMenu.find((m) => m && String(m.id) === "human");
  const handoff: Handoff = { ...DEF_HANDOFF, ...(hm ? { showInMenu: hm.enabled !== false, title: String(hm.title || DEF_HANDOFF.title), description: String(hm.description || "") } : {}) };
  const kw = Array.from(new Set([...defaultHandoffKeywords(), ...((settings && Array.isArray(settings.handoffKeywords)) ? settings.handoffKeywords.map(String) : [])]));
  return { items, handoff, handoffKw: kw };
}

/** كلمات/جمل مفتاحية: سطر لكل واحدة أو مفصولة بفاصلة */
export function KeywordsField({ value, onChange, placeholder }: { value: string[]; onChange: (k: string[]) => void; placeholder?: string }) {
  const [raw, setRaw] = useState(value.join("\n"));
  return (
    <div className="space-y-1">
      <Textarea value={raw} rows={3} placeholder={placeholder || "اكتب كلمة أو جملة في كل سطر (أو افصل بفاصلة)"} className="rounded-lg text-sm"
        onChange={(e) => { setRaw(e.target.value); onChange(parseKeywords(e.target.value)); }} />
      {value.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {value.map((k) => <span key={k} className="rounded-full bg-sky-100 text-sky-800 px-2 py-0.5 text-[11px] font-bold">{k}</span>)}
        </div>
      )}
    </div>
  );
}

const newItem = (): BotItem => ({ id: `item_${Date.now()}`, title: "", description: "", showInMenu: false, enabled: true, keywords: [], messages: [{ text: "", imageUrl: "" }] });

export function BotItemsEditor({ items, setItems, handoff, setHandoff, handoffKw, setHandoffKw, onReset }: {
  items: BotItem[]; setItems: (f: (l: BotItem[]) => BotItem[]) => void;
  handoff: Handoff; setHandoff: (h: Handoff) => void;
  handoffKw: string[]; setHandoffKw: (k: string[]) => void; onReset: () => void;
}) {
  const [rev, setRev] = useState(0);
  const upd = (i: number, patch: Partial<BotItem>) => setItems((l) => l.map((x, idx) => (idx === i ? { ...x, ...patch } : x)));
  const move = (i: number, d: number) => setItems((l) => { const j = i + d; if (j < 0 || j >= l.length) return l; const c = [...l]; [c[i], c[j]] = [c[j], c[i]]; return c; });
  const inMenu = items.filter((m) => m.showInMenu).length + (handoff.enabled && handoff.showInMenu ? 1 : 0);
  return (
    <div className="space-y-3" key={rev}>
      <p className="text-xs text-muted-foreground leading-6">
        كل عنصر عبارة عن: عنوان + رسايل الرد + كلمات مفتاحية. لو فعّلت «يظهر في القائمة الرئيسية» بيظهر كخيار للعميل (أقصى ١٠ خيارات)، ولو لأ بيتفعّل بالكلمات المفتاحية بس لما العميل يكتبها.
        لو رسالة العميل فيها أكتر من كلمة مفتاحية من عناصر مختلفة، البوت بيختار العنصر صاحب أطول كلمة أو جملة متطابقة.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" className="gap-2" onClick={() => setItems((l) => [newItem(), ...l])}><Plus size={16} /> إضافة عنصر جديد</Button>
        <Button type="button" variant="ghost" className="gap-1" onClick={() => { if (window.confirm("هترجّع العناصر الجاهزة (الكورسات، الحجز، الدفع...) وهتمسح العناصر اللي ضفتها. متأكد؟")) { onReset(); setRev((r) => r + 1); } }}><RotateCcw size={14} /> رجوع للافتراضي</Button>
        <span className={`text-xs font-bold ${inMenu > 10 ? "text-red-600" : "text-muted-foreground"}`}>في القائمة الرئيسية: {inMenu} / 10</span>
      </div>

      {/* خيار التحدث مع موظف */}
      <div className="border-2 border-amber-300 rounded-2xl p-3 space-y-2 bg-amber-50/50">
        <div className="flex items-center gap-2 font-black text-sm"><UserRound size={16} /> التحدث مع موظف (تحويل لخدمة العملاء)</div>
        <div className="flex flex-wrap items-center gap-4 text-xs font-bold">
          <label className="flex items-center gap-2"><Switch checked={handoff.enabled} onCheckedChange={(v) => setHandoff({ ...handoff, enabled: v })} /> مفعّل (التحويل شغال)</label>
          <label className="flex items-center gap-2"><Switch checked={handoff.showInMenu} onCheckedChange={(v) => setHandoff({ ...handoff, showInMenu: v })} /> يظهر في القائمة الرئيسية</label>
        </div>
        {handoff.showInMenu && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            <Input value={handoff.title} maxLength={24} onChange={(e) => setHandoff({ ...handoff, title: e.target.value })} placeholder="عنوان الخيار (حتى ٢٤ حرف)" className="rounded-lg font-bold" />
            <Input value={handoff.description} maxLength={72} onChange={(e) => setHandoff({ ...handoff, description: e.target.value })} placeholder="وصف قصير (اختياري)" className="rounded-lg text-sm" />
          </div>
        )}
        <label className="text-xs font-bold block">كلمات وجمل التحويل (أي رسالة فيها واحدة منها = تحويل فوري لموظف). نص رد التحويل بيتعدل من «نصوص الردود» فوق.</label>
        <KeywordsField value={handoffKw} onChange={setHandoffKw} placeholder="سطر لكل كلمة أو جملة: موظف، حد يرد، عايز اكلم حد" />
      </div>

      {items.map((m, i) => (
        <div key={m.id} className="border-2 rounded-2xl p-3 space-y-2 bg-white">
          <div className="flex gap-2 items-center">
            <Input value={m.title} maxLength={60} onChange={(e) => upd(i, { title: e.target.value })} placeholder="عنوان العنصر" className="rounded-lg font-bold" />
            <Button type="button" variant="ghost" size="icon" onClick={() => move(i, -1)}><ArrowUp size={16} /></Button>
            <Button type="button" variant="ghost" size="icon" onClick={() => move(i, 1)}><ArrowDown size={16} /></Button>
            <Button type="button" variant="ghost" size="icon" title="حذف العنصر" onClick={() => { if (window.confirm(`حذف «${m.title || "العنصر"}»؟`)) setItems((l) => l.filter((_, idx) => idx !== i)); }}>
              <Trash2 size={16} className="text-red-500" />
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs font-bold">
            <label className="flex items-center gap-2"><Switch checked={m.showInMenu} onCheckedChange={(v) => upd(i, { showInMenu: v })} /> يظهر في القائمة الرئيسية</label>
          </div>
          {m.showInMenu && (
            <Input value={m.description} maxLength={72} onChange={(e) => upd(i, { description: e.target.value })} placeholder="وصف قصير يظهر تحت العنوان في القائمة (اختياري)" className="rounded-lg text-sm" />
          )}
          <label className="text-xs font-bold block">كلمات وجمل مفتاحية (سطر لكل واحدة) {m.showInMenu ? "(اختيارية لأنه في القائمة)" : "(لازم، وإلا مش هيتفعّل)"}</label>
          <KeywordsField value={m.keywords} onChange={(keywords) => upd(i, { keywords })} />
          <label className="text-xs font-bold block">رسايل الرد (بتتبعت ورا بعض بالترتيب)</label>
          <SequenceEditor steps={m.messages} onChange={(messages) => upd(i, { messages })} placeholder="نص الرسالة" />
          {m.messages.every((x) => !x.text.trim() && !x.imageUrl) && <p className="text-xs font-bold text-red-600">من غير رسايل العنصر ده مش هيرد على حاجة.</p>}
          {!m.showInMenu && m.keywords.length === 0 && <p className="text-xs font-bold text-red-600">مش في القائمة ومفيش كلمات مفتاحية: مفيش حاجة هتفعّله.</p>}
        </div>
      ))}
      <Button type="button" variant="outline" className="gap-2" onClick={() => setItems((l) => [...l, newItem()])}><Plus size={16} /> إضافة عنصر جديد</Button>
    </div>
  );
}
