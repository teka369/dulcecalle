/**
 * Phase 8 — Independent 9:16 (1080×1920) WhatsApp Status card generator.
 * Pure Canvas 2D on device. Zero Cloudinary upload, zero internal data, ZERO platform brand.
 * Leaves the 4:5 share-image.ts generator 100% intact.
 */
import { formatCop } from "@/domain/money";
import type { UnitKind } from "@/domain/inventory/catalog";
import { loadImage, wrapLines } from "./share-image";
import { transformUrl } from "./urls";

export const STATUS_MAX_BYTES = 1_500_000;
const W = 1080;
const H = 1920;
const PHOTO_H = 1160;
const PANEL_BG = "#10201E";
const PLACEHOLDER_BG = "#EFEFEC";
const PLACEHOLDER_INK = "#5B606B";
const FONT = "Inter, Manrope, system-ui, sans-serif";

export type StatusColorChip = { label: string; css: string; known: boolean };

export type StatusCardData = {
  productName: string;
  price: number;
  unitKind: UnitKind;
  /** Short labels like «39 · 4 pares» or «M · 2 unidades». */
  sizes: string[];
  colors: StatusColorChip[];
  lowStock: boolean;
  soldOut: boolean;
  availability: string;
  businessName: string | null;
  logoUrl: string | null;
  photoUrl: string | null;
  productInitials: string;
  businessInitials: string;
};

export type StatusImage = {
  blob: Blob;
  width: number;
  height: number;
  quality: number;
  photoFailed: boolean;
};

function coverRect(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
) {
  const s = Math.max(dw / img.naturalWidth, dh / img.naturalHeight);
  const w = img.naturalWidth * s;
  const h = img.naturalHeight * s;
  ctx.drawImage(img, dx + (dw - w) / 2, dy + (dh - h) / 2, w, h);
}

function layoutChips(
  measure: (text: string) => number,
  labels: string[],
  maxWidth: number,
  padX: number,
  gap: number,
  maxRows: number,
): string[][] {
  if (labels.length === 0) return [];
  const chipW = (t: string) => measure(t) + padX * 2;
  const rows: string[][] = [[]];
  let rowW = 0;

  for (let i = 0; i < labels.length; i++) {
    const label = labels[i]!;
    const w = chipW(label);
    const cur = rows[rows.length - 1]!;
    const needed = cur.length === 0 ? w : rowW + gap + w;
    if (needed <= maxWidth) {
      cur.push(label);
      rowW = needed;
    } else if (rows.length < maxRows) {
      rows.push([label]);
      rowW = w;
    } else {
      // Overflow on last row: replace/append "+N más"
      let remaining = labels.length - i;
      while (cur.length > 0) {
        const moreLabel = `+${remaining} más`;
        const mw = chipW(moreLabel);
        const curWidth = cur.reduce((acc, t, idx) => acc + chipW(t) + (idx > 0 ? gap : 0), 0);
        if (curWidth + gap + mw <= maxWidth) {
          cur.push(moreLabel);
          return rows;
        }
        cur.pop();
        remaining += 1;
      }
      cur.push(`+${remaining} más`);
      return rows;
    }
  }
  return rows;
}

