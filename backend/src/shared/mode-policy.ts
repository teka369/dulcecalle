/**
 * B3 — what each business mode can do. Pure; the server enforces it (ModeGuard
 * and the sales/payment services), the client only hides what is not offered.
 *
 * candy   (Dulcería): everything, exactly as before.
 * fashion (Ropa y calzado): fiado, pagos parciales, saldos y cobros; no combos/preparations.
 * ledger  (Registro de ingresos): no fiado and no inventory.
 * B5: apartados only in fashion.
 * B7: libreta de ingresos only in ledger.
 * BUG-66-1: customers (list, detail, create, edit, portal PIN) in candy and fashion, not ledger.
 */
import { AppError, ERROR_CODES, MESSAGES } from "./errors";

export type BusinessMode = "candy" | "fashion" | "ledger";
export type ModeFeature = "credit" | "inventory" | "preparations" | "variants" | "layaways" | "ingresos" | "customers";

export function modeAllows(mode: BusinessMode | null | undefined, feature: ModeFeature): boolean {
  const m = mode ?? "candy";
  if (feature === "credit") return m === "candy" || m === "fashion";
  if (feature === "preparations") return m === "candy";
  // B4: creating/editing sizes and colors is a fashion feature.
  if (feature === "variants") return m === "fashion";
  // B5: apartados are a fashion feature.
  if (feature === "layaways") return m === "fashion";
  // B7: the libreta de ingresos (entries, tax rates, stats, CSV) is ledger only.
  if (feature === "ingresos") return m === "ledger";
  // BUG-66-1: ledger has no customers (candy and fashion keep them).
  if (feature === "customers") return m !== "ledger";
  return m !== "ledger";
}

export function assertModeAllows(mode: BusinessMode | null | undefined, feature: ModeFeature): void {
  if (modeAllows(mode, feature)) return;
  if (feature === "credit") {
    throw new AppError(ERROR_CODES.CREDIT_NOT_AVAILABLE_FOR_MODE, MESSAGES.creditNotAvailableForMode);
  }
  if (feature === "preparations") {
    if ((mode ?? "candy") === "ledger") {
      throw new AppError(ERROR_CODES.INVENTORY_NOT_AVAILABLE_FOR_MODE, MESSAGES.inventoryNotAvailableForMode);
    }
    throw new AppError(ERROR_CODES.PREPARATIONS_NOT_AVAILABLE_FOR_MODE, MESSAGES.preparationsNotAvailableForMode);
  }
  if (feature === "variants") {
    throw new AppError(ERROR_CODES.VARIANTS_NOT_AVAILABLE_FOR_MODE, MESSAGES.variantsNotAvailableForMode);
  }
  if (feature === "layaways") {
    throw new AppError(ERROR_CODES.APARTADOS_NOT_AVAILABLE_FOR_MODE, MESSAGES.apartadosNotAvailableForMode);
  }
  if (feature === "ingresos") {
    throw new AppError(ERROR_CODES.INGRESOS_NOT_AVAILABLE_FOR_MODE, MESSAGES.ingresosNotAvailableForMode);
  }
  if (feature === "customers") {
    throw new AppError(ERROR_CODES.CUSTOMERS_NOT_AVAILABLE_FOR_MODE, MESSAGES.customersNotAvailableForMode);
  }
  throw new AppError(ERROR_CODES.INVENTORY_NOT_AVAILABLE_FOR_MODE, MESSAGES.inventoryNotAvailableForMode);
}
