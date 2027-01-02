"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  collection,
  query,
  orderBy,
  limit,
  onSnapshot,
  doc,
  updateDoc,
  setDoc,
} from "firebase/firestore";
import { useUser, useFirestore, useCollection, useMemoFirebase, useDoc } from "@/firebase";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useToast } from "@/hooks/use-toast";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import dynamic from "next/dynamic";
const CampaignsTab = dynamic(() => import("./campaigns-tab"), { ssr: false, loading: () => <div className="p-6 text-sm text-muted-foreground" dir="rtl">بيحمّل الحملات...</div> });
const ProfileCard = dynamic(() => import("./profile-card"), { ssr: false });
const SmartBot = dynamic(() => import("./smart-bot"), { ssr: false });
const BridgeStatusCard = dynamic(() => import("./bridge-status"), { ssr: false });
import { ImageField, MAX_STEPS } from "./bot-extras";
import { BotItemsEditor, loadItems, defaultItems, defaultHandoffKeywords, DEF_HANDOFF, type BotItem, type Handoff } from "./bot-items";
import {
  MessageCircle, Send, Search, Bot, UserRound, Loader2, Copy, CheckCircle2,
  Phone, Clock, Settings2, BookOpen, RefreshCw, ExternalLink, Plus, Trash2, ShieldAlert, Star,
} from "lucide-react";

/**
 * بوت واتساب — إدارة محادثات الطلبة والمفهمين على واتساب.
 * المصدر: whatsappConversations (يكتبها webhook ميتا على السيرفر)
 * الإرسال: /api/whatsapp/send (يتحقق من صلاحية الأدمن على السيرفر)
 */

const ENV_VARS = [
  { key: "WHATSAPP_ACCESS_TOKEN", label: "توكن الوصول الدائم (System User Token)", note: "من Meta App → WhatsApp → API Setup، وخليه Permanent من Business Settings." },
  { key: "WHATSAPP_PHONE_NUMBER_ID", label: "معرّف رقم الواتساب (Phone number ID)", note: "رقم طويل بيظهر في API Setup جنب الرقم، مش رقم التليفون نفسه." },
  { key: "WHATSAPP_BUSINESS_ACCOUNT_ID", label: "معرّف حساب واتساب للأعمال (WABA ID)", note: "مطلوب لتفعيل الاشتراك في الـ webhook." },
  { key: "WHATSAPP_VERIFY_TOKEN", label: "كلمة تحقق الـ webhook (أي نص تختاره)", note: "هتكتبها بنفسك في ميتا وفي Vercel. بتفتح بيها /api/whatsapp/setup." },
  { key: "WHATSAPP_APP_SECRET", label: "App Secret", note: "من Meta App → Settings → Basic. بيتحقق من توقيع كل رسالة واردة." },
];

const DEFAULT_TEXTS: Record<string, string> = {
  welcome: "أهلاً بيك في فهمت 👋\nأنا المساعد الآلي، أقدر أساعدك في الكورسات، حجز محاضرة مع مُفَهِّم، الدفع والمحفظة، والمشاكل التقنية.",
  courses: "",
  booking: "",
  payment: "",
  session: "",
  account: "",
  fallback: "",
  handoff: "",
};

const TEXT_LABELS: Record<string, string> = {
  welcome: "رسالة الترحيب",
  fallback: "رد لما البوت ميفهمش",
  handoff: "رد التحويل لموظف",
};

function millis(ts: any): number {
  if (!ts) return 0;
  if (typeof ts === "string") return new Date(ts).getTime();
  if (typeof ts?.toMillis === "function") return ts.toMillis();
  if (typeof ts?.seconds === "number") return ts.seconds * 1000;
  return 0;
}

function starsText(value: any) {
  const n = Math.max(0, Math.min(5, Math.round(Number(value) || 0)));
  return `${"★".repeat(n)}${"☆".repeat(5 - n)}`;
}

function timeAgo(ms: number) {
  if (!ms) return "";
  const diff = Date.now() - ms;
  const m = Math.floor(diff / 60000);
  if (m < 1) return "الآن";
  if (m < 60) return `منذ ${m} دقيقة`;
  const h = Math.floor(m / 60);
  if (h < 24) return `منذ ${h} ساعة`;
  return `منذ ${Math.floor(h / 24)} يوم`;
}

function CopyBtn({ value }: { value: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-8 rounded-lg gap-1"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {}
      }}
    >
      {done ? <CheckCircle2 size={14} className="text-emerald-600" /> : <Copy size={14} />}
      {done ? "تم" : "نسخ"}
    </Button>
  );
}

