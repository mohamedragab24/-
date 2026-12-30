
"use client";

import { useState } from "react";
import { DeleteUserButton } from "@/components/admin/delete-user";
import { VerifiedBadge } from "@/components/verified-badge";
import { useFirestore, useCollection, useMemoFirebase } from "@/firebase";
import { collection, query, where, doc, updateDoc, addDoc, deleteField } from "firebase/firestore";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Search, UserMinus, UserCheck, Eye, ShieldCheck, ShieldOff, Mail, Phone, Calendar, Clock, Fingerprint, Loader2, ExternalLink, RefreshCw } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useAdminActor, logAdminActivity } from "@/lib/admin-activity";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { syncPublicProfile, publicProfileHref } from "@/lib/public-profile";

export default function AdminMufahems() {
  const firestore = useFirestore();
  const actor = useAdminActor();
  const { toast } = useToast();
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedUser, setSelectedUser] = useState<any>(null);
  const [isUpdating, setIsUpdating] = useState(false);

  const usersQuery = useMemoFirebase(() => {
    if (!firestore) return null;
    return query(collection(firestore, "users"), where("role", "==", "mufhem"));
  }, [firestore]);

  const { data: mufahems, isLoading } = useCollection(usersQuery);

  const __t = searchTerm.trim().toLowerCase();
  const __digits = __t.replace(/\D/g, "").replace(/^0+/, "");
  const filteredMufahems = mufahems?.filter((u: any) => {
    if (u.accountDeleted === true || u.status === "deleted") return false;
    if (!__t) return true;
    return (u.fullName || u.name || "").toLowerCase().includes(__t)
      || (u.email || "").toLowerCase().includes(__t)
      || String(u.publicId || "").toLowerCase().includes(__t)
      || String(u.id || "").toLowerCase().includes(__t)
      || (__digits.length >= 3 && String(u.phoneNumber || u.phone || "").replace(/\D/g, "").includes(__digits));
  });

  const handleStatusChange = async (userId: string, currentStatus: string) => {
    const newStatus = currentStatus === 'blocked' ? 'active' : 'blocked';
    try {
      await updateDoc(doc(firestore!, "users", userId), { status: newStatus });
      toast({ title: "تم التحديث", description: `تم تغيير حالة المستخدم إلى ${newStatus === 'active' ? 'نشط' : 'محظور'}` });
    } catch (e) {
      toast({ variant: "destructive", title: "خطأ", description: "فشل تحديث حالة المستخدم" });
    }
  };

  const toggleVerification = async (user: any) => {
    if (!firestore) return;
    setIsUpdating(true);
    const newStatus = !user.isVerified;
    try {
      await updateDoc(doc(firestore, "users", user.id), { 
        isVerified: newStatus,
        verificationStatus: newStatus ? 'verified' : 'none'
      });
      
      await logAdminActivity(firestore, actor, {
        action: newStatus ? 'verify_user' : 'unverify_user',
        targetUserId: user.id,
        targetUserName: (user as any).fullName,
        details: `توثيق يدوي من قائمة المفهمين`
      });

      setSelectedUser({ ...user, isVerified: newStatus });
      toast({ title: newStatus ? "تم التوثيق" : "تم إلغاء التوثيق" });
    } catch (e) {
      toast({ variant: "destructive", title: "خطأ" });
    } finally {
      setIsUpdating(false);
    }
  };

  // #10-ج: تقييد الإلغاءات — السيرفر بيكتب offersBlockedUntil (Timestamp) وcancellations30d،
  // والصفحة بتعرض البادج وبتسمح للأدمن يرفع التقييد. الرفع بيشيل الحقول اللي السيرفر بيقراها.
  const untilOf = (v: any): Date | null => {
    if (!v) return null;
    const d = typeof v?.toDate === "function" ? v.toDate() : new Date(v);
    return isNaN(d.getTime()) ? null : d;
  };
  const blockedUntil = (u: any): Date | null => {
    const d = untilOf(u?.offersBlockedUntil);
    return d && d.getTime() > Date.now() ? d : null;
  };
  const daysLeft = (d: Date) => Math.max(1, Math.ceil((d.getTime() - Date.now()) / 86400000));

  const liftRestriction = async (u: any) => {
    if (!firestore) return;
    setIsUpdating(true);
    try {
      await updateDoc(doc(firestore, "users", u.id), {
        offersBlockedUntil: deleteField(),
        offersBlockedAt: deleteField(),
        offersBlockedReason: deleteField(),
        offersRestrictionLiftedAt: new Date().toISOString(),
      });
      await logAdminActivity(firestore, actor, {
        action: 'lift_offer_restriction',
        targetUserId: u.id,
        targetUserName: u.fullName,
        details: 'رفع تقييد تقديم العروض من صفحة المفهمين'
      });
      setSelectedUser((cur: any) => (cur && cur.id === u.id ? { ...cur, offersBlockedUntil: null } : cur));
      toast({ title: "اترفع التقييد", description: u.fullName });
    } catch (e: any) {
      toast({ variant: "destructive", title: "تعذر رفع التقييد", description: e?.message });
    } finally {
      setIsUpdating(false);
    }
  };

  // N7: البروفايل العام — كتابة/تحديث مستند profiles/{uid} من بيانات الحساب (بيانات عرض عامة فقط)
  const syncOne = async (u: any) => {
    const ok = await syncPublicProfile(firestore, u.id, u);
    toast(ok
      ? { title: "تم تحديث البروفايل العام", description: u.fullName }
      : { variant: "destructive", title: "تعذر التحديث", description: "لو القواعد لسه ما نشرتش، الكتابة على profiles محتاجة القاعدة الجديدة." });
  };

  const syncAll = async () => {
    const list = (mufahems || []).filter((u: any) => u.accountDeleted !== true && u.status !== "deleted");
    if (!list.length) return;
    setIsUpdating(true);
    let done = 0;
    for (const u of list) { if (await syncPublicProfile(firestore, (u as any).id, u)) done++; }
    setIsUpdating(false);
    toast({ title: "تمت المزامنة", description: `${done} من ${list.length} بروفايل عام.` });
  };

  return (
    <div className="p-6 md:p-10 space-y-10" dir="rtl">
      <div className="flex flex-col md:flex-row justify-between items-center gap-6 border-r-8 border-accent pr-6">
        <div className="flex flex-col md:flex-row items-center gap-3 w-full md:w-auto">
          <h1 className="text-4xl font-black font-headline text-zinc-900">إدارة المفهمين</h1>
          <Button
            variant="outline"
            onClick={syncAll}
            disabled={isUpdating}
            className="rounded-2xl h-12 font-black border-2"
          >
            {isUpdating ? <Loader2 className="animate-spin ml-2 h-4 w-4" /> : <RefreshCw className="ml-2 h-4 w-4" />} مزامنة البروفايلات العامة
          </Button>
        </div>
        <div className="relative w-full md:w-96">
          <Search className="absolute right-4 top-1/2 -translate-y-1/2 text-muted-foreground h-5 w-5" />
          <Input 
            placeholder="ابحث بالاسم، ID أو البريد..." 
            className="h-14 pr-12 rounded-2xl shadow-sm border-2 focus:border-accent font-bold text-right"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </div>
      </div>

      <Card className="shadow-2xl rounded-[2.5rem] overflow-hidden border-2">
        <Table>
          <TableHeader className="bg-muted/30 h-16">
            <TableRow>
              <TableHead className="text-right px-8 font-black">المفهم</TableHead>
              <TableHead className="text-right font-black">ID المستخدم</TableHead>
              <TableHead className="text-right font-black">التواصل</TableHead>
              <TableHead className="text-right font-black">الحالة</TableHead>
              <TableHead className="text-left px-8 font-black">الإجراءات</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow><TableCell colSpan={5} className="text-center py-20 animate-pulse font-black">جاري التحميل...</TableCell></TableRow>
            ) : filteredMufahems?.map((u) => (
              <TableRow key={u.id} className="h-24 hover:bg-accent/5 transition-colors">
                <TableCell className="px-8">
                  <div className="flex items-center gap-4 justify-end">
                    <div className="flex flex-col text-right">
                      <span className="font-black flex items-center gap-2 justify-end">
                        {u.isVerified && <ShieldCheck className="h-4 w-4 text-blue-500" />}
                        {u.fullName}
                      </span>
                      <span className="text-xs text-muted-foreground font-bold">{u.email}</span>
                    </div>
                    <Avatar className="h-12 w-12 border-2 border-accent/20">
                      <AvatarImage src={u?.profilePictureUrl || (u?.gender === "female" ? "/avatars/avatar_female.jpg" : "/avatars/avatar_male.jpg")} />
                      <AvatarFallback>{u.fullName?.charAt(0)}</AvatarFallback>
                    </Avatar>
                  </div>
                </TableCell>
                <TableCell className="font-mono text-xs font-bold text-muted-foreground">
                  {u.id?.slice(0, 12)}...
                </TableCell>
                <TableCell className="font-bold">{u.phoneNumber}</TableCell>
                <TableCell>
                  <div className="flex flex-col items-start gap-2">
                    <Badge className={`px-4 py-1.5 rounded-xl font-black ${u.status === 'blocked' ? 'bg-red-100 text-red-600' : 'bg-green-100 text-green-600'}`}>
                      {u.status === 'blocked' ? 'محظور' : 'نشط'}
                    </Badge>
                    {blockedUntil(u) && (
                      <Badge className="px-3 py-1 rounded-xl font-black bg-amber-100 text-amber-800">
                        متقيّد · {daysLeft(blockedUntil(u) as Date)} يوم
                      </Badge>
                    )}
                  </div>
                </TableCell>
                <TableCell className="px-8 text-left">
                  <div className="flex items-center justify-end gap-3">
                    {publicProfileHref(u.publicId) && (
                      <a href={publicProfileHref(u.publicId) as string} target="_blank" rel="noreferrer" title="البروفايل العام">
                        <Button variant="outline" size="icon" className="rounded-xl h-10 w-10 border-2">
                          <ExternalLink className="h-5 w-5" />
                        </Button>
                      </a>
                    )}
                    <Button
                      variant="outline"
                      size="icon"
                      onClick={() => syncOne(u)}
                      title="تحديث البروفايل العام"
                      className="rounded-xl h-10 w-10 border-2"
                    >
                      <RefreshCw className="h-5 w-5" />
                    </Button>
                    <Button 
                      variant="outline" 
                      size="icon" 
                      onClick={() => setSelectedUser(u)}
                      className="rounded-xl h-10 w-10 border-2 hover:bg-accent hover:text-white transition-all"
                    >
                      <Eye className="h-5 w-5" />
                    </Button>
                    {blockedUntil(u) && (
                      <Button
                        variant="outline"
                        size="icon"
                        onClick={() => liftRestriction(u)}
                        disabled={isUpdating}
                        title="رفع تقييد العروض"
                        className="rounded-xl h-10 w-10 border-2 border-amber-300 text-amber-700"
                      >
                        <ShieldOff className="h-5 w-5" />
                      </Button>
                    )}
                    <Button 
                      variant={u.status === 'blocked' ? 'default' : 'destructive'} 
                      size="icon" 
                      onClick={() => handleStatusChange(u.id, u.status)}
                      className="rounded-xl h-10 w-10 shadow-lg"
                    >
                      {u.status === 'blocked' ? <UserCheck className="h-5 w-5" /> : <UserMinus className="h-5 w-5" />}
                    </Button>
                    {!(u.isAdmin || u.role === "admin") && <DeleteUserButton uid={u.id} name={u.fullName} compact />}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>

      <Dialog open={!!selectedUser} onOpenChange={() => setSelectedUser(null)}>
        <DialogContent className="sm:max-w-[600px] rounded-[2.5rem]" dir="rtl">
          <DialogHeader>
            <DialogTitle className="text-right text-3xl font-black mb-2">تفاصيل المفهم</DialogTitle>
            <DialogDescription className="text-right text-lg font-bold">عرض كافة بيانات الحساب وإدارة التوثيق اليدوي.</DialogDescription>
          </DialogHeader>
          {selectedUser && (
            <div className="py-6 space-y-6">
              <div className="flex items-center gap-6 p-6 bg-muted/20 rounded-3xl justify-end">
                <div className="text-right flex-1">
                  <h4 className="text-2xl font-black flex items-center gap-2 justify-end">
                    {selectedUser.isVerified && <VerifiedBadge className="h-6 w-6 text-blue-500" />}
                    {selectedUser.fullName}
                  </h4>
                  <Badge className="bg-accent mt-2 font-black">مفهم معتمد</Badge>
                </div>
                <Avatar className="h-24 w-24 border-4 border-white shadow-xl">
                  <AvatarImage src={selectedUser?.profilePictureUrl || (selectedUser?.gender === "female" ? "/avatars/avatar_female.jpg" : "/avatars/avatar_male.jpg")} />
                  <AvatarFallback className="text-2xl font-black">{selectedUser.fullName?.charAt(0)}</AvatarFallback>
                </Avatar>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <DetailItem icon={Mail} label="البريد الإلكتروني" value={selectedUser.email} />
                <DetailItem icon={Phone} label="رقم الهاتف" value={selectedUser.phoneNumber} />
                <DetailItem icon={Calendar} label="تاريخ الميلاد" value={new Date(selectedUser.birthDate).toLocaleDateString('ar-EG')} />
                <DetailItem icon={Clock} label="تاريخ الانضمام" value={selectedUser.createdAt ? new Date(selectedUser.createdAt).toLocaleString('ar-EG') : "غير متوفر"} />
                <DetailItem icon={Fingerprint} label="User ID" value={selectedUser.id} full />
                <DetailItem icon={ExternalLink} label="البروفايل العام (publicId)" value={String(selectedUser.publicId ?? "غير متوفر")} full />
              </div>

              {publicProfileHref(selectedUser.publicId) && (
                <div className="flex flex-col sm:flex-row gap-3">
                  <a href={publicProfileHref(selectedUser.publicId) as string} target="_blank" rel="noreferrer" className="flex-1">
                    <Button variant="outline" className="w-full h-12 rounded-2xl font-black border-2">
                      <ExternalLink className="ml-2 h-4 w-4" /> فتح البروفايل العام
                    </Button>
                  </a>
                  <Button variant="outline" onClick={() => syncOne(selectedUser)} className="flex-1 h-12 rounded-2xl font-black border-2">
                    <RefreshCw className="ml-2 h-4 w-4" /> تحديث البروفايل العام
                  </Button>
                </div>
              )}

              {blockedUntil(selectedUser) && (
                <div className="rounded-2xl bg-amber-50 border-2 border-amber-200 p-5 space-y-3">
                  <p className="font-black text-amber-900">
                    متقيّد من تقديم العروض · فاضل {daysLeft(blockedUntil(selectedUser) as Date)} يوم
                  </p>
                  <p className="text-sm font-bold text-amber-800">
                    إلغاءات آخر ٣٠ يوم: {Number(selectedUser.cancellations30d || 0)}
                  </p>
                  <Button onClick={() => liftRestriction(selectedUser)} disabled={isUpdating} className="w-full h-12 rounded-2xl font-black bg-amber-600 hover:bg-amber-700">
                    <ShieldOff className="ml-2 h-4 w-4" /> رفع التقييد
                  </Button>
                </div>
              )}

              <Button 
                onClick={() => toggleVerification(selectedUser)} 
                disabled={isUpdating}
                className={`w-full h-16 rounded-2xl font-black text-xl shadow-lg transition-all ${
                  selectedUser.isVerified 
                    ? "bg-red-50 text-red-600 border-2 border-red-200" 
                    : "bg-blue-600 text-white"
                }`}
              >
                {isUpdating ? <Loader2 className="animate-spin" /> : (selectedUser.isVerified ? "إلغاء شارة التوثيق" : "توثيق الحساب يدوياً")}
              </Button>
              <DeleteUserButton uid={selectedUser.id} name={selectedUser.fullName} onDeleted={() => setSelectedUser(null)} />
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function DetailItem({ icon: Icon, label, value, full }: any) {
  return (
    <div className={`space-y-1 p-4 bg-zinc-50 rounded-2xl border text-right ${full ? 'md:col-span-2' : ''}`}>
      <Label className="flex items-center gap-2 text-muted-foreground font-black text-xs justify-end">
        {label} <Icon className="h-3 w-3" />
      </Label>
      <p className={`font-black break-all ${full ? 'text-xs font-mono' : 'text-md'}`}>{value}</p>
    </div>
  );
}
