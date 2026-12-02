/** رسم شهادة إتمام كورس (A4 أفقي، 3508×2480) على canvas وتحويلها لـ PDF بدون مكتبات PDF. */
import QRCode from "qrcode";

export type CertData = {
  certNo: string;
  learnerName: string;
  learnerId?: string;
  courseTitle: string;
  instructorName?: string;
  description?: string;
  days: number;
  hours: number;
  issuedAtMs: number;
  signatureUrl?: string;
  sealUrl?: string;
  /** نتيجة الاختبار النهائي (لو الكورس فيه اختبار نهائي) */
  examPercent?: number | null;
  examAttempt?: number | null;
  examPassPercent?: number | null;
};

export const SITE_ORIGIN = "https://www.fahemt.online";
const W = 3508;
const H = 2480;
const BRAND = "#1E9BD7";
const BRAND_DARK = "#0E5E86";
const INK = "#1F2A33";
const MUTED = "#5B6770";
const AR = "Cairo, Tajawal, 'Segoe UI', Tahoma, sans-serif";
const EN_SERIF = "'Playfair Display', Georgia, 'Times New Roman', serif";

async function loadFonts() {
  if (typeof document === "undefined") return;
  if (!document.getElementById("cert-fonts")) {
    const l = document.createElement("link");
    l.id = "cert-fonts";
    l.rel = "stylesheet";
    l.href = "https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;800;900&family=Playfair+Display:wght@500;700&family=Dancing+Script:wght@600;700&family=Aref+Ruqaa:wght@400;700&display=swap";
    document.head.appendChild(l);
  }
  try {
    await Promise.race([
      Promise.all([
        document.fonts.load("900 100px Cairo"), document.fonts.load("600 50px Cairo"), document.fonts.load("400 40px Cairo"),
        document.fonts.load("700 60px 'Playfair Display'"), document.fonts.load("500 40px 'Playfair Display'"),
        document.fonts.load("700 80px 'Dancing Script'"), document.fonts.load("700 80px 'Aref Ruqaa'"),
      ]),
      new Promise((r) => setTimeout(r, 4000)),
    ]);
  } catch (_) {}
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const t = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t;
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = kept[maxLines - 1].replace(/\s+\S*$/, "") + "…";
    return kept;
  }
  return lines;
}

function fitText(ctx: CanvasRenderingContext2D, text: string, font: (px: number) => string, start: number, min: number, maxW: number): number {
  let px = start;
  ctx.font = font(px);
  while (px > min && ctx.measureText(text).width > maxW) { px -= 4; ctx.font = font(px); }
  return px;
}

