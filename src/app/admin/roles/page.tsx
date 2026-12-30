"use client";

import { useState } from "react";
import { MASTER_ADMIN_EMAILS, isMasterAdminEmail } from "@/server/master-admins";
import { SECTIONS } from "@/server/admin-sections";
import { useFirestore, useCollection, useMemoFirebase } from "@/firebase";
import { doc, getDoc, updateDoc, addDoc, collection, query, where, getDocs, limit, deleteField } from "firebase/firestore";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { ShieldAlert, ShieldCheck, Search, UserPlus, UserMinus, Shield, Users, Trash2, Phone, Fingerprint, Mail, Loader2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { getApp } from "firebase/app";
import { getFunctions, httpsCallable } from "@/lib/fn-client";
import { useAdminActor, logAdminActivity } from "@/lib/admin-activity";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";

export default function AdminRoles() {
  const firestore = useFirestore();
  const { toast } = useToast();
  const [searchQuery, setSearchQuery] = useState("");
  const [targetUser, setTargetUser] = useState<any>(null);
  // N10: المصدر الوحيد للصلاحيات هو staffSections (اللي القواعد و api/fn بيقروا منها).
  // adminPermissions القديم بقى بيتشال من الصفحة خالص.
  const [sections, setSections] = useState<string[]>(["support"]);
  const [fullAdmin, setFullAdmin] = useState(false);
  const SECTION_LIST = Object.entries(SECTIONS).map(([key, v]: any) => ({ id: key, label: v.label }));
  const [isSearching, setIsSearching] = useState(false);
  const actor = useAdminActor();

  // إنشاء حساب أدمن جديد من لوحة التحكم
  const [newAdminName, setNewAdminName] = useState("");
  const [newAdminEmail, setNewAdminEmail] = useState("");
  const [newAdminPassword, setNewAdminPassword] = useState("");
  const [newAdminSections, setNewAdminSections] = useState<string[]>(["support"]);
  const [newAdminFull, setNewAdminFull] = useState(false);
  const [isCreatingAdmin, setIsCreatingAdmin] = useState(false);

  const handleCreateAdmin = async () => {
    if (!newAdminName.trim() || !newAdminEmail.trim()) {
      toast({ variant: "destructive", title: "بيانات ناقصة", description: "أدخل اسم المسؤول وبريده الإلكتروني." });
      return;
    }
    if (newAdminPassword.length < 6) {
      toast({ variant: "destructive", title: "كلمة المرور ضعيفة", description: "كلمة المرور يجب ألا تقل عن 6 أحرف." });
      return;
    }
    setIsCreatingAdmin(true);
    try {
      const created: any = await httpsCallable(getFunctions(getApp(), 'us-central1'), 'createAdminAccount')({
        fullName: newAdminName.trim(),
        email: newAdminEmail.trim(),
        password: newAdminPassword,
        // N10: بنبعت الاتنين مؤقتًا (السيرفر لسه بيقرا permissions)، وبعد كده بنكتب
        // staffSections بنفسنا ونشيل adminPermissions من المستند نهائيًا.
        permissions: newAdminSections,
        sections: newAdminSections,
      });
      const newUid = created?.data?.uid;
      if (newUid) {
        await updateDoc(doc(firestore!, "users", newUid), {
          isAdmin: true,
          isStaff: !newAdminFull,
          staffSections: newAdminFull ? [] : newAdminSections,
          adminPermissions: deleteField(),
        });
      }
      toast({ title: "تم إنشاء حساب الأدمن", description: `يمكن لـ ${newAdminName.trim()} الدخول الآن ببريده وكلمة المرور.` });
      setNewAdminName(""); setNewAdminEmail(""); setNewAdminPassword(""); setNewAdminSections(["support"]); setNewAdminFull(false);
    } catch (e: any) {
      toast({ variant: "destructive", title: "تعذر إنشاء الحساب", description: e?.message || "خطأ غير معروف" });
    } finally {
      setIsCreatingAdmin(false);
    }
  };

  // جلب قائمة المسؤولين الحاليين
  const adminsQuery = useMemoFirebase(() => {
    if (!firestore) return null;
    return query(collection(firestore, "users"), where("isAdmin", "==", true));
  }, [firestore]);

  const { data: currentAdmins, isLoading: isLoadingAdmins } = useCollection(adminsQuery);

  const handleSearch = async () => {
    if (!firestore || !searchQuery.trim()) {
      toast({ variant: "destructive", title: "تنبيه", description: "يرجى إدخال البريد، المعرف أو الهاتف للبحث." });
      return;
    }
    
    setTargetUser(null);
    setIsSearching(true);
    const qText = searchQuery.trim().toLowerCase();

    try {
      const usersRef = collection(firestore, "users");
      let foundUser: Record<string, any> | null = null;

      // 1. البحث بالـ ID المباشر
      const idDoc = await getDoc(doc(firestore, "users", searchQuery.trim()));
      if (idDoc.exists()) {
        foundUser = { ...idDoc.data(), id: idDoc.id };
      }

      // 2. البحث بالبريد الإلكتروني إذا لم نجد بالـ ID
      if (!foundUser) {
        const qEmail = query(usersRef, where("email", "==", qText), limit(1));
        const emailSnap = await getDocs(qEmail);
        if (!emailSnap.empty) {
          foundUser = { ...emailSnap.docs[0].data(), id: emailSnap.docs[0].id };
        }
      }

      // 3. البحث برقم الهاتف إذا لم نجد بعد
      if (!foundUser) {
        const qPhone = query(usersRef, where("phoneNumber", "==", qText), limit(1));
        const phoneSnap = await getDocs(qPhone);
        if (!phoneSnap.empty) {
          foundUser = { ...phoneSnap.docs[0].data(), id: phoneSnap.docs[0].id };
        }
      }

      if (foundUser) {
        setTargetUser(foundUser);
        const foundSections = Array.isArray(foundUser.staffSections) ? foundUser.staffSections.map(String) : [];
        setSections(foundSections.length ? foundSections : ["support"]);
        setFullAdmin(!!foundUser.isAdmin && foundUser.isStaff !== true);
        toast({ title: "تم العثور على المستخدم", description: `المستخدم: ${foundUser.fullName}` });
      } else {
        toast({ variant: "destructive", title: "خطأ", description: "لم يتم العثور على أي مستخدم بهذه البيانات." });
      }
    } catch (e) {
      console.error(e);
      toast({ variant: "destructive", title: "خطأ", description: "فشلت عملية البحث." });
    } finally {
      setIsSearching(false);
    }
  };

  const toggleAdminStatus = async (userToUpdate: any = null) => {
    const target = userToUpdate || targetUser;
    if (!firestore || !target) return;
    
    const masterEmails = MASTER_ADMIN_EMAILS;
    if (masterEmails.includes(target.email)) {
      toast({ variant: "destructive", title: "تنبيه", description: "لا يمكن سحب صلاحيات المسؤول الماستر." });
      return;
    }

    const isNowAdmin = !target.isAdmin;
    
    try {
      // N10: نكتب staffSections بس، ونشيل adminPermissions القديم.
      // أدمن كامل = isStaff:false؛ موظف محدود = isStaff:true + أقسامه.
      await updateDoc(doc(firestore, "users", target.id), {
        isAdmin: isNowAdmin,
        isStaff: isNowAdmin ? !fullAdmin : false,
        staffSections: isNowAdmin && !fullAdmin ? sections : [],
        adminPermissions: deleteField(),
      });

      await logAdminActivity(firestore, actor, {
        action: isNowAdmin ? 'grant_admin' : 'revoke_admin',
        targetUserId: target.id,
        targetUserName: target.fullName,
        details: isNowAdmin ? (fullAdmin ? 'أدمن كامل الصلاحيات' : `تم منح أقسام: ${sections.join(', ')}`) : 'تم سحب كافة الصلاحيات الإدارية'
      });

      toast({ 
        title: isNowAdmin ? "تم التعيين كمسؤول!" : "تم سحب الصلاحية", 
        description: `تم تحديث رتبة ${target.fullName} بنجاح.` 
      });
      
      if (targetUser?.id === target.id) {
        setTargetUser({ ...targetUser, isAdmin: isNowAdmin, isStaff: isNowAdmin ? !fullAdmin : false, staffSections: isNowAdmin && !fullAdmin ? sections : [] });
      }
    } catch (e) {
      toast({ variant: "destructive", title: "خطأ", description: "فشل تحديث الصلاحيات الإدارية." });
    }
  };

  const handleSectionChange = (sec: string) => {
    setSections(prev => (prev.includes(sec) ? prev.filter(p => p !== sec) : [...prev, sec]));
  };

  return (
    <div className="p-6 md:p-10 space-y-12" dir="rtl">
      <div className="border-r-8 border-red-600 pr-6 text-right">
        <h1 className="text-4xl font-black font-headline text-zinc-900">إدارة المنصة (فريق العمل)</h1>
        <p className="text-muted-foreground text-lg">تحكم في صلاحيات المسؤولين المساعدين وإدارة الرتب.</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-10">
        {/* قسم البحث والتعيين */}
        <Card className="shadow-2xl rounded-[3rem] border-2 overflow-hidden bg-white h-fit">
          <CardHeader className="bg-zinc-900 text-white p-8 text-right">
            <CardTitle className="text-2xl font-black flex items-center gap-4 justify-end">
              <UserPlus className="h-8 w-8 text-primary" /> إضافة / تعديل مسؤول
            </CardTitle>
          </CardHeader>
          <CardContent className="p-8 space-y-8">
            <div className="space-y-4">
              <Label className="text-lg font-bold">ابحث عن مستخدم (بريد / ID / هاتف)</Label>
              <div className="flex gap-2">
                <Input 
                  placeholder="أدخل البيانات هنا..." 
                  className="h-14 text-lg rounded-2xl border-2"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
                />
                <Button onClick={handleSearch} disabled={isSearching} className="h-14 px-8 rounded-2xl bg-zinc-800">
                  {isSearching ? <Loader2 className="animate-spin" /> : <Search className="h-6 w-6" />}
                </Button>
              </div>
            </div>

            {targetUser && (
              <div className="p-6 bg-zinc-50 rounded-[2rem] border-2 border-dashed space-y-6 animate-in fade-in">
                <div className="flex items-center gap-4 justify-end">
                  <div className="text-right">
                    <h4 className="text-xl font-black">{targetUser.fullName}</h4>
                    <div className="flex flex-col gap-1 mt-1">
                      <span className="text-[10px] text-muted-foreground flex items-center gap-1 justify-end"><Mail size={10}/> {targetUser.email}</span>
                      <span className="text-[10px] text-muted-foreground flex items-center gap-1 justify-end"><Phone size={10}/> {targetUser.phoneNumber}</span>
                      <span className="text-[10px] text-muted-foreground flex items-center gap-1 justify-end"><Fingerprint size={10}/> {targetUser.id}</span>
                    </div>
                  </div>
                  <Avatar className="h-20 w-20 border-4 border-white shadow-md">
                    <AvatarImage src={targetUser?.profilePictureUrl || (targetUser?.gender === "female" ? "/avatars/avatar_female.jpg" : "/avatars/avatar_male.jpg")} />
                    <AvatarFallback className="text-xl font-black">{targetUser.fullName?.charAt(0)}</AvatarFallback>
                  </Avatar>
                </div>

                <div className="space-y-4 bg-white p-6 rounded-2xl border">
                  <h5 className="font-black text-primary flex items-center gap-2 justify-end">
                    <Shield size={18} /> نوع الحساب والأقسام
                  </h5>
                  <div className="grid grid-cols-1 gap-2">
                    {[
                      { full: false, label: 'موظف محدود (يشوف الأقسام المختارة بس)' },
                      { full: true, label: 'أدمن كامل (كل اللوحة)' },
                    ].map((m) => (
                      <div key={String(m.full)} className="flex items-center gap-3 p-3 rounded-xl border hover:bg-zinc-50 cursor-pointer justify-end">
                        <Label htmlFor={`mode-${m.full}`} className="cursor-pointer font-bold">{m.label}</Label>
                        <Checkbox id={`mode-${m.full}`} checked={fullAdmin === m.full} onCheckedChange={() => setFullAdmin(m.full)} />
                      </div>
                    ))}
                  </div>
                  {!fullAdmin && (
                    <div className="grid grid-cols-1 gap-2 max-h-72 overflow-y-auto">
                      {SECTION_LIST.map((p: any) => (
                        <div key={p.id} className="flex items-center gap-3 p-3 rounded-xl border hover:bg-zinc-50 cursor-pointer justify-end">
                          <Label htmlFor={p.id} className="cursor-pointer font-bold">{p.label}</Label>
                          <Checkbox id={p.id} checked={sections.includes(p.id)} onCheckedChange={() => handleSectionChange(p.id)} />
                        </div>
                      ))}
                    </div>
                  )}
                  <p className="text-xs font-bold text-muted-foreground">
                    الأقسام دي هي نفسها اللي القواعد و api/fn بيقروا منها، فأي قسم تشيله بيتقفل فعليًا.
                  </p>
                </div>

                <Button 
                  onClick={() => toggleAdminStatus()}
                  variant={targetUser.isAdmin ? "destructive" : "default"}
                  className="w-full h-14 text-xl font-black rounded-2xl shadow-lg"
                >
                  {targetUser.isAdmin ? <><UserMinus className="ml-2 h-6 w-6" /> سحب الرتبة الإدارية</> : <><UserPlus className="ml-2 h-6 w-6" /> تفعيل كمسؤول مساعد</>}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        {/* قائمة المسؤولين الحاليين */}
        <Card className="shadow-2xl rounded-[3rem] border-2 overflow-hidden bg-white">
          <CardHeader className="bg-primary p-8 text-white text-right">
            <CardTitle className="text-2xl font-black flex items-center gap-4 justify-end">
              <Users className="h-8 w-8" /> المسؤولون في المنصة
            </CardTitle>
          </CardHeader>
          <div className="max-h-[600px] overflow-y-auto">
            <Table>
              <TableHeader>
                <TableRow className="h-14">
                  <TableHead className="text-right px-6 font-black text-zinc-900">المسؤول</TableHead>
                  <TableHead className="text-right font-black text-zinc-900">الصلاحيات</TableHead>
                  <TableHead className="text-left px-6 font-black text-zinc-900">إجراء</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoadingAdmins ? (
                  <TableRow><TableCell colSpan={3} className="text-center py-10 animate-pulse font-bold">جاري تحميل فريق العمل...</TableCell></TableRow>
                ) : currentAdmins?.map((admin) => (
                  <TableRow key={admin.id} className="h-20 hover:bg-muted/30">
                    <TableCell className="px-6 text-right">
                      <div className="flex items-center gap-3 justify-end">
                        <div className="text-right">
                          <p className="font-bold text-sm leading-tight">{admin.fullName}</p>
                          <p className="text-[10px] text-muted-foreground">{admin.email}</p>
                        </div>
                        <Avatar className="h-10 w-10 border shadow-sm">
                          <AvatarImage src={admin?.profilePictureUrl || (admin?.gender === "female" ? "/avatars/avatar_female.jpg" : "/avatars/avatar_male.jpg")} />
                          <AvatarFallback>{admin.fullName?.charAt(0)}</AvatarFallback>
                        </Avatar>
                      </div>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex flex-wrap gap-1 justify-end">
                        {isMasterAdminEmail(admin.email) || admin.isStaff !== true ? (
                          <Badge variant="outline" className="text-[10px] font-bold">أدمن كامل</Badge>
                        ) : ((admin.staffSections || []).length ? (
                          (admin.staffSections || []).map((p: string) => (
                            <Badge key={p} variant="secondary" className="text-[10px] font-bold px-2">
                              {(SECTIONS as any)[p]?.label || p}
                            </Badge>
                          ))
                        ) : (
                          <Badge variant="destructive" className="text-[10px] font-bold">بدون أقسام</Badge>
                        ))}
                      </div>
                    </TableCell>
                    <TableCell className="px-6 text-left">
                      {!isMasterAdminEmail(admin.email) && (
                        <Button 
                          variant="ghost" 
                          size="icon" 
                          className="text-red-500 hover:bg-red-50 rounded-xl"
                          onClick={() => toggleAdminStatus(admin)}
                        >
                          <Trash2 className="h-5 w-5" />
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
                {!isLoadingAdmins && currentAdmins?.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={3} className="text-center py-10 text-muted-foreground italic">لا يوجد مسؤولون مساعدون حالياً.</TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </Card>
      </div>

      {/* إنشاء حساب أدمن جديد كلياً */}
      <Card className="shadow-2xl rounded-[3rem] border-2 overflow-hidden bg-white">
        <CardHeader className="bg-emerald-600 text-white p-8 text-right">
          <CardTitle className="text-2xl font-black flex items-center gap-4 justify-end">
            <UserPlus className="h-8 w-8" /> إنشاء حساب أدمن جديد
          </CardTitle>
        </CardHeader>
        <CardContent className="p-8 space-y-6">
          <p className="text-sm font-bold text-muted-foreground">ينشئ حساب دخول جديد بصلاحيات إدارية مباشرة، دون الحاجة لتسجيله من صفحة المنصة أولاً.</p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-2">
              <Label className="font-bold">اسم المسؤول</Label>
              <Input placeholder="الاسم بالكامل" className="h-14 rounded-2xl border-2" value={newAdminName} onChange={(e) => setNewAdminName(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label className="font-bold">البريد الإلكتروني</Label>
              <Input type="email" placeholder="admin@example.com" className="h-14 rounded-2xl border-2" dir="ltr" value={newAdminEmail} onChange={(e) => setNewAdminEmail(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label className="font-bold">كلمة المرور</Label>
              <Input type="password" placeholder="6 أحرف على الأقل" className="h-14 rounded-2xl border-2" dir="ltr" value={newAdminPassword} onChange={(e) => setNewAdminPassword(e.target.value)} />
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {[
              { full: false, label: 'موظف محدود (الأقسام المختارة بس)' },
              { full: true, label: 'أدمن كامل (كل اللوحة)' },
            ].map((m) => (
              <div key={String(m.full)} className="flex items-center gap-2 p-3 rounded-xl border hover:bg-zinc-50 justify-end">
                <Label htmlFor={`newmode-${m.full}`} className="cursor-pointer font-bold">{m.label}</Label>
                <Checkbox id={`newmode-${m.full}`} checked={newAdminFull === m.full} onCheckedChange={() => setNewAdminFull(m.full)} />
              </div>
            ))}
          </div>
          {!newAdminFull && (
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              {SECTION_LIST.map((p: any) => (
                <div key={p.id} className="flex items-center gap-2 p-3 rounded-xl border hover:bg-zinc-50 justify-end">
                  <Label htmlFor={`new-${p.id}`} className="cursor-pointer font-bold text-sm">{p.label}</Label>
                  <Checkbox
                    id={`new-${p.id}`}
                    checked={newAdminSections.includes(p.id)}
                    onCheckedChange={() => setNewAdminSections(prev => prev.includes(p.id) ? prev.filter(x => x !== p.id) : [...prev, p.id])}
                  />
                </div>
              ))}
            </div>
          )}
          <Button onClick={handleCreateAdmin} disabled={isCreatingAdmin} className="w-full h-14 text-xl font-black rounded-2xl bg-emerald-600 hover:bg-emerald-700 shadow-lg">
            {isCreatingAdmin ? <Loader2 className="animate-spin" /> : <><UserPlus className="ml-2 h-6 w-6" /> إنشاء حساب الأدمن</>}
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
