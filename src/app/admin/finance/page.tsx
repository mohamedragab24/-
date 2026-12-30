
"use client";

import { useMemo, useState } from "react";
import { isMasterAdminEmail } from "@/server/master-admins";
import { useFirestore, useCollection, useMemoFirebase, useUser, useDoc } from "@/firebase";
import { collection, query, where, getDocs, doc, getDoc, orderBy, limit } from "firebase/firestore";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { initializeFirebase } from "@/firebase";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { BadgeCent, Download, Plus, Search, CheckCircle2, XCircle, Wallet, MinusCircle } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";

export default function AdminFinance() {
  const { user } = useUser();
  const firestore = useFirestore();
  const { toast } = useToast();
  const [searchId, setSearchId] = useState("");
  const [targetUser, setTargetUser] = useState<any>(null);
  const [amount, setAmount] = useState("");
  const [actionType, setActionType] = useState<'deposit' | 'withdrawal'>('deposit');
  const [paymentMethod, setPaymentMethod] = useState('');
  const [reason, setReason] = useState('');
  
  const [isRejectModalOpen, setIsRejectModalOpen] = useState(false);
  const [selectedPayout, setSelectedPayout] = useState<any>(null);
  const [rejectionReason, setRejectionReason] = useState("");

  const userRef = useMemoFirebase(() => {
    if (!firestore || !user?.uid) return null;
    return doc(firestore, "users", user.uid);
  }, [firestore, user?.uid]);

  const { data: adminProfile } = useDoc(userRef);

  const isMasterAdmin = isMasterAdminEmail(user?.email);
  const canReadFinance = adminProfile?.isAdmin || isMasterAdmin;

  const pendingPayoutQuery = useMemoFirebase(() => {
    if (!firestore || !canReadFinance) return null;
    return query(collection(firestore, "payoutRequests"), where("status", "==", "pending"));
  }, [firestore, canReadFinance]);

  const completedPayoutQuery = useMemoFirebase(() => {
    if (!firestore || !canReadFinance) return null;
    return query(collection(firestore, "payoutRequests"), where("status", "==", "completed"));
  }, [firestore, canReadFinance]);

  const rejectedPayoutQuery = useMemoFirebase(() => {
    if (!firestore || !canReadFinance) return null;
    return query(collection(firestore, "payoutRequests"), where("status", "==", "rejected"));
  }, [firestore, canReadFinance]);

  const { data: rawPending } = useCollection(pendingPayoutQuery);
  const { data: rawCompleted } = useCollection(completedPayoutQuery);
  const { data: rawRejected } = useCollection(rejectedPayoutQuery);

  const pendingPayouts = rawPending?.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  const completedPayouts = rawCompleted?.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  const rejectedPayouts = rawRejected?.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

  const handleSearch = async () => {
    if (!firestore || !searchId.trim()) {
      toast({ variant: "destructive", title: "تنبيه", description: "يرجى إدخال البريد الإلكتروني أو المعرف للبحث." });
      return;
    }
    
    setTargetUser(null);
    try {
      const usersRef = collection(firestore, "users");
      const q = query(usersRef, where("email", "==", searchId.trim()));
      const snap = await getDocs(q);
      
      if (!snap.empty) {
        setTargetUser({ ...snap.docs[0].data(), id: snap.docs[0].id });
      } else {
        const userRef = doc(firestore, "users", searchId.trim());
        const userSnap = await getDoc(userRef);
        if (userSnap.exists()) {
          setTargetUser({ ...userSnap.data(), id: userSnap.id });
        } else {
          toast({ variant: "destructive", title: "خطأ", description: "عذراً، هذا المستخدم غير موجود." });
        }
      }
    } catch (e) {
      toast({ variant: "destructive", title: "خطأ", description: "حدث خطأ أثناء محاولة البحث." });
    }
  };

  const handleManualAction = async () => {
    if (!firestore || !targetUser || !amount || !reason.trim() || (actionType === 'deposit' && !paymentMethod)) {
      toast({ variant: 'destructive', title: 'بيانات ناقصة', description: 'اكتب السبب واختر وسيلة الدفع عند الإضافة.' });
      return;
    }
    try {
      const numAmount = Number(amount);
      if (!Number.isFinite(numAmount) || numAmount <= 0) throw new Error("invalid_amount");
      const { firebaseApp } = initializeFirebase();
      const fn = httpsCallable(getFunctions(firebaseApp, "us-central1"), "adminAdjustWallet");
      await fn({
        userId: targetUser.id,
        amount: numAmount,
        action: actionType,
        details: reason.trim(), paymentMethod: actionType === 'deposit' ? paymentMethod : 'admin_adjustment',
      });
      toast({ title: "تمت العملية!", description: `تم تحديث رصيد ${targetUser.fullName || targetUser.name || targetUser.email} بنجاح.` });
      setAmount("");
      setReason("");
      setPaymentMethod("");
      setTargetUser(null);
      setSearchId("");
    } catch (e) {
      toast({ variant: "destructive", title: "خطأ", description: "فشل تنفيذ العملية المالية." });
    }
  };

  const [receiptPayout, setReceiptPayout] = useState<any>(null);
  // #23: إجماليات المدفوعات من دفتر المدفوعات
  // TODO(بعد دمج السيرفر): احسب الإجماليات من `_ledgerView.buildPayments` بدل الخريطة المحلية.
  const ledgerQ = useMemoFirebase(() => (firestore ? query(collection(firestore, "payments_ledger"), orderBy("createdAt", "desc"), limit(500)) : null), [firestore]);
  const { data: ledgerRows } = useCollection<any>(ledgerQ);
  const { paymentsSettled, paymentsPending } = useMemo(() => {
    let settled = 0, pending = 0;
    (ledgerRows || []).forEach((r: any) => {
      const amt = Number(r.amount || 0);
      if (["paid", "settled"].includes(String(r.status))) settled += amt;
      else if (String(r.status) === "pending") pending += amt;
    });
    return { paymentsSettled: Math.round(settled * 100) / 100, paymentsPending: Math.round(pending * 100) / 100 };
  }, [ledgerRows]);

  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [receiptNote, setReceiptNote] = useState("");
  const [payoutBusy, setPayoutBusy] = useState(false);

  const approvePayout = (payout: any) => { setReceiptPayout(payout); setReceiptFile(null); setReceiptNote(""); };

  // تأكيد الدفع: يرفع إيصال التحويل (صورة/PDF) إلى R2 ثم يسجّله على الطلب فيظهر للمفهم وللأدمن
  const confirmPayout = async () => {
    if (!receiptPayout) return;
    // #27: تأكيد التحويل برقم عملية المزود — مفيش رفع إيصال في النظام الجديد
    if (!receiptNote.trim()) { toast({ variant: "destructive", title: "اكتب رقم عملية التحويل" }); return; }
    setPayoutBusy(true);
    try {
      const { firebaseApp } = initializeFirebase();
      const fns = getFunctions(firebaseApp, "us-central1");
      await httpsCallable(fns, "adminCompletePayout")({ payoutId: receiptPayout.id, receiptUrl: "", note: receiptNote.trim(), providerTxId: receiptNote.trim() });
      toast({ title: "تم تأكيد التحويل", description: "رقم العملية اتسجل على سطر المستحق وفي سجل الأدمن." });
      setReceiptPayout(null);
    } catch (e: any) {
      toast({ variant: "destructive", title: "خطأ", description: e?.message && e.message !== "internal" ? e.message : "فشل معالجة الطلب." });
    } finally { setPayoutBusy(false); }
  };

  const rejectPayout = async () => {
    if (!selectedPayout || !rejectionReason.trim()) return;
    try {
      const { firebaseApp } = initializeFirebase();
      await httpsCallable(getFunctions(firebaseApp, "us-central1"), "adminRejectPayout")({ payoutId: selectedPayout.id, reason: rejectionReason.trim() });
      setIsRejectModalOpen(false);
      setRejectionReason("");
      setSelectedPayout(null);
      toast({ title: "تم الرفض", description: "تم رفض الطلب وإعادة الرصيد للمستخدم." });
    } catch (e: any) {
      toast({ variant: "destructive", title: "خطأ", description: e?.message && e.message !== "internal" ? e.message : "فشل رفض الطلب." });
    }
  };

  if (!canReadFinance && adminProfile) {
    return <div className="p-20 text-center font-black opacity-30 text-2xl">عذراً، لا تملك صلاحية الوصول لهذه الصفحة.</div>;
  }

  return (
    <div className="p-6 md:p-10 space-y-10" dir="rtl">
      <Dialog open={!!receiptPayout} onOpenChange={(o) => { if (!o) setReceiptPayout(null); }}>
        <DialogContent dir="rtl" className="rounded-[2rem]">
          <DialogHeader className="text-right"><DialogTitle className="font-black">تأكيد تحويل {receiptPayout?.amount} ج.م</DialogTitle><DialogDescription className="text-right">حوّل المبلغ على {receiptPayout?.transferTarget || receiptPayout?.phoneNumber} ثم سجّل رقم عملية التحويل (مرجع المزود).</DialogDescription></DialogHeader>
          <div className="space-y-4 text-right">
            <Input type="file" accept="image/*,application/pdf" onChange={(e) => setReceiptFile(e.target.files?.[0] || null)} />
            <Input placeholder="رقم العملية / ملاحظة (اختياري مع الصورة)" value={receiptNote} onChange={(e) => setReceiptNote(e.target.value)} />
          </div>
          <DialogFooter><Button onClick={confirmPayout} disabled={payoutBusy} className="w-full font-black">{payoutBusy ? "جارٍ التسجيل..." : "تأكيد التحويل"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      <div className="flex justify-between items-center border-r-8 border-purple-500 pr-6">
        <div className="space-y-1">
          <h1 className="text-4xl font-black font-headline">إدارة المالية</h1>
          <p className="text-muted-foreground text-lg">المدفوعات والمستحقات — كل واحد خالصة ومعلقة.</p>
        </div>
      </div>

      <Tabs defaultValue="payments" className="w-full">
        <TabsList className="grid w-full grid-cols-2 h-16 p-1 bg-muted rounded-2xl mb-8">
          <TabsTrigger value="payments" className="rounded-xl text-lg font-bold">
            <BadgeCent className="h-5 w-5 ml-2" /> المدفوعات
          </TabsTrigger>
          <TabsTrigger value="payouts" className="rounded-xl text-lg font-bold">
            <Download className="h-5 w-5 ml-2" /> المستحقات
          </TabsTrigger>
        </TabsList>

        {/* #23: مفيش أي إدخال رصيد أو شحن/خصم — الصفحة بتعرض سطور الدفتر بس. */}
        <TabsContent value="payments">
          <Card className="rounded-3xl border-2 p-5 space-y-4">
            <div className="grid sm:grid-cols-3 gap-4 text-center">
              <div className="rounded-2xl bg-emerald-50 p-4"><p className="text-xs font-black text-emerald-700">مدفوعات خالصة</p><p className="text-2xl font-black">{paymentsSettled} ج.م</p></div>
              <div className="rounded-2xl bg-amber-50 p-4"><p className="text-xs font-black text-amber-700">مدفوعات معلقة</p><p className="text-2xl font-black">{paymentsPending} ج.م</p></div>
              <div className="rounded-2xl bg-zinc-50 p-4"><p className="text-xs font-black text-zinc-700">الإجمالي</p><p className="text-2xl font-black">{paymentsSettled + paymentsPending} ج.م</p></div>
            </div>
            <p className="text-xs font-bold text-zinc-500">المصدر: دفتر المدفوعات (payments_ledger). تفاصيل كل عملية في «تفاصيل عمليات الدفع».</p>
          </Card>
        </TabsContent>


        <TabsContent value="payouts">
          <Tabs defaultValue="pending" className="w-full">
            <TabsList className="bg-transparent gap-4 mb-6">
              <TabsTrigger value="pending" className="bg-orange-50 data-[state=active]:bg-orange-500 data-[state=active]:text-white rounded-xl px-8 font-bold">
                الانتظار ({pendingPayouts?.length || 0})
              </TabsTrigger>
              <TabsTrigger value="completed" className="bg-green-50 data-[state=active]:bg-green-500 data-[state=active]:text-white rounded-xl px-8 font-bold">
                المكتملة ({completedPayouts?.length || 0})
              </TabsTrigger>
              <TabsTrigger value="rejected" className="bg-red-50 data-[state=active]:bg-red-500 data-[state=active]:text-white rounded-xl px-8 font-bold">
                المرفوضة ({rejectedPayouts?.length || 0})
              </TabsTrigger>
            </TabsList>

            <TabsContent value="pending">
              <PayoutTable payouts={pendingPayouts} onApprove={approvePayout} onReject={(p: any) => { setSelectedPayout(p); setIsRejectModalOpen(true); }} />
            </TabsContent>
            <TabsContent value="completed">
              <PayoutTable payouts={completedPayouts} readonly />
            </TabsContent>
            <TabsContent value="rejected">
              <PayoutTable payouts={rejectedPayouts} readonly showReason />
            </TabsContent>
          </Tabs>
        </TabsContent>
      </Tabs>

      <Dialog open={isRejectModalOpen} onOpenChange={setIsRejectModalOpen}>
        <DialogContent dir="rtl">
          <DialogHeader>
            <DialogTitle className="text-right text-2xl font-black">رفض طلب السحب</DialogTitle>
            <DialogDescription className="text-right">يرجى كتابة سبب الرفض، سيتم إخطار المستخدم وإعادة الرصيد له.</DialogDescription>
          </DialogHeader>
          <div className="py-6">
            <Label className="font-bold mb-2 block">سبب الرفض</Label>
            <Textarea 
              placeholder="مثلاً: رقم المحفظة غير صحيح..." 
              value={rejectionReason}
              onChange={(e) => setRejectionReason(e.target.value)}
              className="h-32 rounded-xl"
            />
          </div>
          <DialogFooter>
            <Button variant="destructive" onClick={rejectPayout} className="w-full h-12 font-bold">تأكيد الرفض</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function PayoutTable({ payouts, onApprove, onReject, readonly, showReason }: any) {
  return (
    <Card className="shadow-xl rounded-[2.5rem] overflow-hidden border-2 bg-white">
      <Table>
        <TableHeader className="bg-muted/50 h-16">
          <TableRow>
            <TableHead className="text-right px-8 font-black">المفهم</TableHead>
            <TableHead className="text-right font-black">المبلغ</TableHead>
            <TableHead className="text-right font-black">رقم المحفظة</TableHead>
            <TableHead className="text-right font-black">التاريخ</TableHead>
            {showReason && <TableHead className="text-right font-black">السبب</TableHead>}
            {!readonly && <TableHead className="text-left px-8 font-black">الإجراءات</TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {payouts?.map((p: any) => (
            <TableRow key={p.id} className="h-20 hover:bg-zinc-50">
              <TableCell className="px-8">
                <div className="flex flex-col text-right">
                  <span className="font-bold">{p.userName}</span>
                  <span className="text-[10px] text-muted-foreground">{p.userEmail}</span>
                </div>
              </TableCell>
              <TableCell className="font-black text-purple-600 text-lg">{p.amount} ج.م</TableCell>
              <TableCell className="font-mono font-bold">{p.transferTarget || p.phoneNumber}{p.receiptUrl && <a href={p.receiptUrl} target="_blank" rel="noreferrer" className="block text-xs text-primary underline">الإيصال</a>}</TableCell>
              <TableCell className="text-muted-foreground text-sm">
                {new Date(p.timestamp).toLocaleDateString('ar-EG')}
              </TableCell>
              {showReason && <TableCell className="text-red-600 font-bold italic text-sm">{p.rejectionReason || "-"}</TableCell>}
              {!readonly && (
                <TableCell className="px-8 text-left">
                  <div className="flex gap-2 justify-end">
                    <Button onClick={() => onApprove(p)} size="sm" className="bg-green-600 rounded-lg">
                      <CheckCircle2 className="h-4 w-4 ml-1" /> موافقة
                    </Button>
                    <Button onClick={() => onReject(p)} size="sm" variant="destructive" className="rounded-lg">
                      <XCircle className="h-4 w-4 ml-1" /> رفض
                    </Button>
                  </div>
                </TableCell>
              )}
            </TableRow>
          ))}
          {(!payouts || payouts.length === 0) && (
            <TableRow>
              <TableCell colSpan={showReason ? 6 : 5} className="text-center py-20 text-muted-foreground font-bold">
                لا توجد طلبات حالياً.
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </Card>
  );
}
