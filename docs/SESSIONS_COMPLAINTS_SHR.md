# SHR-01…12 · SHR-31 · SHR-32 — البند ← السلوك ← مكانه في الكود

كل بند هنا منفَّذ كسلوك في الكود، ومفيش بند متمثل في نص بس.

| البند | السلوك المنفَّذ | الملف |
| --- | --- | --- |
| SHR-01 | بوت واحد على السيرفر لكل جلسة (استفهام/مجموعة)، محاولة + إعادة واحدة، وبعد الفشل `recordingFailed=true` + إشعار كل الإدارة + السبب في `botRecordings/{jobId}.error`؛ مفيش اعتماد على تسجيل جهاز | `session-recordings.js` (`startRecordingFor`, `_ensureIstifhamRecording`) |
| SHR-02 | احتفاظ 35 يومًا من `ended_at`، حذف R2 + المستند + سطر `recordingDeletionLogs` (deletedAt/requestId/r2Key/bytes/reason)، 3 محاولات ثم `needsReview`، والـcron كل 6 ساعات | `session-recordings.js` (`cleanupExpiredRecordings`)، `vercel.json`، `api/cron/session-lifecycle` |
| SHR-03 | Worker بيرفض GET/PUT على `sessions/` و`meetings/`، مفتاح 32-hex عشوائي لكل ملف، رابط موقّع 15 دقيقة للأدمن فقط بسبب مكتوب، وكل فتح في `sessionRecordingAccess` | `cloudflare-worker/worker.js`، `session-recordings.js` (`getSessionRecordingUrl`, `sessionRecordingKey`)، `device-recording.js`، `firestore.rules` |
| SHR-04 | `ended_at` يُكتب في نفس عملية الإقفال + `complaintWindowEndsAt` 24 ساعة؛ جلسة المجموعة بتتأرشف في `sessions_archive` بنفس الحقول | `session-recordings.js` (`closeIstifhamSession`, `_archiveGroupSession`)، `groups.js` |
| SHR-05 | `fileSessionComplaint` يقبل requestId أو groupId+sessionId، النوع إجباري، يرجّع رقم مرجعي وحالة open، ومتاح من صفحة الدعم | `session-complaints.js`، `app/support/page.tsx` |
| SHR-06 | `adminDecideComplaint({outcome, reason, evidenceRef})`؛ breach ⇒ استرداد كامل + الحصة صفر، proper ⇒ تحرير الحصة؛ القرار في `complaintDecisions` + إشعار الطرفين؛ ومسار «إنهاء الرد» القديم اتشال | `session-complaints.js`، `admin/session-recordings/page.tsx` |
| SHR-07 | الحصة بتتحول محجوزة في `sessionEarnings`، تتحرر بعد 14 يومًا من `ended_at` وبسقف 35 يومًا لو فيه شكوى (`complaint_cap_35d`)، breach ⇒ صفر؛ وstudentPct = 0 | `session-money.js` (`holdEarning`, `releaseDueEarnings`, `voidEarning`) |
| SHR-08 | `refund({source, refId, amount})` دالة واحدة، وسيلة الدفع إجبارية من الدفع نفسه، سطر `refund_due` في `ledgerEntries`، SLA 7 أيام + تنبيه | `refund-core.js` |
| SHR-09 | `cancelIstifham` + `chooseCancellationOption`: رد كامل بنفس الوسيلة أو جلسة بديلة على حساب المفهم، والاختيار يتسجل؛ لو الجلسة بدأت ⇒ مسار الشكوى | `session-money.js` |
| SHR-10 | نوع الشكوى: quality 24 س / absence 24 س / technical 30 يوم من `ended_at`؛ absence/technical استرداد كامل تلقائي بدون مراجعة، ومفيش تمديد | `session-complaints.js` |
| SHR-11 | نص الإشعار من `settings/legal`، مرة واحدة لكل جلسة، `recordingNoticeSeenAt`، واختيار المدة اتشال | `session-recordings.js` (`getRecordingNotice`, `setSessionRetention`) |
| SHR-12 | النسبة بالدقائق من السيرفر، الحد 30% والشرط > 30، `mode` و`downloadedLessons`، أسباب الرفض في `rejectionDetails`، و`duration_missing` بدل نسبة غلط | `refund-policy.js` |
| SHR-31 | تسجيلات المجموعات مستثناة من أي حذف بمدة؛ `adminDeleteLectureRecording` اتشال (دالة + زر + قسم)؛ رقم الاحتفاظ بعد التجميد من `settings/groupPricing.retentionDays` | `session-recordings.js`، `recordings.js`، `admin/lecture-recordings/page.tsx`، `groups.js` |
| SHR-32 | `ActionButton`: فعل + 2-3 كلمات بدون أرقام/أقواس/سعر جوه الزر، والتفاصيل في سطر 13px لونه #6B7280 محاذي للبداية و4px تحت الزر، الزر min-height 40 وmax-width 220 ولف سطرين بتقطيع كلمة كاملة | `components/ui/action-button.tsx` |

## ملاحظات تكامل
- دفتر المدفوعات/المستحقات (SHR-16/17/43) يقرأ من `sessionEarnings` و`ledgerEntries`.
- وكيل الفيديو يكتب `courseProgress.watchedSecondsByLesson` (SHR-30)؛ بدونها استرداد الكورس يرجّع `duration_missing` بدل نسبة غلط.
