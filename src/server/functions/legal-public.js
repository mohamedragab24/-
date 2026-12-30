'use strict';
/**
 * W-18: الأرقام القانونية للعرض العام.
 * الويب مش بيكتب النسب والمدد في الكود — بياخدها من settings/legal عن طريق الدالة دي.
 * بترجّع نفس قيم getLegal (settings/legal ثم settings/platformCommission القديم ثم الافتراضي)،
 * ومفيش أي بيانات مستخدمين ولا أسرار فيها.
 */
const { onCall } = require('./shim').https;
const admin = require('firebase-admin');
const { getLegal } = require('./legal-settings');

exports.getLegalPublic = onCall(async () => {
  const db = admin.firestore();
  const legal = await getLegal(db);
  return { ok: true, legal };
});