function draw(
  d: StatusCardData,
  photo: HTMLImageElement | null,
  logo: HTMLImageElement | null,
  scale: number,
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(W * scale);
  canvas.height = Math.round(H * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas-2d");
  ctx.scale(scale, scale);

  // 1. Photo region (0..1160)
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, PHOTO_H);
  ctx.clip();
  if (photo) {
    coverRect(ctx, photo, 0, 0, W, PHOTO_H);
  } else {
    ctx.fillStyle = PLACEHOLDER_BG;
    ctx.fillRect(0, 0, W, PHOTO_H);
    ctx.fillStyle = PLACEHOLDER_INK;
    ctx.font = `600 220px ${FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(d.productInitials || "·", W / 2, 560);
  }
  ctx.restore();

  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";

  // 2. Store header pill (y 176, h 108, max w 640) — omitted if no businessName
  const bizName = d.businessName?.trim() ?? "";
  if (bizName) {
    ctx.font = `600 40px ${FONT}`;
    const maxTextW = 640 - 152 - 32;
    const fitName = wrapLines((t) => ctx.measureText(t).width, bizName, maxTextW, 1)[0] ?? bizName;
    const nameW = ctx.measureText(fitName).width;
    ctx.font = `400 26px ${FONT}`;
    const dateW = ctx.measureText(d.availability).width;
    const pillW = Math.min(640, Math.max(320, 152 + Math.max(nameW, dateW) + 32));

    ctx.fillStyle = "rgba(16,32,30,0.82)";
    ctx.beginPath();
    ctx.roundRect(40, 176, pillW, 108, 54);
    ctx.fill();

    // 76x76 avatar at x 56, y 192
    if (logo) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(56, 192, 76, 76, 20);
      ctx.clip();
      coverRect(ctx, logo, 56, 192, 76, 76);
      ctx.restore();
    } else {
      ctx.fillStyle = "rgba(255,255,255,0.92)";
      ctx.beginPath();
      ctx.roundRect(56, 192, 76, 76, 20);
      ctx.fill();
      ctx.fillStyle = PLACEHOLDER_INK;
      ctx.font = `600 34px ${FONT}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(d.businessInitials || "·", 56 + 38, 192 + 38);
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
    }

    ctx.fillStyle = "#FFFFFF";
    ctx.font = `600 40px ${FONT}`;
    ctx.fillText(fitName, 152, 232);

    ctx.fillStyle = "rgba(255,255,255,0.88)";
    ctx.font = `400 26px ${FONT}`;
    ctx.fillText(d.availability, 152, 268);
  }

  // 3. Low-stock badge (top-right, right 48, y 196, h 64)
  if (d.lowStock && !d.soldOut) {
    const label = "Últimas unidades";
    ctx.font = `700 32px ${FONT}`;
    const bw = ctx.measureText(label).width + 48;
    const bx = W - 48 - bw;
    ctx.fillStyle = "#F8EBCF";
    ctx.beginPath();
    ctx.roundRect(bx, 196, bw, 64, 32);
    ctx.fill();
    ctx.fillStyle = "#8A5A00";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, bx + bw / 2, 196 + 32);
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
  }

  // 4. Bottom solid panel (y 1160..1920), content kept <= y 1720
  ctx.fillStyle = PANEL_BG;
  ctx.fillRect(0, PHOTO_H, W, H - PHOTO_H);

  const marginX = 64;
  const usableW = W - marginX * 2; // 952

  // Name (68px/600, line-height 74, max 2 lines, 1st baseline y 1250)
  ctx.fillStyle = "#FFFFFF";
  ctx.font = `600 68px ${FONT}`;
  const nameLines = wrapLines((t) => ctx.measureText(t).width, d.productName, usableW, 2);
  nameLines.forEach((line, i) => {
    ctx.fillText(line, marginX, 1250 + i * 74);
  });
  const lastNameBaseline = 1250 + Math.max(0, nameLines.length - 1) * 74;

  // Price (84px/700, baseline = lastNameBaseline + 106)
  const priceBaseline = lastNameBaseline + 106;
  ctx.font = `700 84px ${FONT}`;
  ctx.fillText(formatCop(d.price), marginX, priceBaseline);

  // Legend + Size chips
  let nextY = priceBaseline + 66;
  if (d.sizes.length > 0) {
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.font = `500 30px ${FONT}`;
    const legend = d.unitKind === "par" ? "Talla · pares disponibles" : "Talla · unidades disponibles";
    ctx.fillText(legend, marginX, nextY);

    ctx.font = `600 38px ${FONT}`;
    const chipRows = layoutChips((t) => ctx.measureText(t).width, d.sizes, usableW, 24, 16, 2);
    const chipTop0 = nextY + 20;
    chipRows.forEach((row, rIdx) => {
      const cy = chipTop0 + rIdx * (64 + 16);
      let cx = marginX;
      for (const chip of row) {
        const cw = ctx.measureText(chip).width + 48;
        ctx.fillStyle = "rgba(255,255,255,0.14)";
        ctx.strokeStyle = "rgba(255,255,255,0.28)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(cx, cy, cw, 64, 32);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = "#FFFFFF";
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(chip, cx + 24, cy + 32);
        cx += cw + 16;
      }
    });
    ctx.textBaseline = "alphabetic";
    nextY = chipTop0 + chipRows.length * 64 + Math.max(0, chipRows.length - 1) * 16 + 56;
  }

  // Colors line (omitted if exceeds y 1712 or empty)
  if (d.colors.length > 0 && nextY <= 1712) {
    ctx.font = `500 32px ${FONT}`;
    let cx = marginX;
    let shownCount = 0;
    for (let i = 0; i < d.colors.length; i++) {
      const c = d.colors[i]!;
      const labelW = ctx.measureText(c.label).width;
      const itemW = 28 + 12 + labelW + 28;
      const remaining = d.colors.length - i;
      const moreW = remaining > 1 ? ctx.measureText(`+${remaining}`).width + 16 : 0;
      if (cx + itemW + moreW > marginX + usableW && shownCount > 0) {
        ctx.fillStyle = "rgba(255,255,255,0.9)";
        ctx.fillText(`+${remaining}`, cx, nextY);
        break;
      }
      // 28px dot centered vertically on text
      const dotY = nextY - 10;
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx + 14, dotY, 14, 0, Math.PI * 2);
      if (c.known && !c.css.includes("gradient")) {
        ctx.fillStyle = c.css;
        ctx.fill();
      } else {
        ctx.fillStyle = "rgba(255,255,255,0.2)";
        ctx.fill();
      }
      ctx.strokeStyle = "rgba(255,255,255,0.7)";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = "rgba(255,255,255,0.9)";
      ctx.fillText(c.label, cx + 40, nextY);
      cx += itemW;
      shownCount += 1;
    }
  }

  return canvas;
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), type, quality));
}

