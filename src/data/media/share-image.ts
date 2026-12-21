/**
 * B4.2 §5 — the shareable catalog card, drawn on the device with Canvas 2D:
 * 1080×1350 (4:5) JPEG q0.85, ≤ 1 MB (then q0.75, then 864×1080). Only public data:
 * name, price, AVAILABLE sizes and the availability date. Never cost, physical stock,
 * apartados, SKU or customers.
 */
import { formatCop } from "@/domain/money";
import { transformUrl } from "./urls";

export const SHARE_MAX_BYTES = 1_000_000;
const W = 1080;
const H = 1350;
const PLACEHOLDER_BG = "#EFEFEC";
const PLACEHOLDER_INK = "#5B606B";
const FONT = "Inter, Manrope, system-ui, sans-serif";

export type ShareCardData = {
  productName: string;
  price: number;
  /** Long share labels of the AVAILABLE sizes, e.g. «Talla 39 · 4 pares». */
  sizes: string[];
  soldOut: boolean;
  /** «Disponibilidad al 13/12/2026». */
  availability: string;
  businessName: string | null;
  logoUrl: string | null;
  photoUrl: string | null;
  productInitials: string;
  businessInitials: string;
};

export type ShareImage = { blob: Blob; width: number; height: number; quality: number; photoFailed: boolean };

/** A stalled photo/logo must not freeze «Compartir»: after this the card is drawn without it. */
export const IMAGE_LOAD_TIMEOUT_MS = 10_000;

/**
 * crossOrigin="anonymous" keeps the canvas untainted (Cloudinary sends
 * Access-Control-Allow-Origin: *); the service worker never serves an opaque
 * cached copy to this CORS request (see data/pwa/cloudinary-cache.ts).
 */
export function loadImage(url: string, timeoutMs = IMAGE_LOAD_TIMEOUT_MS): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const timer = setTimeout(() => {
      img.onload = null;
      img.onerror = null;
      reject(new Error("image-timeout"));
    }, timeoutMs);
    img.crossOrigin = "anonymous";
    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      reject(new Error("image"));
    };
    img.src = url;
  });
}

function cover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, w: number, h: number) {
  const s = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const dw = img.naturalWidth * s;
  const dh = img.naturalHeight * s;
  ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
}

/** Up to `max` lines that fit `width`; the last one ends in «…» when cut. */
export function wrapLines(measure: (t: string) => number, text: string, width: number, max: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (let i = 0; i < words.length; i++) {
    const next = cur ? cur + " " + words[i] : words[i]!;
    if (measure(next) <= width || !cur) {
      cur = next;
      continue;
    }
    lines.push(cur);
    cur = words[i]!;
    if (lines.length === max) {
      cur = "";
      const rest = words.slice(i).join(" ");
      let last = lines[max - 1]! + " " + rest;
      while (last.length > 1 && measure(last + "…") > width) last = last.slice(0, -1);
      lines[max - 1] = last.trimEnd() + "…";
      return lines;
    }
  }
  if (cur) lines.push(cur);
  return lines.slice(0, max);
}

/** The 6 size cells: all when ≤ 6, else 5 + «+N tallas más». */
export function shareSizeCells(sizes: string[]): string[] {
  if (sizes.length <= 6) return sizes;
  return [...sizes.slice(0, 5), `+${sizes.length - 5} tallas más`];
}

/** The 4 paths of the official isotipo (viewBox 256), bbox x 31–227 · y 20–222. */
const ISOTIPO_PATHS = [
  "M31 106 L75 106 L129 178 L183 106 L227 106 L142 222 L116 222 Z",
  "M53 61 L188 61 L188 91 L72 91 Z",
  "M83 20 L218 20 L218 50 L102 50 Z",
  "M31 144 L66 144 L106 198 L88 222 L31 177 Z",
];
export const SHARE_FOOTER_TEXT = "Hecho con VENTIKA";

/**
 * VENTIKA-DISENO §3.3: discreet footer, right-aligned at x = 1016, same baseline as the date (y = 1300):
 * monochrome 32 px isotipo + «Hecho con VENTIKA» in white at 72 %. The business brand stays on top.
 */
