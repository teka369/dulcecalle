import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("cash express opening UX", () => {
  it("opens in one tap without asking for an opening amount", () => {
    const page = readFileSync("src/app/mas/caja/page.tsx", "utf8");
    expect(page).toContain("cashStore.openCaja()");
    expect(page).toContain("label: CASH_COPY.abrirCaja");
    expect(page).not.toContain("openingRaw");
    expect(page).not.toContain("¿Con cuánto abres?");
    expect(page).not.toContain("<AmountField");
    expect(page).toContain("useRejectedCorrection()");
    expect(page).toContain("{rejected.dialog}");
    expect(page).toContain("rejected.afterSave(() => undefined, 0)");
  });

  it("does not show an invented zero when the opening cash basis is unknown", () => {
    const page = readFileSync("src/app/mas/caja/page.tsx", "utf8");
    expect(page).toContain('summary.expected.efectivo == null ? "Por establecer"');
    expect(page).toContain("El saldo inicial de efectivo todavía no es conocido.");
  });

  it("allows a physical close but skips the difference when no opening basis exists", () => {
    const page = readFileSync("src/app/mas/caja/cerrar/page.tsx", "utf8");
    expect(page).toContain("const expectedEf = summary?.expected.efectivo ?? null;");
    expect(page).toContain("counted != null && expectedEf != null");
    expect(page).toContain("no se calculará una diferencia ficticia");
  });
});
