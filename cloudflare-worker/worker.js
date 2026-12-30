// فهمت — R2 Worker
// نسخة موقّعة: مسارات دروس الكورسات (courses/<id>/lessons/<file>) ما بترجعش لأي حد معاه الرابط،
// لازم توكن قصير العمر يوقّعه السيرفر بعد فحص الاستحقاق: ?e=<unixSeconds>&s=<hmac_sha256(key + "|" + e)>
// الباقي (الصور، الـ PDF، manifest.json، الرفع والحذف) زي ما هو بالحرف.
// manifest.json **مقصود إنه يفضل عام**: src/lib/courses-data.ts بيقرا منه قايمة الكورسات
// (R2_MANIFEST_BASE) — حجبه بيكسر صفحات الكورسات.

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Publish-Token, Authorization",
};

// أي مفتاح تحت lessons/ (بأي عمق) = ميديا درس. أي مسار تاني بيشتغل زي الأول.
const LESSON_PREFIX_RE = /^courses\/[^/]+\/lessons\//;

function hex(buffer) {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return hex(sig);
}

function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ===== الكتابة (PUT/DELETE) لازم توكن نشر سري — القراءة تفضل عامة =====
// التوكن بيتحط كـsecret في الـWorker: wrangler secret put PUBLISH_TOKEN
function publishAllowed(request, env) {
  const expected = String(env?.PUBLISH_TOKEN || '');
  if (!expected) return false; // مفيش توكن مضبوط → اقفل الكتابة (fail closed)
  const h = request.headers.get('X-Publish-Token') || '';
  const auth = request.headers.get('Authorization') || '';
  const bearer = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
  return constantTimeEqual(h, expected) || constantTimeEqual(bearer, expected);
}

function deny(code, status = 403) {
  return new Response(JSON.stringify({ success: false, error: code }), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

async function checkToken(url, key, env) {
  const exp = Number(url.searchParams.get("e") || 0);
  const sig = String(url.searchParams.get("s") || "").toLowerCase();
  if (!exp || !sig) return deny("TOKEN_REQUIRED");
  if (!Number.isFinite(exp) || Math.floor(Date.now() / 1000) > exp) return deny("TOKEN_EXPIRED");
  const secret = env.MEDIA_SIGNING_SECRET;
  if (!secret) return deny("SIGNING_NOT_CONFIGURED", 500);
  const expected = await hmacHex(secret, key + "|" + exp);
  if (!constantTimeEqual(expected, sig)) return deny("TOKEN_INVALID");
  return null;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

    let key = url.pathname.replace(/^\/+/, "");
    try {
      key = decodeURIComponent(key);
    } catch (_) {
      return deny("BAD_PATH", 400);
    }

    // ممنوع أي محاولة لفّ على المسار
    if (key.split("/").includes("..")) {
      return deny("BAD_PATH", 400);
    }

    // اختبار الـ Worker
    if (!key) {
      return new Response(
        JSON.stringify({
          success: true,
          message: "Fahmny R2 Worker is connected",
          bucket: "fahmny-videos",
        }),
        {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    // SHR-03 / SHR-24: تسجيلات الجلسات والاجتماعات ومحتوى المجموعات ممنوع الوصول لها
    // مباشرة من الـWorker بأي طريقة (قراءة/رفع/حذف). القراءة برابط موقّع قصير من السيرفر فقط
    // (presignedUrl من src/server/functions/r2.js) — مش من هنا.
    if (/^(sessions|meetings|groups)\//.test(key)) {
      return deny("PRIVATE");
    }

    // رفع ملف إلى R2
    if (request.method === "PUT") {
      if (!publishAllowed(request, env)) return deny("PUBLISH_TOKEN_REQUIRED", 401);
      await env.R2_BUCKET.put(key, request.body, {
        httpMetadata: {
          contentType: request.headers.get("Content-Type") || "application/octet-stream",
        },
      });
      return new Response(
        JSON.stringify({
          success: true,
          uploaded: key,
        }),
        {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    // قراءة ملف من R2
    if (request.method === "GET") {
      // دروس الكورسات: لازم توكن موقّع من السيرفر
      if (LESSON_PREFIX_RE.test(key)) {
        const blocked = await checkToken(url, key, env);
        if (blocked) return blocked;
      }

      const rangeHeader = request.headers.get("Range");
      const object = await env.R2_BUCKET.get(key, rangeHeader ? { range: request.headers } : undefined);

      if (!object) {
        return new Response("File not found", {
          status: 404,
          headers: corsHeaders,
        });
      }

      const headers = new Headers(corsHeaders);
      object.writeHttpMetadata(headers);
      headers.set("ETag", object.httpEtag);
      headers.set("Accept-Ranges", "bytes");
      headers.set("Cache-Control", "private, max-age=0");

      if (rangeHeader && object.range && typeof object.range.offset === "number") {
        const offset = object.range.offset;
        const length = object.range.length ?? object.size - offset;
        headers.set("Content-Range", `bytes ${offset}-${offset + length - 1}/${object.size}`);
        headers.set("Content-Length", String(length));
        return new Response(object.body, { status: 206, headers });
      }

      if (typeof object.size === "number") headers.set("Content-Length", String(object.size));
      return new Response(object.body, { headers });
    }

    // حذف ملف من R2
    if (request.method === "DELETE") {
      if (!publishAllowed(request, env)) return deny("PUBLISH_TOKEN_REQUIRED", 401);
      await env.R2_BUCKET.delete(key);
      return new Response(
        JSON.stringify({
          success: true,
          deleted: key,
        }),
        {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
      );
    }

    return new Response("Method Not Allowed", {
      status: 405,
      headers: corsHeaders,
    });
  },
};
