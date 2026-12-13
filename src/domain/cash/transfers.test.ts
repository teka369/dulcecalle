import { describe, expect, it } from "vitest";
import { transferenciasRecibidas } from "./transfers";

describe("B3 transferencias recibidas", () => {
  it("nets the day's transfer moves and ignores cash and Nequi", () => {
    expect(
      transferenciasRecibidas([
        { direction: "in", method: "Transferencia", amount: 5000 },
        { direction: "in", method: "Efectivo", amount: 3000 },
        { direction: "in", method: "Nequi", amount: 2000 },
        { direction: "out", method: "Transferencia", amount: 1000 },
        { direction: "out", method: "Transferencia", amount: 0 },
      ]),
    ).toBe(4000);
    expect(transferenciasRecibidas([])).toBe(0);
  });
});
