/**
 * Offline-preparation chip visibility.
 *
 * In the normal state (nothing running, nothing failed) the app shows no
 * chip: «Listo» is noise. The chip appears only while a preparation is
 * running, or when it failed and needs attention. The detail panel and the
 * manual «Actualizar preparación offline» button live in Más → Datos.
 */
export type PrepChipPhase = "idle" | "preparing" | "ready" | "failed";

export function prepChipVisible(phase: PrepChipPhase): boolean {
  return phase === "preparing" || phase === "failed";
}
