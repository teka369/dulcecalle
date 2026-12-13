/**
 * B3 — what each business mode can do. Pure; the server enforces it (ModeGuard
 * and the sales/payment services), the client only hides what is not offered.
 *
 * candy   (Dulcería): everything, exactly as before.
 * fashion (Ropa y calzado): no fiado / crédito / saldos / pagos parciales.
 * ledger  (Registro de ingresos): no fiado and no inventory.
 */
import { AppError, ERROR_CODES, MESSAGES } from "./errors";

export type BusinessMode = "candy" | "fashion" | "ledger";
export type ModeFeature = "credit" | "inventory";

export function modeAllows(mode: BusinessMode | null | undefined, feature: ModeFeature): boolean {
  const m = mode ?? "candy";
  if (feature === "credit") return m === "candy";
  return m !== "ledger";
}

export function assertModeAllows(mode: BusinessMode | null | undefined, feature: ModeFeature): void {
  if (modeAllows(mode, feature)) return;
  if (feature === "credit") {
    throw new AppError(ERROR_CODES.CREDIT_NOT_AVAILABLE_FOR_MODE, MESSAGES.creditNotAvailableForMode);
  }
  throw new AppError(ERROR_CODES.INVENTORY_NOT_AVAILABLE_FOR_MODE, MESSAGES.inventoryNotAvailableForMode);
}
