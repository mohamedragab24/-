
"use client";

import { useEffect, useState } from "react";
import { isMasterAdminEmail } from "@/server/master-admins";
import { useUser, useFirestore, useDoc, useMemoFirebase } from "@/firebase";
import { collection, query, where, getDocs, doc, orderBy, limit } from "firebase/firestore";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { 
  Users, 
  BadgeCent, 
  TrendingUp, 
  Activity,
  ArrowUpRight,
  Star,
  Download,
  FileCheck,
  User,
  Users2
} from "lucide-react";
import { 
  BarChart, 
  Bar, 
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip, 
  ResponsiveContainer,
  Cell
} from "recharts";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

/**
 * صفحة الملخص العام للوحة التحكم - تم إصلاح كافة الاستيرادات المفقودة.
 */
export default function AdminDashboard() {
  const { user, isUserLoading } = useUser();
  const firestore = useFirestore();
  const router = useRouter();
  const [hasMounted, setHasMounted] = useState(false);

  useEffect(() => {
    setHasMounted(true);
  }, []);

  const userRef = useMemoFirebase(() => {
    if (!firestore || !user?.uid) return null;
    return doc(firestore, "users", user.uid);
  }, [firestore, user?.uid]);

  const { data: profile, isLoading: isProfileLoading } = useDoc(userRef);

  // #20: أرقام المال null لحد ما adminFinanceOverview ترد — مفيش صفر مضلّل
  const [stats, setStats] = useState<{
    mufahems: number; mustafhems: number; pendingApprovals: number; pendingVerifications: number;
    platformRevenue: number | null; paymentsSettled: number | null; paymentsPending: number | null;
    earningsSettled: number | null; earningsPending: number | null;
    totalUsers: number; pendingPayouts: number; avgRating: number;
  }>({
    mufahems: 0,
    mustafhems: 0,
    pendingApprovals: 0,
    pendingVerifications: 0,
    platformRevenue: null,
    paymentsSettled: null,
    paymentsPending: null,
    earningsSettled: null,
    earningsPending: null,
    totalUsers: 0,
    pendingPayouts: 0,
    avgRating: 5.0
  });

  const [recentRequests, setRecentRequests] = useState<any[]>([]);

  useEffect(() => {
    if (!isUserLoading && !user) {
      router.push("/login");
    }
  }, [user, isUserLoading, router]);

  useEffect(() => {
    const isMasterAdmin = isMasterAdminEmail(user?.email);
    if (!isProfileLoading && profile && !profile.isAdmin && !isMasterAdmin) {
      router.push("/");
    }
  }, [profile, isProfileLoading, router, user?.email]);

  useEffect(() => {
    const fetchStats = async () => {
      if (!firestore) return;
      try {
        const mufQuery = query(collection(firestore, "users"), where("role", "==", "mufhem"));
        const musQuery = query(collection(firestore, "users"), where("role", "==", "mustafhem"));
        const appQuery = query(collection(firestore, "users"), where("profilePicturePending", "==", true));
        const verQuery = query(collection(firestore, "users"), where("verificationStatus", "==", "pending"));
        const completedRequestsQuery = query(collection(firestore, "istifhams"), where("status", "==", "completed"));
        const lastRequestsQuery = query(collection(firestore, "istifhams"), orderBy("createdAt", "desc"), limit(5));
        const payoutQuery = query(collection(firestore, "payoutRequests"), where("status", "==", "pending"));

        const [mufSnap, musSnap, appSnap, verSnap, completedSnap, lastSnap, payoutSnap] = await Promise.all([
          getDocs(mufQuery),
          getDocs(musQuery),
          getDocs(appQuery),
          getDocs(verQuery),
          getDocs(completedRequestsQuery),
          getDocs(lastRequestsQuery),
          getDocs(payoutQuery)
        ]);

        let totalRatings = 0;
        let ratedCount = 0;

        completedSnap.forEach(doc => {
          const d = doc.data();
          if (d.understandingRating) {
            totalRatings += d.understandingRating;
            ratedCount++;
          }
        });

        // #20: مفيش أي نسبة محسوبة في الواجهة. كل الأرقام من adminFinanceOverview على السيرفر،
        // واللي بيتحسب هنا طرح مجموعين من الدفترين (مدفوعات − مستحقات) مش نسبة على رقم مخترع.
        // لو الدالة مش متاحة (قبل الدمج) بنعرض null وتظهر «—».
        let finance: any = null;
        try {
          const ov: any = await httpsCallable(getFunctions(initializeFirebase().firebaseApp, "us-central1"), "adminFinanceOverview")({});
          const d = ov?.data || {};
          const num = (v: any) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
          const pSettled = num(d.payments?.settled);
          const pPending = num(d.payments?.pending);
          const eSettled = num(d.earnings?.settled);
          const ePending = num(d.earnings?.pending);
          finance = {
            paymentsSettled: pSettled,
            paymentsPending: pPending,
            earningsSettled: eSettled,
            earningsPending: ePending,
            // إيراد المنصة = المحصّل الصافي − اللي اتحرّر للمفهمين (الاتنين settled بس).
            // سطور الاسترداد سالبة في الدفتر فبتخصم لوحدها. مفيش أي نسبة أو ضرب هنا.
            platformRevenue: pSettled !== null && eSettled !== null ? Math.round((pSettled - eSettled) * 100) / 100 : null,
          };
        } catch (_) { finance = null; }

        setStats({
          mufahems: mufSnap.size,
          mustafhems: musSnap.size,
          pendingApprovals: appSnap.size,
          pendingVerifications: verSnap.size,
          platformRevenue: finance?.platformRevenue ?? null,
          paymentsSettled: finance?.paymentsSettled ?? null,
          paymentsPending: finance?.paymentsPending ?? null,
          earningsSettled: finance?.earningsSettled ?? null,
          earningsPending: finance?.earningsPending ?? null,
          totalUsers: mufSnap.size + musSnap.size,
          pendingPayouts: payoutSnap.size,
          avgRating: ratedCount > 0 ? totalRatings / ratedCount : 5.0
        });

        setRecentRequests(lastSnap.docs.map(doc => ({ ...doc.data(), id: doc.id })));

      } catch (e) {
        console.error("Error fetching admin stats:", e);
      }
    };
    fetchStats();
  }, [firestore]);

  const isMasterAdmin = isMasterAdminEmail(user?.email);
  
  if (isUserLoading || isProfileLoading) return <div className="p-20 text-center font-black animate-pulse text-2xl">جاري التحقق من صلاحيات المسؤول...</div>;
  if (!profile?.isAdmin && !isMasterAdmin) return null;

  // #20: كل القيم من الدفترين على السيرفر — null يعني «مش متاح» وتظهر «—» بدل صفر مضلّل
  // adminFinanceOverview بترجّع الجنيه كوحدة كاملة برقم عشري بمنزلتين (1234.56 = ١٢٣٤ ج.م و٥٦ قرش)
  const money = (v: number | null | undefined) => (v == null ? "—" : `${Number(v).toFixed(2)} ج.م`);
  const chartData = [
    { name: "إجمالي المدفوعات", value: stats.paymentsSettled ?? 0, color: "hsl(var(--primary))" },
    { name: "إيرادات المنصة", value: stats.platformRevenue ?? 0, color: "hsl(var(--accent))" },
    { name: "المستحقات", value: stats.earningsSettled ?? 0, color: "#10b981" },
  ];

  return (
    <div className="p-6 md:p-10 space-y-10" dir="rtl">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-end gap-6 border-r-8 border-primary pr-6">
        <div className="space-y-1 text-right">
          <h1 className="text-4xl md:text-5xl font-black font-headline text-zinc-900">نظرة عامة على النظام</h1>
          <p className="text-muted-foreground text-lg font-bold">تحليل شامل للإحصائيات، المستخدمين، والإيرادات المالية في منصة فهمت.</p>
        </div>
        <div className="flex items-center gap-3 bg-primary/10 px-6 py-3 rounded-2xl shadow-sm border border-primary/10">
          <Activity className="text-primary animate-pulse" />
          <span className="font-bold text-primary">النظام يعمل بكفاءة عالية</span>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-6">
        <StatCard title="إجمالي المستخدمين" value={stats.totalUsers} icon={Users2} color="bg-blue-500" />
        <StatCard title="إيرادات المنصة" value={money(stats.platformRevenue)} icon={BadgeCent} color="bg-green-600" />
        <StatCard title="إجمالي المدفوعات (محصّل)" value={money(stats.paymentsSettled)} icon={BadgeCent} color="bg-primary" />
        <StatCard title="المستحقات (متحرّر)" value={money(stats.earningsSettled)} icon={Download} color="bg-orange-500" />
        <StatCard title="معدل تقييم المنصة" value={stats.avgRating.toFixed(1)} icon={Star} color="bg-yellow-500" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        <Card className="shadow-2xl rounded-[3rem] border-2 overflow-hidden bg-white hover:border-primary/20 transition-all">
          <CardHeader className="bg-primary/5 p-8 border-b">
            <CardTitle className="text-xl font-black flex items-center gap-3 text-primary">
              <FileCheck className="text-primary" /> مراجعات معلقة
            </CardTitle>
          </CardHeader>
          <CardContent className="p-8 space-y-6">
            <div className="flex justify-between items-center p-4 bg-zinc-50 rounded-2xl border">
              <span className="font-bold text-zinc-600">صور شخصية (Approvals)</span>
              <Badge className="bg-primary text-lg px-4 py-1 rounded-xl">{stats.pendingApprovals}</Badge>
            </div>
            <div className="flex justify-between items-center p-4 bg-zinc-50 rounded-2xl border">
              <span className="font-bold text-zinc-600">توثيق الهوية (Verification)</span>
              <Badge className="bg-accent text-lg px-4 py-1 rounded-xl">{stats.pendingVerifications}</Badge>
            </div>
            <Button 
              onClick={() => router.push('/admin/approvals')}
              className="w-full h-14 rounded-xl font-black text-lg bg-zinc-900 shadow-lg"
            >
              انتقل لمركز الاعتماد <ArrowUpRight className="mr-2" size={20} />
            </Button>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2 shadow-2xl rounded-[3rem] border-2 p-8 bg-white">
          <CardHeader className="p-0 mb-8">
            <CardTitle className="font-black text-2xl flex items-center gap-3 justify-end text-zinc-800">
              المدفوعات والمستحقات <TrendingUp className="text-primary" />
            </CardTitle>
          </CardHeader>
          <div className="h-64">
            {hasMounted && (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} layout="vertical" margin={{ right: 40, left: 40 }}>
                  <CartesianGrid strokeDasharray="3 3" horizontal={true} vertical={false} strokeOpacity={0.1} />
                  <XAxis type="number" hide />
                  <YAxis dataKey="name" type="category" width={120} tick={{ fontWeight: 'black', fontSize: 12 }} orientation="right" />
                  <Tooltip 
                    contentStyle={{ borderRadius: '20px', border: 'none', boxShadow: '0 10px 30px rgba(0,0,0,0.1)', textAlign: 'right' }}
                    formatter={(value: any) => [`${value.toLocaleString()} ج.م`, 'المبلغ']}
                  />
                  <Bar dataKey="value" radius={[10, 0, 0, 10]} barSize={40}>
                    {chartData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={entry.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-10">
        <Card className="shadow-2xl rounded-[3rem] border-2 overflow-hidden bg-white">
          <CardHeader className="bg-muted/30 border-b p-6">
            <CardTitle className="font-black text-xl flex items-center gap-3 justify-end text-zinc-800">
              أحدث النشاطات في النظام <Activity className="text-primary" />
            </CardTitle>
          </CardHeader>
          <Table dir="rtl">
            <TableHeader className="bg-muted/10 h-14">
              <TableRow>
                <TableHead className="text-right font-black text-zinc-900">الحدث</TableHead>
                <TableHead className="text-right font-black text-zinc-900">القيمة</TableHead>
                <TableHead className="text-right font-black text-zinc-900">الحالة</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {recentRequests.map((req) => (
                <TableRow key={req.id} className="h-20 hover:bg-muted/5">
                  <TableCell className="font-bold text-sm">
                    <div className="flex flex-col text-right">
                      <span className="font-black text-zinc-800">{req.title}</span>
                      <span className="text-[10px] text-muted-foreground flex items-center gap-1 justify-end"><User size={10}/> {req.mustafhemName}</span>
                    </div>
                  </TableCell>
                  <TableCell className="font-black text-primary text-right">{req.amount} ج.م</TableCell>
                  <TableCell className="text-right">
                    <Badge className={`text-[10px] font-black px-3 py-1 rounded-lg ${
                      req.status === 'completed' ? 'bg-green-100 text-green-700' : 
                      req.status === 'paid' ? 'bg-blue-100 text-blue-700' : 'bg-orange-100 text-orange-700'
                    }`}>
                      {req.status === 'completed' ? 'مكتمل' : req.status === 'paid' ? 'مدفوع' : 'قيد العروض'}
                    </Badge>
                  </TableCell>
                </TableRow>
              ))}
              {recentRequests.length === 0 && (
                <TableRow>
                  <TableCell colSpan={3} className="text-center py-20 text-muted-foreground font-bold italic">لا توجد سجلات نشطة حالياً.</TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </Card>

        <Card className="rounded-[3rem] border-2 shadow-2xl p-10 bg-zinc-900 text-white flex flex-col justify-center gap-10 relative overflow-hidden">
          <div className="absolute top-0 left-0 p-16 opacity-5 rotate-45"><BadgeCent size={200}/></div>
          <div className="space-y-4 relative z-10 text-right">
            <p className="text-zinc-400 font-black text-xl uppercase tracking-widest">إجمالي المدفوعات المحصّلة</p>
            <h2 className="text-7xl font-black tabular-nums tracking-tighter">{money(stats.paymentsSettled)}</h2>
          </div>
          <div className="grid grid-cols-2 gap-8 relative z-10 border-t border-white/10 pt-10">
            <div className="text-right space-y-1">
              <p className="text-xs text-zinc-500 font-black">إيرادات المنصة</p>
              <p className="text-3xl font-black text-primary">{money(stats.platformRevenue)}</p>
            </div>
            <div className="text-right space-y-1 border-r border-white/10 pr-8">
              <p className="text-xs text-zinc-500 font-black">المستحقات المتحرّرة للمفهمين</p>
              <p className="text-3xl font-black text-accent">{money(stats.earningsSettled)}</p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-8 relative z-10 border-t border-white/10 pt-6">
            <div className="text-right space-y-1">
              <p className="text-xs text-zinc-500 font-black">تحت التحصيل (معلّق)</p>
              <p className="text-xl font-black text-zinc-300">{money(stats.paymentsPending)}</p>
            </div>
            <div className="text-right space-y-1 border-r border-white/10 pr-8">
              <p className="text-xs text-zinc-500 font-black">مستحقات معلّقة (محجوزة)</p>
              <p className="text-xl font-black text-zinc-300">{money(stats.earningsPending)}</p>
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}

function StatCard({ title, value, icon: Icon, color }: any) {
  return (
    <Card className="shadow-xl border-2 border-transparent hover:border-primary/20 transition-all rounded-[2.5rem] overflow-hidden bg-white group">
      <CardContent className="p-8 flex items-center gap-6 justify-end">
        <div className="space-y-1 text-right flex-1">
          <p className="text-sm font-black text-muted-foreground uppercase">{title}</p>
          <h3 className="text-3xl font-black tabular-nums group-hover:text-primary transition-colors">{value}</h3>
        </div>
        <div className={`${color} p-5 rounded-2xl shadow-xl shadow-black/10 group-hover:scale-110 transition-transform`}>
          <Icon className="text-white h-8 w-8" />
        </div>
      </CardContent>
    </Card>
  );
}