export default function AdminWhatsApp() {
  const { user } = useUser();
  const firestore = useFirestore();
  const { toast } = useToast();

  const [tab, setTab] = useState("chats");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "human" | "bot" | "closed">("all");
  const [setupKey, setSetupKey] = useState("");
  const [setupResult, setSetupResult] = useState<any>(null);
  const [checking, setChecking] = useState(false);
  const [otpPhone, setOtpPhone] = useState("");
  const [otpBusy, setOtpBusy] = useState(false);
  // إغلاق المحادثة وتقييمها
  const [closeOpen, setCloseOpen] = useState(false);
  const [closeMode, setCloseMode] = useState(true);
  const [closeStars, setCloseStars] = useState(0);
  const [closeNote, setCloseNote] = useState("");
  const [closeAsk, setCloseAsk] = useState(true);
  const [closing, setClosing] = useState(false);
  const [otpResult, setOtpResult] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  // مستمع المحادثات: بيستنى تسجيل دخول الأدمن، وبيعرض الخطأ بوضوح، وبيجرب استعلام بديل لو الأساسي فشل أو رجع فاضي
  const [conversations, setConversations] = useState<any[] | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [convError, setConvError] = useState<string | null>(null);
  const [convRetry, setConvRetry] = useState(0);
  useEffect(() => {
    if (!firestore || tab !== "chats") return;
    if (!user) { setIsLoading(true); return; }
    setIsLoading(true); setConvError(null);
    let alive = true;
    let unsub: (() => void) | null = null;
    let fell = false;
    const col = collection(firestore, "whatsappConversations");
    const toList = (snap: any) => { const out: any[] = []; snap.forEach((d: any) => out.push({ ...d.data(), id: d.id })); return out; };
    const sortList = (l: any[]) => l.sort((a, b) => millis(b.lastMessageAt || b.updatedAt || b.lastInboundAt) - millis(a.lastMessageAt || a.updatedAt || a.lastInboundAt));
    const errMsg = (e: any) => (e?.code === "permission-denied" ? "مفيش صلاحية لقراءة المحادثات (permission-denied). تأكد إنك داخل بحساب الأدمن." : `تعذر تحميل المحادثات (${e?.code || "خطأ"}): ${String(e?.message || "").slice(0, 160)}`);
    const startFallback = () => {
      if (fell || !alive) return;
      fell = true;
      if (unsub) unsub();
      unsub = onSnapshot(query(col, limit(200)), (snap) => {
        if (!alive) return;
        setConversations(sortList(toList(snap)).slice(0, 100)); setConvError(null); setIsLoading(false);
      }, (e) => { if (!alive) return; setConvError(errMsg(e)); setConversations([]); setIsLoading(false); });
    };
    const guard = setTimeout(() => { if (alive && !fell) startFallback(); }, 8000);
    unsub = onSnapshot(query(col, orderBy("lastMessageAt", "desc"), limit(60)), (snap) => {
      if (!alive || fell) return;
      clearTimeout(guard);
      const l = toList(snap);
      if (!l.length) { startFallback(); return; }
      setConversations(l); setConvError(null); setIsLoading(false);
    }, (e) => {
      if (!alive || fell) return;
      clearTimeout(guard);
      if (e?.code === "permission-denied") { setConvError(errMsg(e)); setConversations([]); setIsLoading(false); return; }
      startFallback();
    });
    return () => { alive = false; clearTimeout(guard); if (unsub) unsub(); };
  }, [firestore, tab === "chats", user?.uid, convRetry]);

  const msgsQuery = useMemoFirebase(
    () =>
      firestore && selectedId
        ? query(collection(firestore, "whatsappConversations", selectedId, "messages"), orderBy("createdAt", "asc"), limit(300))
        : null,
    [firestore, selectedId]
  );
  const { data: messages } = useCollection(msgsQuery);

  const settingsRef = useMemoFirebase(
    () => (firestore ? doc(firestore, "settings", "whatsappBot") : null),
    [firestore]
  );
  const { data: settings } = useDoc(settingsRef);

  const [texts, setTexts] = useState<Record<string, string>>(DEFAULT_TEXTS);
  const [botItems, setBotItems] = useState<BotItem[]>(() => defaultItems());
  const [handoff, setHandoff] = useState<Handoff>({ ...DEF_HANDOFF });
  const [handoffKw, setHandoffKw] = useState<string[]>(() => defaultHandoffKeywords());
  const [replyImage, setReplyImage] = useState("");
  const [botOn, setBotOn] = useState(true);
  const [requireOtpOnSignup, setRequireOtpOnSignup] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  useEffect(() => {
    if (!settings) return;
    setTexts({ ...DEFAULT_TEXTS, ...((settings as any).texts || {}) });
    const li = loadItems(settings);
    setBotItems(li.items); setHandoff(li.handoff); setHandoffKw(li.handoffKw);
    setBotOn((settings as any).enabled !== false);
    setRequireOtpOnSignup((settings as any).requireOtpOnSignup === true);
  }, [settings]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages?.length, selectedId]);

  const selected = useMemo(
    () => (conversations || []).find((c: any) => c.id === selectedId) || null,
    [conversations, selectedId]
  );

  const rows = useMemo(() => {
    const list = (conversations || []) as any[];
    return list.filter((c) => {
      const closed = c.status === "closed";
      if (filter === "human" && c.status !== "human") return false;
      if (filter === "bot" && (c.status === "human" || closed)) return false;
      if (filter === "closed" && !closed) return false;
      if (!search.trim()) return true;
      const q = search.trim().toLowerCase();
      return String(c.name || "").toLowerCase().includes(q) || String(c.waId || "").includes(q) || String(c.lastMessage || "").toLowerCase().includes(q);
    });
  }, [conversations, filter, search]);

  const stats = useMemo(() => {
    const list = (conversations || []) as any[];
    return {
      total: list.length,
      human: list.filter((c) => c.status === "human").length,
      closed: list.filter((c) => c.status === "closed").length,
      today: list.filter((c) => millis(c.lastInboundAt) > Date.now() - 86400000).length,
    };
  }, [conversations]);

  const token = async () => (user ? user.getIdToken() : null);

  const handleSend = async () => {
    if (!selectedId || (!reply.trim() && !replyImage)) return;
    setSending(true);
    try {
      const idToken = await token();
      const res = await fetch("/api/whatsapp/send", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ waId: selectedId, text: reply, imageUrl: replyImage }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast({ variant: "destructive", title: "لم يتم الإرسال", description: json?.message || json?.error || "خطأ غير معروف" });
        return;
      }
      setReply("");
      setReplyImage("");
    } catch (e: any) {
      toast({ variant: "destructive", title: "لم يتم الإرسال", description: String(e?.message || e) });
    } finally {
      setSending(false);
    }
  };

  const toggleBot = async (waId: string, enable: boolean) => {
    if (!firestore) return;
    await updateDoc(doc(firestore, "whatsappConversations", waId), {
      botEnabled: enable,
      status: enable ? "bot" : "human",
      handoff: !enable,
      unread: 0,
    });
    toast({ title: enable ? "البوت شغال في المحادثة" : "البوت متوقف — الرد يدوي" });
  };

  /** فتح نافذة الإغلاق/التقييم. closeIt=false يعني تسجيل تقييم بس من غير تغيير الحالة. */
  const openCloseDialog = (closeIt: boolean) => {
    const r = (selected as any)?.rating || {};
    setCloseMode(closeIt);
    setCloseStars(Number(r.stars || 0));
    setCloseNote(String(r.note || ""));
    setCloseAsk(true);
    setCloseOpen(true);
  };

  const submitClose = async () => {
    if (!selectedId) return;
    if (closeStars === 0 && !closeNote.trim()) {
      toast({ variant: "destructive", title: "التقييم ناقص", description: "اختار عدد النجوم (١ لـ ٥) أو اكتب ملاحظة قبل الحفظ." });
      return;
    }
    setClosing(true);
    try {
      const idToken = await token();
      const res = await fetch("/api/whatsapp/close", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ waId: selectedId, stars: closeStars, note: closeNote, askCustomer: closeMode && closeAsk, close: closeMode }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast({ variant: "destructive", title: "لم يتم الحفظ", description: json?.message || json?.error || "خطأ غير معروف" });
        return;
      }
      const base = closeMode ? "المحادثة اتقفلت والتقييم اتسجل" : "التقييم اتسجل";
      if (json?.askError) {
        toast({ title: base, description: `بس طلب التقييم من العميل ما اتبعتش: ${json.askError}` });
      } else {
        toast({ title: base, description: json?.asked ? "وبعتنا للعميل طلب تقييم على واتساب." : undefined });
      }
      setCloseOpen(false);
    } catch (e: any) {
      toast({ variant: "destructive", title: "لم يتم الحفظ", description: String(e?.message || e) });
    } finally {
      setClosing(false);
    }
  };

  const saveSettings = async () => {
    if (!firestore) return;
    const badMenu = botItems.find((m) => m.showInMenu && !m.title.trim());
    if (badMenu) { toast({ variant: "destructive", title: "عنصر في القائمة من غير عنوان", description: "اكتب عنوان لكل عنصر ظاهر في القائمة أو اقفل «يظهر في القائمة»." }); return; }
    const menuCount = botItems.filter((m) => m.showInMenu).length + (handoff.enabled && handoff.showInMenu ? 1 : 0);
    if (menuCount > 10) { toast({ variant: "destructive", title: "القائمة فيها أكتر من ١٠ خيارات", description: "واتساب بيسمح بـ ١٠ بس. اقفل «يظهر في القائمة» لبعضها." }); return; }
    setSavingSettings(true);
    try {
      await setDoc(
        doc(firestore, "settings", "whatsappBot"),
        {
          enabled: botOn,
          requireOtpOnSignup,
          texts,
          botItems: botItems
            .filter((m) => m.title.trim() || m.keywords.length)
            .map((m) => ({
              id: m.id,
              title: m.title.trim().slice(0, 60),
              description: m.description.trim().slice(0, 72),
              showInMenu: m.showInMenu,
              enabled: true,
              keywords: m.keywords.map((k) => k.trim()).filter(Boolean).slice(0, 60),
              messages: (m.messages || []).map((x) => ({ text: x.text.trim(), imageUrl: x.imageUrl || "" })).filter((x) => x.text || x.imageUrl).slice(0, MAX_STEPS),
            })),
          handoff: { enabled: handoff.enabled, showInMenu: handoff.showInMenu, title: handoff.title.trim() || DEF_HANDOFF.title, description: handoff.description.trim() },
          handoffKeywords: handoffKw.map((k) => k.trim()).filter(Boolean).slice(0, 60),
          updatedAt: new Date().toISOString(),
          updatedBy: user?.uid || null,
        },
        { merge: true }
      );
      toast({ title: "تم حفظ إعدادات البوت" });
    } catch (e: any) {
      toast({ variant: "destructive", title: "فشل الحفظ", description: String(e?.message || e) });
    } finally {
      setSavingSettings(false);
    }
  };

  const runSetupCheck = async () => {
    if (!setupKey.trim()) return;
    setChecking(true);
    try {
      const res = await fetch(`/api/whatsapp/setup?key=${encodeURIComponent(setupKey.trim())}&subscribe=1`);
      const json = await res.json();
      setSetupResult(json);
    } catch (e: any) {
      setSetupResult({ ok: false, error: String(e?.message || e) });
    } finally {
      setChecking(false);
    }
  };

  const webhookUrl = typeof window !== "undefined" ? `${window.location.origin}/api/whatsapp/webhook` : "https://fahemt.online/api/whatsapp/webhook";

  return (
    <div className="p-6 space-y-6" dir="rtl">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-3xl font-black flex items-center gap-3">
            <MessageCircle className="text-emerald-600" /> بوت واتساب
          </h1>
          <p className="text-muted-foreground text-sm mt-1">
            الطلبة والمفهمين يكتبوا على واتساب المنصة، والبوت يرد على الأسئلة الشائعة ويحوّللك المحادثة لما يحتاج موظف.
          </p>
        </div>
        <div className="flex gap-3">
          <Badge className="bg-emerald-600 h-8 px-3">محادثات: {stats.total}</Badge>
          <Badge className="bg-orange-500 h-8 px-3">تحتاج موظف: {stats.human}</Badge>
          <Badge className="bg-zinc-600 h-8 px-3">مقفولة: {stats.closed}</Badge>
          <Badge className="bg-blue-600 h-8 px-3">آخر ٢٤ ساعة: {stats.today}</Badge>
        </div>
      </div>

      <BridgeStatusCard />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="rounded-xl">
          <TabsTrigger value="chats" className="gap-2"><MessageCircle size={16} /> المحادثات</TabsTrigger>
          <TabsTrigger value="settings" className="gap-2"><Settings2 size={16} /> إعدادات البوت</TabsTrigger>
          <TabsTrigger value="campaigns" className="gap-2"><Send size={16} /> الحملات</TabsTrigger>
          <TabsTrigger value="otp" className="gap-2"><ShieldAlert size={16} /> كود التحقق OTP</TabsTrigger>
          <TabsTrigger value="setup" className="gap-2"><BookOpen size={16} /> طريقة الربط</TabsTrigger>
        </TabsList>

        {/* ================= المحادثات ================= */}
        <TabsContent value="chats" className="mt-4">
          <div className="grid grid-cols-1 lg:grid-cols-[360px_1fr] gap-4">
            <Card className="rounded-2xl overflow-hidden">
              <div className="p-3 border-b space-y-2">
                <div className="relative">
                  <Search size={16} className="absolute right-3 top-3 text-muted-foreground" />
                  <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="ابحث بالاسم أو الرقم" className="pr-9 rounded-xl" />
                </div>
                <div className="flex gap-2">
                  {[
                    { id: "all", label: "الكل" },
                    { id: "human", label: "تحتاج موظف" },
                    { id: "bot", label: "البوت" },
                    { id: "closed", label: "مقفولة" },
                  ].map((f) => (
                    <Button
                      key={f.id}
                      size="sm"
                      variant={filter === (f.id as any) ? "default" : "outline"}
                      className="rounded-lg text-xs"
                      onClick={() => setFilter(f.id as any)}
                    >
                      {f.label}
                    </Button>
                  ))}
                </div>
              </div>
              <ScrollArea className="h-[560px]">
                {isLoading && (
                  <div className="p-3 space-y-3">
                    <div className="text-center text-xs text-muted-foreground">بيحمّل المحادثات...</div>
                    {[0, 1, 2, 3, 4].map((i) => (<div key={i} className="flex gap-3 items-center animate-pulse"><div className="h-10 w-10 rounded-full bg-muted" /><div className="flex-1 space-y-2"><div className="h-3 w-1/2 rounded bg-muted" /><div className="h-3 w-3/4 rounded bg-muted" /></div></div>))}
                  </div>
                )}
                {!isLoading && convError && (
                  <div className="p-6 text-center text-sm space-y-3">
                    <div className="font-bold text-red-600">{convError}</div>
                    <Button size="sm" variant="outline" onClick={() => setConvRetry((n) => n + 1)}>إعادة المحاولة</Button>
                  </div>
                )}
                {!isLoading && !convError && !rows.length && (
                  <div className="p-8 text-center text-sm text-muted-foreground">
                    مفيش محادثات لسه. أول ما حد يبعت رسالة على رقم واتساب المنصة هتظهر هنا.
                  </div>
                )}
                {rows.map((c: any) => (
                  <button
                    key={c.id}
                    onClick={() => setSelectedId(c.id)}
                    className={`w-full text-right p-3 border-b hover:bg-zinc-50 transition ${selectedId === c.id ? "bg-emerald-50/70" : ""}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-sm truncate">{c.name || c.waId}</span>
                      <span className="text-[10px] text-muted-foreground shrink-0">{timeAgo(millis(c.lastMessageAt))}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2 mt-1">
                      <span className="text-xs text-muted-foreground truncate">{c.lastMessage || "—"}</span>
                      <div className="flex items-center gap-1 shrink-0">
                        {c.channel === "web" && (
                          <Badge variant="outline" className="text-[9px] h-4 border-emerald-300 text-emerald-700">واتساب غير رسمي</Badge>
                        )}
                        {c.status === "human" && <Badge className="bg-orange-500 text-[9px] h-4">موظف</Badge>}
                        {c.status === "closed" && <Badge className="bg-zinc-500 text-[9px] h-4">مقفولة</Badge>}
                        {Number(c.rating?.stars || 0) > 0 && <span className="text-[10px] text-yellow-500 tracking-tight">{starsText(c.rating.stars)}</span>}
                        {Number(c.unread || 0) > 0 && <Badge className="bg-red-500 text-[9px] h-4">{c.unread}</Badge>}
                      </div>
                    </div>
                  </button>
                ))}
              </ScrollArea>
            </Card>

            <Card className="rounded-2xl flex flex-col overflow-hidden">
              {!selected ? (
                <div className="flex-1 flex flex-col items-center justify-center text-muted-foreground p-10 text-center gap-3">
                  <MessageCircle size={48} className="opacity-30" />
                  <p className="font-bold">اختار محادثة من القائمة</p>
                  <p className="text-xs">هتشوف كل الرسائل وتقدر ترد أو تسلّم البوت تاني.</p>
                </div>
              ) : (
                <>
                  <div className="p-4 border-b flex items-center justify-between gap-3 flex-wrap">
                    <div>
                      <div className="font-black flex items-center gap-2 flex-wrap">
                        {selected.name || selected.waId}
                        {selected.userUid ? <Badge className="bg-blue-600 text-[10px]">حساب منصة</Badge> : <Badge variant="outline" className="text-[10px]">رقم غير مسجّل</Badge>}
                        {selected.status === "closed" && <Badge className="bg-zinc-500 text-[10px]">مقفولة</Badge>}
                      </div>
                      <div className="text-xs text-muted-foreground flex items-center gap-3 mt-1" dir="ltr">
                        <span className="flex items-center gap-1"><Phone size={12} /> +{selected.waId}</span>
                        <span className="flex items-center gap-1"><Clock size={12} /> {timeAgo(millis(selected.lastInboundAt))}</span>
                      </div>
                      {Number(selected.rating?.stars || 0) > 0 && (
                        <div className="text-xs flex items-center gap-1 mt-1">
                          <span className="text-yellow-500 tracking-tight">{starsText(selected.rating.stars)}</span>
                          <span className="text-muted-foreground">
                            تقييم {selected.rating.by === "customer" ? "العميل" : "الموظف"}{selected.rating.byName ? ` (${selected.rating.byName})` : ""}
                          </span>
                        </div>
                      )}
                      {selected.rating?.note && <div className="text-xs text-muted-foreground mt-1">«{selected.rating.note}»</div>}
                    </div>
                    <div className="flex items-center gap-3 flex-wrap">
                      <span className="text-xs font-bold">{selected.botEnabled === false ? "الرد يدوي" : "البوت شغال"}</span>
                      <Switch
                        checked={selected.botEnabled !== false}
                        onCheckedChange={(v) => toggleBot(selected.id, v)}
                      />
                      {selected.status === "closed" ? (
                        <Button size="sm" variant="outline" className="rounded-xl gap-1" onClick={() => openCloseDialog(false)}>
                          <Star size={14} /> إضافة تقييم
                        </Button>
                      ) : (
                        <Button size="sm" variant="outline" className="rounded-xl gap-1 border-orange-500 text-orange-600 hover:bg-orange-50" onClick={() => openCloseDialog(true)}>
                          <CheckCircle2 size={14} /> إغلاق المحادثة
                        </Button>
                      )}
                    </div>
                  </div>

                  <ScrollArea className="flex-1 h-[430px] p-4 bg-zinc-50">
                    <div className="space-y-2 p-2">
                      {(messages || []).map((m: any) => {
                        if (m.by === "system" || m.type === "system") {
                          return (
                            <div key={m.id} className="flex justify-center py-1">
                              <span className="text-[11px] bg-zinc-200 text-zinc-700 rounded-full px-3 py-1 text-center">{m.text}</span>
                            </div>
                          );
                        }
                        const out = m.direction === "out";
                        return (
                          <div key={m.id} className={`flex ${out ? "justify-start" : "justify-end"}`}>
                            <div className={`max-w-[75%] rounded-2xl px-3 py-2 text-sm whitespace-pre-wrap ${out ? "bg-emerald-600 text-white" : "bg-white border"}`}>
                              {m.imageUrl && <img src={m.imageUrl} alt="" className="rounded-lg mb-1 max-h-48" />}
                              {m.text || (m.imageUrl ? "" : `[${m.type}]`)}
                              <div className={`text-[10px] mt-1 flex items-center gap-2 ${out ? "text-emerald-100" : "text-muted-foreground"}`}>
                                {out && (m.by === "human" ? <UserRound size={10} /> : <Bot size={10} />)}
                                <span>{m.by === "human" ? "موظف" : out ? "بوت" : "العميل"}</span>
                                <span>{new Date(millis(m.createdAt) || Date.now()).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" })}</span>
                                {out && m.status && <span>· {m.status === "read" ? "تم القراءة" : m.status === "delivered" ? "تم التسليم" : m.status === "failed" ? "فشل" : "تم الإرسال"}</span>}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                      <div ref={endRef} />
                    </div>
                  </ScrollArea>

                  <div className="p-3 border-t bg-white space-y-2">
                    <div className="flex gap-2">
                      <Textarea
                        value={reply}
                        onChange={(e) => setReply(e.target.value)}
                        placeholder="اكتب ردك للعميل... (لو عدّت ٢٤ ساعة من آخر رسالة له، ميتا مش هتسمح بالإرسال)"
                        className="rounded-xl min-h-[64px]"
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) handleSend();
                        }}
                      />
                      <Button onClick={handleSend} disabled={sending || (!reply.trim() && !replyImage)} className="rounded-xl h-auto px-6 gap-2">
                        {sending ? <Loader2 className="animate-spin" size={16} /> : <Send size={16} />} إرسال
                      </Button>
                    </div>
                    <ImageField value={replyImage} onChange={setReplyImage} label="صورة" />
                    <p className="text-[11px] text-muted-foreground">Ctrl + Enter للإرسال. الردود من هنا بتتسجل باسمك في إشعارات الأدمن.</p>
                  </div>
                </>
              )}
            </Card>
          </div>

          {/* نافذة إغلاق المحادثة وتقييمها */}
          <Dialog open={closeOpen} onOpenChange={setCloseOpen}>
            <DialogContent dir="rtl" className="rounded-2xl">
              <DialogHeader>
                <DialogTitle>{closeMode ? "إغلاق المحادثة وتقييمها" : "إضافة تقييم"}</DialogTitle>
                <DialogDescription>
                  {closeMode
                    ? "التقييم بيتسجل على المحادثة، والبوت بيقف فيها. أول رسالة جديدة من العميل بتفتح محادثة جديدة."
                    : "التقييم بيتسجل على المحادثة من غير ما تغيّر حالتها."}
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-4">
                <div className="space-y-1">
                  <div className="text-sm font-bold">تقييم المحادثة</div>
                  <div className="flex items-center gap-1">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setCloseStars(n === closeStars ? 0 : n)}
                        className="p-1"
                        aria-label={`${n} نجوم`}
                      >
                        <Star size={28} className={n <= closeStars ? "fill-yellow-400 text-yellow-400" : "text-zinc-300"} />
                      </button>
                    ))}
                    <span className="text-xs text-muted-foreground mr-2">{closeStars ? `${closeStars}/5` : "بدون نجوم"}</span>
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="text-sm font-bold">ملاحظة / تعليق</div>
                  <Textarea
                    value={closeNote}
                    onChange={(e) => setCloseNote(e.target.value)}
                    placeholder="ملاحظة من العميل أو منك على المحادثة (اختياري)"
                    className="rounded-xl min-h-[90px]"
                  />
                </div>
                {closeMode && (
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={closeAsk} onChange={(e) => setCloseAsk(e.target.checked)} className="h-4 w-4" />
                    اطلب من العميل تقييم على واتساب (ردّه بيتسجل تلقائي)
                  </label>
                )}
              </div>
              <DialogFooter className="gap-2">
                <Button variant="outline" className="rounded-xl" onClick={() => setCloseOpen(false)} disabled={closing}>إلغاء</Button>
                <Button className="rounded-xl gap-2" onClick={submitClose} disabled={closing}>
                  {closing ? <Loader2 className="animate-spin" size={16} /> : <CheckCircle2 size={16} />}
                  {closeMode ? "إغلاق وتقييم" : "حفظ التقييم"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </TabsContent>

        {/* ================= إعدادات البوت ================= */}
        <TabsContent value="settings" className="mt-4 space-y-4">
          <Card className="rounded-2xl">
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle className="text-lg font-black">تشغيل البوت</CardTitle>
              <div className="flex items-center gap-3">
                <span className="text-sm font-bold">{botOn ? "شغال لكل المحادثات" : "متوقف"}</span>
                <Switch checked={botOn} onCheckedChange={setBotOn} />
              </div>
            </CardHeader>
            <CardContent className="text-sm text-muted-foreground">
              لو قفلته، الرسائل الجديدة هتتسجل وتظهر هنا بس مش هتترد عليها تلقائيًا.
            </CardContent>
          </Card>

          <Card className="rounded-2xl">
            <CardHeader className="flex flex-row items-center justify-between">
              <div>
                <CardTitle className="text-lg font-black">تأكيد الموبايل بكود واتساب عند التسجيل</CardTitle>
                <p className="text-xs text-muted-foreground mt-1">لما يتفعّل، صفحة التسجيل مش هتسمح بإكمال الحساب غير بعد ما الرقم يتأكد بكود واتساب.</p>
              </div>
              <Switch checked={requireOtpOnSignup} onCheckedChange={setRequireOtpOnSignup} />
            </CardHeader>
          </Card>

          <Card className="rounded-2xl">
            <CardHeader><CardTitle className="text-lg font-black">نصوص الردود</CardTitle></CardHeader>
            <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {Object.keys(TEXT_LABELS).map((key) => (
                <div key={key} className="space-y-1">
                  <label className="text-xs font-bold">{TEXT_LABELS[key]}</label>
                  <Textarea
                    value={texts[key] ?? ""}
                    onChange={(e) => setTexts((t) => ({ ...t, [key]: e.target.value }))}
                    placeholder="سيبه فاضي لاستخدام النص الافتراضي"
                    className="rounded-xl min-h-[90px] text-sm"
                  />
                </div>
              ))}
            </CardContent>
          </Card>

          <Card className="rounded-2xl">
            <CardHeader>
              <CardTitle className="text-lg font-black">عناصر البوت: القائمة الرئيسية والأسئلة والأجوبة</CardTitle>
            </CardHeader>
            <CardContent>
              <BotItemsEditor
                items={botItems} setItems={setBotItems}
                handoff={handoff} setHandoff={setHandoff}
                handoffKw={handoffKw} setHandoffKw={setHandoffKw}
                onReset={() => { setBotItems(defaultItems()); setHandoff({ ...DEF_HANDOFF }); setHandoffKw(defaultHandoffKeywords()); }}
              />
            </CardContent>
          </Card>

          <SmartBot />
          <ProfileCard />

          <Button onClick={saveSettings} disabled={savingSettings} className="rounded-xl gap-2">
            {savingSettings ? <Loader2 className="animate-spin" size={16} /> : <CheckCircle2 size={16} />} حفظ الإعدادات
          </Button>
        </TabsContent>

        {/* ================= طريقة الربط ================= */}
        <TabsContent value="setup" className="mt-4 space-y-4">
          <Card className="rounded-2xl border-emerald-200 bg-emerald-50/40">
            <CardHeader><CardTitle className="text-lg font-black flex items-center gap-2"><ShieldAlert size={18} /> لازم تعمل الخطوات دي مرة واحدة على ميتا</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-sm leading-7">
              <p>1) ادخل <a href="https://developers.facebook.com/apps" target="_blank" rel="noreferrer" className="text-primary underline inline-flex items-center gap-1">Meta for Developers <ExternalLink size={12} /></a> واعمل App نوعه Business.</p>
              <p>2) من صفحة التطبيق: Add Product → WhatsApp → اضبط رقم واتساب مخصص للمنصة (مش رقمك الشخصي).</p>
              <p>3) من WhatsApp → API Setup خد: Phone number ID و WhatsApp Business Account ID، واعمل System User Token دائم.</p>
              <p>4) ضيف المتغيرات دي في Vercel (Settings → Environment Variables) وأعد النشر:</p>
              <div className="space-y-2">
                {ENV_VARS.map((v) => (
                  <div key={v.key} className="flex items-center justify-between gap-2 bg-white border rounded-xl px-3 py-2">
                    <div>
                      <div className="font-mono text-xs font-bold" dir="ltr">{v.key}</div>
                      <div className="text-[11px] text-muted-foreground">{v.label} — {v.note}</div>
                    </div>
                    <CopyBtn value={v.key} />
                  </div>
                ))}
              </div>
              <p>5) في WhatsApp → Configuration → Webhook: حط الرابط ده وكلمة التحقق اللي اخترتها:</p>
              <div className="flex items-center justify-between gap-2 bg-white border rounded-xl px-3 py-2" dir="ltr">
                <code className="text-xs break-all">{webhookUrl}</code>
                <CopyBtn value={webhookUrl} />
              </div>
              <p>6) اشترك في الحقول: <span className="font-mono text-xs">messages</span> (وبعدها اضغط Subscribe للتطبيق على الـ WABA).</p>
              <p>7) بعد النشر، افحص الإعداد من هنا:</p>
              <div className="flex gap-2 items-center flex-wrap">
                <Input
                  value={setupKey}
                  onChange={(e) => setSetupKey(e.target.value)}
                  placeholder="الصق WHATSAPP_VERIFY_TOKEN هنا"
                  className="rounded-xl max-w-md"
                  dir="ltr"
                />
                <Button onClick={runSetupCheck} disabled={checking} className="rounded-xl gap-2">
                  {checking ? <Loader2 className="animate-spin" size={16} /> : <RefreshCw size={16} />} فحص الإعداد
                </Button>
              </div>
              {setupResult && (
                <pre className="bg-zinc-900 text-emerald-300 text-[11px] rounded-xl p-3 overflow-auto max-h-72" dir="ltr">
                  {JSON.stringify(setupResult, null, 2)}
                </pre>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ================= كود التحقق OTP ================= */}
        <TabsContent value="campaigns" className="mt-4">
          <CampaignsTab />
        </TabsContent>

        <TabsContent value="otp" className="mt-4 space-y-4">
          <Card className="rounded-2xl">
            <CardHeader><CardTitle className="text-lg font-black">إزاي بيشتغل كود التحقق</CardTitle></CardHeader>
            <CardContent className="space-y-2 text-sm leading-7">
              <p>1) الموقع أو التطبيق يطلب كود للرقم، والسيرفر يولّد <b>6 أرقام</b> عشوائية (مش Math.random).</p>
              <p>2) السيرفر يخزّن <b>هاش</b> الكود بس في Firestore مع صلاحية <b>5 دقايق</b> وحد أقصى <b>5 محاولات</b>، وحد أقصى 5 إرسالات في الساعة للرقم.</p>
              <p>3) الكود بيتبعت على واتساب: <b>قالب معتمد</b> (بيشتغل في أي وقت) ولو القالب مش متاح بيرجع لرسالة نصية عادية.</p>
              <p>4) التحقق بيحصل على السيرفر بس، ومفيش أي رد بيرجّع الكود. بعد النجاح بيرجع <code className="text-xs">customToken</code> يسجّل بيه العميل دخول من غير SMS.</p>
            </CardContent>
          </Card>

          <Card className="rounded-2xl border-blue-200 bg-blue-50/40">
            <CardHeader><CardTitle className="text-lg font-black">القالب المطلوب على ميتا</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="bg-white border rounded-xl p-3">
                  <div className="text-[11px] text-muted-foreground">اسم القالب</div>
                  <div className="font-mono font-bold" dir="ltr">fahemt_otp</div>
                </div>
                <div className="bg-white border rounded-xl p-3">
                  <div className="text-[11px] text-muted-foreground">التصنيف</div>
                  <div className="font-bold">Utility (أو Authentication)</div>
                </div>
                <div className="bg-white border rounded-xl p-3">
                  <div className="text-[11px] text-muted-foreground">اللغة</div>
                  <div className="font-bold" dir="ltr">Arabic (ar)</div>
                </div>
              </div>
              <div className="bg-white border rounded-xl p-3 space-y-2">
                <div className="text-[11px] text-muted-foreground">{"نص الرسالة ({{1}} هو الكود)"}</div>
                <p className="font-bold leading-7">{"كود التحقق الخاص بك على منصة فهمت هو {{1}}. الكود صالح لمدة 5 دقائق ولا تشاركه مع أي شخص."}</p>
                <CopyBtn value="كود التحقق الخاص بك على منصة فهمت هو {{1}}. الكود صالح لمدة 5 دقائق ولا تشاركه مع أي شخص." />
              </div>
              <p className="text-xs text-muted-foreground">
                لو ميتا رفضت التصنيف Utility وحوّلته لـ Authentication، اعمل القالب تصنيف Authentication مع زر «نسخ الكود»،
                وحط <span className="font-mono">WHATSAPP_OTP_TEMPLATE_MODE=auth</span> في Vercel.
              </p>
            </CardContent>
          </Card>

          <Card className="rounded-2xl">
            <CardHeader><CardTitle className="text-lg font-black">إرسال كود تجريبي</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <div className="flex gap-2 items-center flex-wrap">
                <Input
                  value={otpPhone}
                  onChange={(e) => setOtpPhone(e.target.value)}
                  placeholder="01xxxxxxxxx"
                  className="rounded-xl max-w-xs"
                  dir="ltr"
                />
                <Button
                  className="rounded-xl gap-2"
                  disabled={otpBusy || !otpPhone.trim()}
                  onClick={async () => {
                    setOtpBusy(true);
                    setOtpResult(null);
                    try {
                      const fn = httpsCallable(getFunctions(), "sendWhatsappOtpTest");
                      const res = await fn({ phone: otpPhone.trim() });
                      setOtpResult(`تم الإرسال ✅ عبر: ${res?.data?.channel === "bridge" ? "واتساب (الجسر)" : res?.data?.channel === "template" ? "قالب معتمد" : "رسالة نصية"} — صالح ${res?.data?.expiresInSeconds || 300} ثانية`);
                    } catch (e: any) {
                      setOtpResult(`فشل: ${e?.message || e}`);
                    } finally {
                      setOtpBusy(false);
                    }
                  }}
                >
                  {otpBusy ? <Loader2 className="animate-spin" size={16} /> : <Send size={16} />} إرسال كود
                </Button>
              </div>
              {otpResult && <p className="text-sm font-bold">{otpResult}</p>}
              <p className="text-xs text-muted-foreground">
                لو OTP_TRANSPORT=bridge الكود بيتبعت من رقم الجسر (واتساب غير رسمي) ومش محتاج قالب ولا توكن ميتا. الجسر لازم يكون شغال (ready).
              </p>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
