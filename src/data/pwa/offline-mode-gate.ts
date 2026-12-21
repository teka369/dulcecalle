/**
 * Which business modes work offline on this device.
 *
 * - candy / fashion: offline-capable. Offline preparation and storage
 *   protection apply.
 * - ledger (registro de ingresos): online-only. Nothing is downloaded for
 *   offline use and storage protection is not requested.
 * - unknown: the business has not loaded yet. Neither starts; both wait
 *   for the business to load (the branding cache fires an event).
 */
import { readCachedBranding } from "./business-branding";

export type OfflineModeGate = "offline-capable" | "online-only" | "unknown";

export function offlineGateForMode(mode: string | null | undefined): OfflineModeGate {
  if (mode === "candy" || mode === "fashion") return "offline-capable";
  if (mode === "ledger") return "online-only";
  return "unknown";
}

export function offlineGateFor(businessId: string | null | undefined): OfflineModeGate {
  return offlineGateForMode(readCachedBranding(businessId)?.mode);
}
