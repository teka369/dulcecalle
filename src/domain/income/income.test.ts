import { describe, expect, it } from "vitest";
import { monthLabel, parseRatePercent, periodRange, shortDate, topWithOthers, variation } from "./index";

describe("B7 libreta helpers", () => {
  it("period ranges end today (business day)", () => {
    expect(periodRange("hoy", "2026-12-14")).toEqual({ from: "2026-12-14", to: "2026-12-14" });
    expect(periodRange("semana", "2026-12-03")).toEqual({ from: "2026-11-27", to: "2026-12-03" });
    expect(periodRange("mes", "2026-12-14")).toEqual({ from: "2026-12-01", to: "2026-12-14" });
    expect(periodRange("anio", "2026-12-14")).toEqual({ from: "2026-01-01", to: "2026-12-14" });
  });
  it("variation is text", () => {
    expect(variation(112, 100)).toEqual({ text: "▲ 12 %", dir: "up" });
    expect(variation(91, 100)).toEqual({ text: "▼ 9 %", dir: "down" });
    expect(variation(100, 100).text).toBe("= 0 %");
    expect(variation(0, 0).text).toBe("—");
    expect(variation(5, 0).text).toBe("Nuevo");
  });
  it("top 8 + Otras", () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({ label: "C" + i, value: i + 1 }));
    const out = topWithOthers(rows);
    expect(out).toHaveLength(9);
    expect(out[0]).toEqual({ label: "C9", value: 10 });
    expect(out[8]).toEqual({ label: "Otras", value: 3 });
  });
  it("labels and rate parsing", () => {
    expect(monthLabel("2026-12")).toBe("dic 2026");
    expect(shortDate("2026-12-04")).toBe("4 dic");
    expect(parseRatePercent("19")).toBe(1900);
    expect(parseRatePercent("8,5")).toBe(850);
    expect(parseRatePercent("0")).toBeNull();
    expect(parseRatePercent("101")).toBeNull();
    expect(parseRatePercent("abc")).toBeNull();
  });
});