function drawPlatformFooter(ctx: CanvasRenderingContext2D) {
  ctx.save();
  ctx.shadowColor = "transparent";
  ctx.fillStyle = "rgba(255,255,255,0.72)";
  ctx.font = `500 24px ${FONT}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  const spaced = ctx as CanvasRenderingContext2D & { letterSpacing?: string };
  if ("letterSpacing" in spaced) spaced.letterSpacing = "1px";
  const textW = ctx.measureText(SHARE_FOOTER_TEXT).width;
  const right = 1016;
  const textX = right - textW;
  ctx.fillText(SHARE_FOOTER_TEXT, textX, 1300);
  if (typeof Path2D !== "undefined") {
    const k = 0.16; // 256-unit isotipo → ≈ 32 px
    const markX = textX - 10 - 196 * k;
    ctx.translate(markX - 31 * k, 1272 - 20 * k);
    ctx.scale(k, k);
    for (const p of ISOTIPO_PATHS) ctx.fill(new Path2D(p));
  }
  ctx.restore();
}

async function draw(d: ShareCardData, photo: HTMLImageElement | null, logo: HTMLImageElement | null, scale: number): Promise<HTMLCanvasElement> {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(W * scale);
  canvas.height = Math.round(H * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas");
  ctx.scale(scale, scale);
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, W, H);
  if (photo) cover(ctx, photo, W, H);
  else {
    ctx.fillStyle = PLACEHOLDER_BG;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = PLACEHOLDER_INK;
    ctx.font = `600 160px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(d.productInitials || "·", W / 2, H * 0.42);
  }
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  // header band for the business name
  const top = ctx.createLinearGradient(0, 0, 0, 200);
  top.addColorStop(0, "rgba(8,18,16,0.55)");
  top.addColorStop(1, "rgba(8,18,16,0)");
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, W, 200);
  // No business name → no header chip and no platform fallback: the card never impersonates a business.
  const name = d.businessName?.trim() ?? "";
  if (name && logo) {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(48, 16, 88, 88, 20);
    ctx.clip();
    cover(ctx, logo, 88, 88);
    ctx.restore();
  } else if (name) {
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    ctx.beginPath();
    ctx.roundRect(48, 16, 88, 88, 20);
    ctx.fill();
    ctx.fillStyle = PLACEHOLDER_INK;
    ctx.font = `600 36px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(d.businessInitials || "·", 92, 60);
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
  }
  if (name) {
    ctx.fillStyle = "#FFFFFF";
    ctx.font = `600 40px ${FONT}`;
    ctx.fillText(wrapLines((t) => ctx.measureText(t).width, name, W - 160 - 64, 1)[0] ?? name, 160, 74);
  }
  // bottom gradient: transparent → brand-tinted near-black 0.72
  const g = ctx.createLinearGradient(0, 760, 0, H);
  g.addColorStop(0, "rgba(8,18,16,0)");
  g.addColorStop(0.3, "rgba(8,18,16,0.65)");
  g.addColorStop(1, "rgba(8,18,16,0.72)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 760, W, H - 760);
  ctx.shadowColor = "rgba(0,0,0,0.6)";
  ctx.shadowBlur = 2;
  ctx.shadowOffsetY = 1;
  ctx.fillStyle = "#FFFFFF";
  ctx.font = `600 64px ${FONT}`;
  const lines = wrapLines((t) => ctx.measureText(t).width, d.productName, W - 128, 2);
  const nameTop = lines.length > 1 ? 880 : 940;
  lines.forEach((l, i) => ctx.fillText(l, 64, nameTop + 56 + i * 64 - (lines.length > 1 ? 56 : 0)));
  ctx.font = `700 60px ${FONT}`;
  ctx.fillText(formatCop(d.price), 64, 1056);
  if (d.soldOut) {
    ctx.font = `600 48px ${FONT}`;
    ctx.fillText("Agotado", 64, 1150);
  } else if (d.sizes.length > 0) {
    ctx.font = `500 34px ${FONT}`;
    shareSizeCells(d.sizes).forEach((label, i) => {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const x = 64 + col * ((W - 128) / 2);
      const fit = wrapLines((t) => ctx.measureText(t).width, label, (W - 128) / 2 - 16, 1)[0] ?? label;
      ctx.fillText(fit, x, 1124 + row * 52);
    });
  }
  ctx.font = `400 26px ${FONT}`;
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.fillText(d.availability, 64, 1300);
  drawPlatformFooter(ctx);
  return canvas;
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), type, quality));
}

export async function renderShareImage(d: ShareCardData): Promise<ShareImage> {
  if (typeof document !== "undefined" && document.fonts?.ready) await document.fonts.ready.catch(() => undefined);
  let photoFailed = false;
  let photo: HTMLImageElement | null = null;
  if (d.photoUrl) {
    try {
      photo = await loadImage(transformUrl(d.photoUrl, "w_1080,h_1350,c_fill,q_auto,f_jpg"));
    } catch {
      photoFailed = true;
    }
  }
  const logo = d.logoUrl ? await loadImage(d.logoUrl).catch(() => null) : null;
  const attempts: Array<{ scale: number; quality: number }> = [
    { scale: 1, quality: 0.85 },
    { scale: 1, quality: 0.75 },
    { scale: 0.8, quality: 0.75 },
  ];
  let last: ShareImage | null = null;
  for (const a of attempts) {
    let canvas: HTMLCanvasElement;
    try {
      canvas = await draw(d, photo, logo, a.scale);
    } catch {
      // a tainted logo/photo: draw again without the external images
      canvas = await draw(d, null, null, a.scale);
      photoFailed = photoFailed || !!d.photoUrl;
    }
    let blob: Blob | null = null;
    try {
      blob = await toBlob(canvas, "image/jpeg", a.quality);
    } catch {
      blob = null;
    }
    if (!blob) {
      canvas = await draw(d, null, null, a.scale);
      photoFailed = photoFailed || !!d.photoUrl;
      blob = (await toBlob(canvas, "image/jpeg", a.quality)) ?? (await toBlob(canvas, "image/png"));
    }
    if (!blob) throw new Error("encode");
    last = { blob, width: canvas.width, height: canvas.height, quality: a.quality, photoFailed };
    if (blob.size <= SHARE_MAX_BYTES) return last;
  }
  return last!;
}

/** «catalogo-tenis-runner.jpg». */
export function shareFileName(productName: string): string {
  const slug = productName
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `catalogo-${slug || "producto"}.jpg`;
}
