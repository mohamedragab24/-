// GET /api/maintenance/state
// -> { enabled, active, startsAtMs, endsAtMs, message, updatedAt, serverNowMs }
//
// بيقرا إعداد الصيانة من Firestore (settings/maintenance) بالسيرفر (admin SDK)،
// فمفيش أي اعتماد على قواعد Firestore ولا على تسجيل دخول. بيستخدمه:
//  1) الـmiddleware اللي بيفرض الصفحة على مستوى الموقع كله.
//  2) صفحة الصيانة العامة (العدّاد + الرسالة).
// مفتوح دايمًا (مش بيتقفل وقت الصيانة) عشان التطبيق والموقع يعرفوا الحالة.

import { NextResponse } from "next/server";
import { isMaintenanceActive, normalizeMaintenance, EMPTY_MAINTENANCE } from "@/lib/maintenance";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  let state = EMPTY_MAINTENANCE;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const admin = require("firebase-admin");
    if (!admin.apps.length) {
      const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
      if (!raw) throw new Error("FIREBASE_SERVICE_ACCOUNT env var is missing");
      const sa = JSON.parse(raw);
      admin.initializeApp({ credential: admin.credential.cert(sa), projectId: sa.project_id });
    }
    if (admin.apps.length) {
      const snap = await admin.firestore().collection("settings").doc("maintenance").get();
      state = normalizeMaintenance(snap.exists ? snap.data() : null);
    }
  } catch (e: any) {
    console.error("[maintenance/state] read failed", e?.message || e);
  }
  const now = Date.now();
  return NextResponse.json(
    {
      enabled: state.enabled,
      active: isMaintenanceActive(state, now),
      startsAtMs: state.startsAtMs,
      endsAtMs: state.endsAtMs,
      message: state.message,
      updatedAt: state.updatedAt,
      serverNowMs: now,
    },
    { headers: { "Cache-Control": "no-store, max-age=0" } },
  );
}