const pad2 = (n: number) => String(n).padStart(2, "0");
export const certDate = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}`;
};

function corner(ctx: CanvasRenderingContext2D, x: number, y: number, sx: number, sy: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(sx, sy);
  ctx.strokeStyle = BRAND;
  ctx.lineWidth = 4;
  for (let i = 0; i < 4; i++) {
    const o = 30 + i * 34;
    ctx.globalAlpha = 0.55 - i * 0.1;
    ctx.beginPath();
    ctx.moveTo(o, 20); ctx.lineTo(o, o); ctx.lineTo(20, o);
    ctx.stroke();
  }
  ctx.globalAlpha = 0.5;
  ctx.fillStyle = BRAND;
  ctx.save(); ctx.translate(40, 40); ctx.rotate(Math.PI / 4); ctx.fillRect(-14, -14, 28, 28); ctx.restore();
  ctx.restore();
}

export async function renderCertificate(canvas: HTMLCanvasElement, d: CertData): Promise<void> {
  await loadFonts();
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  const [logo, sig, seal, qrUrl] = await Promise.all([
    loadImage("/logo.png"),
    d.signatureUrl ? loadImage(d.signatureUrl) : Promise.resolve(null),
    d.sealUrl ? loadImage(d.sealUrl) : Promise.resolve(null),
    QRCode.toDataURL(`${SITE_ORIGIN}/verify-certificate?c=${encodeURIComponent(d.certNo)}`, { margin: 1, width: 520, errorCorrectionLevel: "M", color: { dark: "#0E5E86", light: "#FFFFFF" } }),
  ]);
  const qr = await loadImage(qrUrl);

  // الخلفية
  ctx.fillStyle = "#FBF7EE"; ctx.fillRect(0, 0, W, H);
  // العلامة المائية
  if (logo) { ctx.save(); ctx.globalAlpha = 0.05; const s = 1500 / logo.width; ctx.drawImage(logo, (W - 1500) / 2, (H - logo.height * s) / 2, 1500, logo.height * s); ctx.restore(); }
  // الإطار
  ctx.strokeStyle = BRAND; ctx.lineWidth = 8; ctx.strokeRect(90, 90, W - 180, H - 180);
  ctx.lineWidth = 2; ctx.globalAlpha = 0.6; ctx.strokeRect(122, 122, W - 244, H - 244); ctx.globalAlpha = 1;
  corner(ctx, 122, 122, 1, 1); corner(ctx, W - 122, 122, -1, 1); corner(ctx, 122, H - 122, 1, -1); corner(ctx, W - 122, H - 122, -1, -1);

  ctx.textAlign = "center"; ctx.textBaseline = "alphabetic"; ctx.direction = "rtl";
  const cx = W / 2;
  const txt = (s: string, y: number, font: string, color: string, dir: "rtl" | "ltr" = "rtl") => { ctx.direction = dir; ctx.font = font; ctx.fillStyle = color; ctx.fillText(s, cx, y); };

  // الشعار + اسم المنصة
  if (logo) { const lh = 210; const lw = (logo.width / logo.height) * lh; ctx.drawImage(logo, cx - lw / 2, 175, lw, lh); }
  txt("منصة فهمت", 500, `900 96px ${AR}`, BRAND_DARK);
  txt("FAHEMT PLATFORM", 562, `500 40px ${EN_SERIF}`, MUTED, "ltr");

  // العنوان
  txt("شهادة إتمام", 745, `900 170px ${AR}`, INK);
  txt("Certificate of Completion", 835, `700 74px ${EN_SERIF}`, BRAND_DARK, "ltr");

  txt("تشهد منصة فهمت بأن", 960, `600 62px ${AR}`, MUTED);
  txt("This is to certify that", 1018, `500 38px ${EN_SERIF}`, MUTED, "ltr");

  // اسم المتعلم (الأكبر)
  const namePx = fitText(ctx, d.learnerName, (px) => `900 ${px}px ${AR}`, 210, 110, 2700);
  txt(d.learnerName, 1205, `900 ${namePx}px ${AR}`, INK);
  ctx.strokeStyle = BRAND; ctx.lineWidth = 4; ctx.globalAlpha = 0.6;
  ctx.beginPath(); ctx.moveTo(cx - 1000, 1290); ctx.lineTo(cx + 1000, 1290); ctx.stroke(); ctx.globalAlpha = 1;

  txt("قد أتمّ بنجاح كورس", 1385, `600 62px ${AR}`, MUTED);
  txt("has successfully completed the course", 1442, `500 38px ${EN_SERIF}`, MUTED, "ltr");

  // اسم الكورس
  const coursePx = fitText(ctx, d.courseTitle, (px) => `800 ${px}px ${AR}`, 130, 70, 2800);
  txt(d.courseTitle, 1575, `800 ${coursePx}px ${AR}`, BRAND_DARK);

  let y = 1660;
  if (d.instructorName) {
    txt(`تقديم: ${d.instructorName}`, y + 20, `600 54px ${AR}`, INK);
    y += 60;
    txt("Presented by the course instructor", y + 24, `500 34px ${EN_SERIF}`, MUTED, "ltr");
    y += 20;
  }
  if (d.description) {
    ctx.direction = "rtl"; ctx.font = `400 42px ${AR}`; ctx.fillStyle = MUTED;
    const lines = wrap(ctx, d.description, 2300, 3);
    lines.forEach((l, i) => ctx.fillText(l, cx, y + 80 + i * 62));
    y += 80 + lines.length * 62;
  }

  // نتيجة الاختبار النهائي (شارة صغيرة تحت اسم الكورس)
  if (d.examPercent !== null && d.examPercent !== undefined) {
    const label = `نتيجة الاختبار النهائي: ${d.examPercent}%${d.examAttempt ? ` · المحاولة ${d.examAttempt}` : ""}`;
    ctx.direction = "rtl"; ctx.font = `700 40px ${AR}`;
    const tw = ctx.measureText(label).width;
    const pw = Math.min(2200, tw + 110), ph = 64, bx = cx - pw / 2, by = 1594;
    ctx.fillStyle = "rgba(30,155,215,0.10)";
    ctx.beginPath();
    const r = 18;
    ctx.moveTo(bx + r, by); ctx.lineTo(bx + pw - r, by); ctx.quadraticCurveTo(bx + pw, by, bx + pw, by + r);
    ctx.lineTo(bx + pw, by + ph - r); ctx.quadraticCurveTo(bx + pw, by + ph, bx + pw - r, by + ph);
    ctx.lineTo(bx + r, by + ph); ctx.quadraticCurveTo(bx, by + ph, bx, by + ph - r);
    ctx.lineTo(bx, by + r); ctx.quadraticCurveTo(bx, by, bx + r, by);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = BRAND_DARK; ctx.textAlign = "center";
    ctx.fillText(label, cx, by + 45);
  }

  // المدة
  const dur = `مدة الإنجاز: ${d.days} ${d.days === 1 ? "يوم" : "يومًا"} (إجمالي المحتوى ${d.hours} ساعات)`;
  txt(dur, 1925, `600 48px ${AR}`, INK);
  txt(`Completion time: ${d.days} day${d.days === 1 ? "" : "s"} (total content ${d.hours} hours)`, 1977, `500 34px ${EN_SERIF}`, MUTED, "ltr");

  // الأسفل: QR (يسار) | الختم (وسط) | التوقيع (يمين)
  const baseY = 2270;
  if (qr) { ctx.drawImage(qr, 330, 2010, 270, 270); }
  ctx.direction = "ltr"; ctx.textAlign = "center"; ctx.font = `500 26px ${EN_SERIF}`; ctx.fillStyle = MUTED; ctx.fillText("Scan to verify", 465, 2318);

  // ختم المنصة (صورة مرفوعة من الأدمن أو الختم المرسوم)
  if (seal) { const ss = 240; const r = Math.min(ss / seal.width, ss / seal.height); const sw2 = seal.width * r, sh2 = seal.height * r; ctx.drawImage(seal, cx - sw2 / 2, 2118 - sh2 / 2, sw2, sh2); } else {
  ctx.save(); ctx.translate(cx, 2118); ctx.strokeStyle = BRAND; ctx.lineWidth = 6; ctx.globalAlpha = 0.85;
  ctx.beginPath(); ctx.arc(0, 0, 105, 0, Math.PI * 2); ctx.stroke(); ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, 0, 92, 0, Math.PI * 2); ctx.stroke();
  ctx.globalAlpha = 1; ctx.fillStyle = BRAND_DARK; ctx.direction = "rtl"; ctx.font = `900 54px ${AR}`; ctx.fillText("فهمت", 0, 6); ctx.font = `600 24px ${AR}`; ctx.fillText("ختم المنصة", 0, 50); ctx.restore();
  }

  // توقيع المفهم (اختياري)
  const sx = W - 360 - 300;
  if (sig) { const sh = 130; const sw = Math.min(420, (sig.width / sig.height) * sh); ctx.drawImage(sig, sx + 150 - sw / 2, 2150 - sh, sw, sh); }
  else if (d.instructorName) {
    // لا توجد صورة توقيع: نكتب اسم المفهم بخط توقيع تلقائيًا
    const nm = String(d.instructorName).trim();
    const arabic = /[\u0600-\u06FF]/.test(nm);
    ctx.save(); ctx.fillStyle = BRAND_DARK; ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
    ctx.direction = arabic ? "rtl" : "ltr";
    let size = 96; const fam = arabic ? "'Aref Ruqaa', Cairo, serif" : "'Dancing Script', cursive";
    ctx.font = `700 ${size}px ${fam}`;
    while (size > 40 && ctx.measureText(nm).width > 400) { size -= 4; ctx.font = `700 ${size}px ${fam}`; }
    ctx.translate(sx + 150, 2145); ctx.rotate(-0.03); ctx.fillText(nm, 0, 0); ctx.restore();
  }
  ctx.strokeStyle = MUTED; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(sx - 20, 2160); ctx.lineTo(sx + 320, 2160); ctx.stroke();
  ctx.direction = "rtl"; ctx.textAlign = "center"; ctx.fillStyle = MUTED; ctx.font = `600 34px ${AR}`; ctx.fillText("توقيع المفهم", sx + 150, 2210);
  ctx.direction = "ltr"; ctx.font = `500 26px ${EN_SERIF}`; ctx.fillText("Instructor signature", sx + 150, 2250);

  // تذييل: تاريخ الإصدار + المعرّفات + توضيح
  txt(`تاريخ الإصدار: ${certDate(d.issuedAtMs)}  ·  Issued: ${certDate(d.issuedAtMs)}`, 2272, `600 38px ${AR}`, INK);
  const ids = `Learner ID: ${d.learnerId || "-"}   |   Certificate ID: ${d.certNo}`;
  txt(ids, 2314, `500 34px 'Courier New', monospace`, BRAND_DARK, "ltr");
  txt("هذه شهادة إتمام كورس على منصة فهمت. للتحقق: امسح الرمز أو ادخل fahemt.online/verify-certificate", 2346, `400 26px ${AR}`, MUTED);
}

function dataUrlToBytes(url: string): Uint8Array {
  const b = atob(url.split(",")[1]);
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}

/** PDF صفحة واحدة A4 أفقي بصورة JPEG بجودة عالية. */
export function jpegToPdf(jpeg: Uint8Array, wPx: number, hPx: number): Blob {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let len = 0;
  const push = (u: Uint8Array) => { parts.push(u); len += u.length; };
  const str = (s: string) => push(enc.encode(s));
  const obj = (n: number, body: string) => { offsets[n] = len; str(`${n} 0 obj\n${body}\nendobj\n`); };
  str("%PDF-1.4\n");
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  obj(3, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 841.89 595.28] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>");
  offsets[4] = len;
  str(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${wPx} /Height ${hPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`);
  push(jpeg);
  str("\nendstream\nendobj\n");
  const content = "q\n841.89 0 0 595.28 0 0 cm\n/Im0 Do\nQ";
  obj(5, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  const xref = len;
  str(`xref\n0 6\n0000000000 65535 f \n`);
  for (let i = 1; i <= 5; i++) str(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  str(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  return new Blob(parts as BlobPart[], { type: "application/pdf" });
}

export async function buildCertificatePdf(d: CertData): Promise<Blob> {
  const canvas = document.createElement("canvas");
  await renderCertificate(canvas, d);
  const jpeg = dataUrlToBytes(canvas.toDataURL("image/jpeg", 0.93));
  return jpegToPdf(jpeg, W, H);
}

/** مشاركة الشهادة كملف PDF عبر Web Share API. لو الجهاز ما يدعمش مشاركة الملفات بينزّلها. يرجّع "shared" أو "downloaded". */
export async function shareCertificatePdf(d: CertData): Promise<"shared" | "downloaded" | "cancelled"> {
  const blob = await buildCertificatePdf(d);
  const file = new File([blob], `fahemt-certificate-${d.certNo}.pdf`, { type: "application/pdf" });
  const nav: any = typeof navigator !== "undefined" ? navigator : null;
  if (nav?.share && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: `شهادة إتمام: ${d.courseTitle}`, text: `شهادتي من منصة فهمت. للتحقق: ${SITE_ORIGIN}/verify-certificate?certNo=${d.certNo}` });
      return "shared";
    } catch (e: any) {
      if (e?.name === "AbortError") return "cancelled";
    }
  }
  await downloadCertificatePdf(d);
  return "downloaded";
}

export async function downloadCertificatePdf(d: CertData): Promise<void> {
  const blob = await buildCertificatePdf(d);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `fahemt-certificate-${d.certNo}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
