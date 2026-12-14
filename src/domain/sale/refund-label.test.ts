import { describe, expect, it } from "vitest";
import { formatCop } from "@/domain/money";
import { refundLabel } from "./refund-label";

describe("BUG-61-1 refund label", () => {
  it("split refund lists every method with its amount", () => {
    expect(refundLabel({ refundAmount: 50_000, method: "Nequi", refunds: [{ method: "Nequi", amount: 45_000 }, { method: "Efectivo", amount: 5_000 }] }))
      .toBe("Reembolso " + formatCop(45_000) + " Nequi + " + formatCop(5_000) + " Efectivo");
  });
  it("single method (or legacy return without breakdown) keeps the old wording", () => {
    expect(refundLabel({ refundAmount: 50_000, method: "Nequi", refunds: [{ method: "Nequi", amount: 50_000 }] })).toBe("Reembolso " + formatCop(50_000) + " de Nequi");
    expect(refundLabel({ refundAmount: 8_000, method: "Efectivo" })).toBe("Reembolso " + formatCop(8_000) + " de Efectivo");
    expect(refundLabel({ refundAmount: 0, method: null, refunds: [] })).toBe("Sin salida de caja");
  });
});
