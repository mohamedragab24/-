/**
 * تهيئة firebase-admin مرة واحدة لراوتس /api/* في Next.
 *
 * دوال Firebase (src/server/functions) بيتهيّأ لها admin من الـruntime،
 * لكن راوتس Next (الكرونات و/api/rec) مش بيتهيّأ لها حاجة، فكانت بترجع
 * «The default Firebase app does not exist». التهيئة idempotent: لو فيه app شغّال بتتخطى.
 */
export function ensureServerAdmin(): any {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const admin = require("firebase-admin");
  if (admin.apps?.length) return admin;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT || process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (raw) {
    const sa = JSON.parse(raw);
    admin.initializeApp({ credential: admin.credential.cert(sa), projectId: sa.project_id });
  } else if (process.env.GOOGLE_APPLICATION_CREDENTIALS || process.env.GCLOUD_PROJECT || process.env.FIREBASE_CONFIG) {
    admin.initializeApp();
  } else {
    throw new Error("FIREBASE_SERVICE_ACCOUNT مش موجود في البيئة");
  }
  return admin;
}
