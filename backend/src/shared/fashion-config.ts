/**
 * B4 — fashion settings inside businesses.modes_config:
 *   { fashion: { lowStockThreshold?: int 0..999, sizePresets?: { [category]: string[] } } }
 * Defaults (approved 2026-12-12): threshold 2 per variant; Ropa XS–XL, Calzado 35–44 + Única.
 */
import { AppError, ERROR_CODES } from "./errors";

export const DEFAULT_LOW_STOCK_THRESHOLD = 2;
export const DEFAULT_SIZE_PRESETS: Record<string, string[]> = {
  Ropa: ["XS", "S", "M", "L", "XL"],
  Calzado: ["35", "36", "37", "38", "39", "40", "41", "42", "43", "44", "Única"],
};

function bad(msg: string): never {
  throw new AppError(ERROR_CODES.VALIDATION, msg);
}

/** Validates only the fashion keys; other modes' keys pass through untouched. */
export function assertFashionConfig(cfg: Record<string, unknown>): void {
  const f = cfg.fashion;
  if (f === undefined) return;
  if (f === null || typeof f !== "object" || Array.isArray(f)) bad("Configuración de inventario inválida.");
  const { lowStockThreshold, sizePresets } = f as Record<string, unknown>;
  if (lowStockThreshold !== undefined) {
    if (typeof lowStockThreshold !== "number" || !Number.isInteger(lowStockThreshold) || lowStockThreshold < 0 || lowStockThreshold > 999) {
      bad("El umbral de stock bajo debe ser un número entero entre 0 y 999.");
    }
  }
  if (sizePresets !== undefined) {
    if (sizePresets === null || typeof sizePresets !== "object" || Array.isArray(sizePresets)) bad("Tallas inválidas.");
    const entries = Object.entries(sizePresets as Record<string, unknown>);
    if (entries.length > 30) bad("Demasiadas categorías de tallas.");
    for (const [cat, sizes] of entries) {
      if (!cat.trim() || cat.length > 40) bad("Nombre de categoría inválido.");
      if (!Array.isArray(sizes) || sizes.length > 40 || sizes.some((s) => typeof s !== "string" || !s.trim() || s.length > 20)) {
        bad(`Tallas inválidas en «${cat}».`);
      }
    }
  }
}

/** modesConfig.fashion.lowStockThreshold, or the default 2 when absent or malformed. */
export function fashionLowStockThreshold(modesConfig: unknown): number {
  const f = (modesConfig as { fashion?: { lowStockThreshold?: unknown } } | null)?.fashion;
  const t = f?.lowStockThreshold;
  return typeof t === "number" && Number.isInteger(t) && t >= 0 && t <= 999 ? t : DEFAULT_LOW_STOCK_THRESHOLD;
}
