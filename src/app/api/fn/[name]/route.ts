import { NextRequest, NextResponse } from "next/server";
import { ensureServerAdmin } from "@/lib/server-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const STATUS: Record<string, number> = {
  "invalid-argument": 400,
  "failed-precondition": 400,
  "out-of-range": 400,
  unauthenticated: 401,
  "permission-denied": 403,
  "not-found": 404,
  "already-exists": 409,
  "device-mismatch": 403,
  "device-locked": 403,
  "session-conflict": 409,
  aborted: 409,
  "resource-exhausted": 429,
  unimplemented: 501,
  unavailable: 503,
  "deadline-exceeded": 504,
};

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { diagnose } = require("../../../../server/diagnostics.js");

/** يرجّع خطأ منظّمًا: code + message + cause (السبب) + fix (المطلوب) + technical (للنسخ) */
function fail(code: string, message: string, extra: { cause?: string; fix?: string; technical?: string; link?: string; fn?: string; details?: any } = {}, status?: number) {
  return NextResponse.json({ error: { code, message, ...extra } }, { status: status ?? (STATUS[code] || 500) });
}

function failFrom(e: any, ctx: { stage?: string; fn?: string }) {
  const d = diagnose(e, ctx);
  const known = STATUS[d.code] !== undefined;
  // بند النقل: الـdetails بتاعة الـHttpsError لازم توصل للتطبيق (session_consent_required, no_credit, NOT_PUBLISHED …)
  const details = e?.details && typeof e.details === 'object' ? e.details : undefined;
  return fail(d.code, d.message, { cause: d.cause, fix: d.fix, technical: d.technical, link: d.link, fn: ctx.fn, ...(details ? { details } : {}) }, known ? STATUS[d.code] : 500);
}

/**
 * يشغّل دوال الـ onCall نفسها (من src/server/functions) على Vercel بدل Firebase Functions.
 * العميل يرسل: POST /api/fn/<name>  { data: {...} }  مع Authorization: Bearer <Firebase ID token>
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ name: string }> }) {
  const { name } = await ctx.params;
  let fns: any;
  let admin: any;
  try {
    // firebase-admin لازم يتهيّأ **قبل** تحميل index.js، لأن الموديول بينادي admin.firestore() وهو بيتحمّل
    ensureServerAdmin();
    // require متأخر حتى لا يفشل الـ build لو متغيرات البيئة غير مضبوطة
    fns = require("../../../../server/functions/index.js");
    admin = require("firebase-admin");
  } catch (e: any) {
    console.error("functions init failed", e);
    return failFrom(e, { stage: "init", fn: name });
  }

  const entry = fns[name];
  if (!entry || !entry.__callable) {
    return fail("not-found", `الدالة غير موجودة على السيرفر: ${name}`, {
      cause: "التطبيق يستدعي دالة لم تُنشر في نسخة المنصة الحالية على Vercel.",
      fix: "ارفع آخر نسخة من fahmni-platform إلى Vercel (git push) وانتظر انتهاء النشر، ثم أعد المحاولة. وتأكد أن اسم الدالة مكتوب بنفس الشكل في التطبيق.",
      fn: name,
    });
  }

  let auth: any = undefined;
  const header = req.headers.get("authorization") || "";
  if (header.startsWith("Bearer ")) {
    try {
      const decoded = await admin.auth().verifyIdToken(header.slice(7));
      auth = { uid: decoded.uid, token: decoded };
    } catch (e: any) {
      const d = diagnose(e, { stage: "user", fn: name });
      // أخطاء الاتصال بـ Google أثناء التحقق ليست خطأ المستخدم
      if (d.code.startsWith("config/") || d.code.startsWith("firebase/")) return failFrom(e, { fn: name });
      return fail("unauthenticated", "انتهت الجلسة، سجّل الدخول من جديد", {
        cause: "توكن الدخول منتهي أو غير صالح لهذا المشروع.",
        fix: "سجّل الخروج ثم سجّل الدخول من جديد. لو تكرر تأكد أن التطبيق والمنصة على نفس مشروع Firebase.",
        technical: d.technical, fn: name,
      });
    }
  }

  // بوابة صلاحيات الموظفين (أدمن محدود): افتراضيًا ممنوع، ويُسمح فقط بدوال أقسامه
  if (auth?.token?.staff === true) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { staffCanCall } = require("../../../../server/admin-sections.js");
      const snap = await admin.firestore().collection("users").doc(auth.uid).get();
      const u: any = snap.data() || {};
      const active = u.isStaff === true && u.status !== "disabled";
      if (!active || !staffCanCall(name, u.staffSections)) {
        return fail("permission-denied", "ليس لديك صلاحية لهذا الإجراء", {
          cause: "حساب الأدمن المحدود لا يملك القسم المرتبط بهذه الدالة.",
          fix: "اطلب من المالك إضافة القسم المناسب لحسابك من صفحة فريق الإدارة.",
          fn: name,
        });
      }
    } catch (e: any) {
      console.error("staff gate failed", e);
      return fail("permission-denied", "تعذر التحقق من صلاحيات الحساب", { fn: name });
    }
  }

  // الحساب المقفول بسبب طلب حذف: كل الدوال مقفولة ما عدا الخمسة المسموحة (ب-٨)
  const DELETION_ALLOWED = new Set(['getDeletionStatus', 'cancelDeletionRequest', 'cancelDeletionByToken', 'requestDeletionOtp', 'confirmDeletionRequest']);
  if (auth?.uid && !DELETION_ALLOWED.has(name)) {
    try {
      const d = await admin.firestore().collection("deletionRequests").doc(auth.uid).get();
      const dd: any = d.exists ? d.data() : null;
      if (dd && dd.status === "pending" && Date.now() < Number(dd.scheduledForMs || 0)) {
        // details.code = account-locked عشان تطبيقات أندرويد/سطح المكتب تفتح شاشة القفل
        return NextResponse.json({
          error: {
            code: "failed-precondition",
            message: "الحساب مقفول بسبب طلب حذف قائم",
            details: { code: "account-locked" },
            cause: "طلب حذف الحساب مؤكد والحساب مقفول لحد الميعاد.",
            fix: "افتح شاشة الحساب المقفول والغي الطلب لو غيّرت رأيك.",
            fn: name,
          },
        }, { status: 400 });
      }
    } catch (e: any) {
      console.error("deletion gate failed", e);
    }
  }

  let data: any = {};
  try {
    const body = await req.json();
    data = body?.data ?? {};
  } catch {
    data = {};
  }

  // حماية المعرّفات (P0): نرفض أي معرّف تالف ("undefined" و"null" …) قبل أي قراءة أو كتابة،
  // لأي دالة — عشان محدش يكتب مستند باسم تالف زي `istifhams/undefined`.
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    require("../../../../server/functions/validate-id.js").assertPayloadIds(data, name);
  } catch (e: any) {
    return failFrom(e, { stage: "validate", fn: name });
  }

  try {
    const result = await entry.handler({ auth, data, rawRequest: req });
    return NextResponse.json({ data: result ?? null });
  } catch (e: any) {
    console.error(`fn ${name} failed`, e);
    return failFrom(e, { fn: name });
  }
}