export async function renderStatusImage(d: StatusCardData): Promise<StatusImage> {
  if (typeof document !== "undefined" && document.fonts?.ready) {
    await document.fonts.ready.catch(() => undefined);
  }
  let photoFailed = false;
  let photo: HTMLImageElement | null = null;
  if (d.photoUrl) {
    try {
      photo = await loadImage(transformUrl(d.photoUrl, "w_1080,h_1160,c_fill,g_auto,q_auto,f_jpg"));
    } catch {
      photoFailed = true;
    }
  }
  const logo = d.logoUrl ? await loadImage(d.logoUrl).catch(() => null) : null;
  const attempts: Array<{ scale: number; quality: number }> = [
    { scale: 1, quality: 0.88 },
    { scale: 1, quality: 0.8 },
    { scale: 0.8, quality: 0.8 },
  ];
  let last: StatusImage | null = null;
  for (const a of attempts) {
    let canvas: HTMLCanvasElement;
    try {
      canvas = draw(d, photo, logo, a.scale);
    } catch {
      canvas = draw(d, null, null, a.scale);
      photoFailed = photoFailed || !!d.photoUrl;
    }
    let blob: Blob | null = null;
    try {
      blob = await toBlob(canvas, "image/jpeg", a.quality);
    } catch {
      blob = null;
    }
    if (!blob) {
      canvas = draw(d, null, null, a.scale);
      photoFailed = photoFailed || !!d.photoUrl;
      blob = (await toBlob(canvas, "image/jpeg", a.quality)) ?? (await toBlob(canvas, "image/png"));
    }
    if (!blob) throw new Error("encode");
    last = { blob, width: canvas.width, height: canvas.height, quality: a.quality, photoFailed };
    if (blob.size <= STATUS_MAX_BYTES) return last;
  }
  return last!;
}

export function statusFileName(productName: string): string {
  const slug = productName
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `estado-${slug || "producto"}.jpg`;
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function shareOrDownloadStatus(
  blob: Blob,
  fileName: string,
  title: string,
): Promise<"shared" | "downloaded" | "cancelled"> {
  const file = new File([blob], fileName, { type: blob.type || "image/jpeg" });
  const nav = typeof navigator !== "undefined" ? navigator : null;
  if (nav && typeof nav.canShare === "function" && typeof nav.share === "function") {
    try {
      if (nav.canShare({ files: [file] })) {
        await nav.share({ files: [file], title });
        return "shared";
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return "cancelled";
    }
  }
  downloadBlob(blob, fileName);
  return "downloaded";
}
