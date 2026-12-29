# عقود وملاحظات للوكلاء (تسليم من وكيل الويب الأصلي)

## 1) عقود موجودة فعلاً في الكود (بتوقيعها الحقيقي)

| الدالة | البارامترات | الرد |
| --- | --- | --- |
| `deleteGroupContent` | `{groupId, kind, id}` — `kind` من أنواع المحتوى + `recordings` | `{ok:true}` (محتاج يتوسّع لـ`{ok, storageBytes, contentCount}`) |
| `claimDeviceSession` | `{deviceId, fingerprint, deviceName}` | `{ok, first}` أو رفض عند اختلاف الجهاز (محتاج `deviceHash`/`platform` + كود `device-mismatch`) |
| `fileSessionComplaint` | `{requestId, text}` | `{ok:true}`؛ نافذة الشكوى 14 يوم (`adminExpiresAt`) (محتاج `type` + رقم مرجعي + نوافذ بالأيام) |
| `getMyCourseProgress` | `{courseId?}` | `{ok, progress:{courseId, percent, completedLessons(رقم), totalLessons, startedAtMs, lastActivityMs}}` أو `{ok, items:[…]}` |
| `reportLessonProgress` | `{courseId, lessonId, completed}` | نسبة تقدم الكورس (ده **تقدم دروس** مش وقت مشاهدة) |
| `endIstifhamRecording` / `startIstifhamRecording` | `{requestId}` | نهاية/بداية تسجيل الجلسة — دي دالة إنهاء الجلسة |
| `verifyCertificate` | `{certNo}` | `{found, status:'valid'|'revoked', learnerName, courseTitle, issuedAtMs, examPercent, examAttempt}` |
| `getGroupPricing` / `quoteGroupSubscription` / `subscribeGroup` | حسب `group-plans.js` | شرائح المجموعات من `group-plans.js` |

## 2) دوال مطلوبة ولسه مش موجودة (توقيع مقترح)

- `getMyLedger` → `{payments:[], earnings:[], withdrawals:[]}`، الحالات: `pending` (محجوز) / `available` (متاح) / `paid` / `rejected` / `refunded`.
- `getMyLedgers` → `{payments:{settled,pending}, earnings:{settled,pending}, withdrawals:[]}`.
- `getMyCourseAccess({courseId})` → `{ok, hasAccess, purchasedAtMs, expiresAt, lifetime}`.
- `reportWatchTime` — `{courseId, lessonId, positionSeconds, playbackRate, sessionId, playing}` → `{ok, watchedSeconds, percent}`.
- `getLessonPlayback` — `{courseId, lessonId, sessionId, deviceId}` → `{url, playbackKey, expiresAt}` + `{code:'session-conflict'}`.
- `computeCourseContent` → `{totalBytes, totalMinutes, minPriceEGP, tier}` · `getCoursePricing` → `{minPriceEGP, tiers}`.
- `getGroupPlanUsage` → `{usedBytes, limitBytes, percent, students, studentsLimit, warning, message}`.
- `playbackPolicy`: حقل على `courses/{id}` و`groups/{id}` بقيم `mobile_tablet` / `mobile_tablet_desktop` (يكتبه السيرفر فقط).
- `requestPayout` بالاسم ده **مش موجود**؛ الموجود في `payments-admin.js` باسم مختلف — لازم التأكد قبل الاعتماد عليه.

## 3) نسبة المشاهدة للاسترداد (SHR-30)

```js
const { courseWatchPercent } = require('./watch-time')._watch; // الملف من فرع الفيديو، كوميت ec2cc25
const pct = await courseWatchPercent(uid, courseId); // رقم 0–100 (مش كائن)
if (pct > 30) return reject('progress_30', pct);
```
بديل جاهز للعرض: `getWatchProgress({ courseId })` → `{percent, watchedSeconds, durationSeconds, lessons, refundEligible}`.
**ملاحظة:** `refunds.js` عندي مفيهوش أي حساب نسبة مشاهدة، فمفيش تعارض عند الدمج.

## 4) نصوص الملف الرابع — ملاحظات تنفيذ

- طبقت في مكانها على: `terms`, `privacy-policy`, `refund-policy`, `guarantees`, `support` (36 سؤال), `guide` (15/10/4/3 + تابين اتضافوا), `delete-account`, و`/about`.
- `/about/about` صفحة مكررة فيها نفس النص و**مش مربوطة**؛ `/about` هي المنشورة.
- بند الضمانات 16 اتراجع من render 300dpi؛ بند 17 كان ناقص جملة أخيرة واتضافت.
- `about`, `contact-us`, `jobs` مطابقة للملف (0 تعديل).

## 5) ملفات أنا كتبتها (مرجع سريع)

- `src/server/functions/master-admins.js` — مصدر وحيد لـ`MASTER_EMAILS` (7 حسابات) + `isMaster`/`isMasterRequest`/`MASTER_UID`. `staff-admin.js` بيستورد منه.
- `src/server/functions/legal-settings.js` — `getLegal(db)` بترتيب: `settings/legal` → `settings/platformCommission` → الافتراضي (80/20، 85/15، صفر رسوم على المستفيد، 14/35 يوم، 35 يوم تسجيل، 3/10/30 مجموعة، 14 يوم استرداد مجموعة فارغة، 10 جيجا/25 ج.م، بلوك واحد). `istifham.js#getCommission` بيقرا منها.
- `src/server/functions/terms-acceptance.js` — `logTermsAcceptance` (يكتب `acceptance_log` + `terms_versions`)، `getMyTermsAcceptance`، `TERMS_VERSION = 'v9-2026-12-27'`. `/login` بيناديها بعد إنشاء الحساب.

## 6) بيئة ونشر

- **الاستضافة Vercel** (`vercel.json`: nextjs + crons). `next.config.ts` فيه redirect من `*.vercel.app` لـ`www.fahemt.online`. `apphosting.yaml` ثانوي، `netlify.toml` قديم.
- **GitHub**: مصادقة عبر `gh auth login --web` (device flow في cloud browser بحساب `mohamedragab24`)، التوكن في `~/.config/gh/hosts.yml`، و`gh auth setup-git`.
- **الخزنة**: `Vercel — fahemt deploy` (login)، `R2_ACCESS_KEY_ID`، `R2_SECRET_ACCESS_KEY`، `fahemt PAYMENT_INGEST_SECRET` + `PAYMENT_INGEST_SECRET_new`، `fahemt-firebase-service-account-v3`، `فهمت بايمنت — بوت تليجرام`.
- **مفيش أي نشر اتعمل مني** (لا قواعد ولا دوال ولا واجهة).
- ⚠️ `PAYMENT_INGEST_SECRET` اتكشف في APK عام — التدوير مطلوب.
