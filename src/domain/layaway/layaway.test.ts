import { describe, expect, it } from "vitest";
import {
  availableUnits,
  cancelSummary,
  checkCreate,
  checkPayment,
  dayChipLabel,
  dayColorIndex,
  deliverBlock,
  derivedState,
  matchesFilter,
  matchesQuery,
  progressPct,
  withAvailableStock,
  type LayawayLike,
} from "./index";

const nb = (s: string) => s.replace(/\u00a0/g, " ");
const L = (o: Partial<LayawayLike>): LayawayLike => ({ status: "activo", total: 100_000, paid: 30_000, balance: 70_000, ...o });

describe("B5 day color (mirrors backend/src/shared/day-color.ts)", () => {
  it("index = daysSinceEpoch mod 7, 0 = jueves", () => {
    expect(dayColorIndex("1970-01-01")).toBe(0);
    expect(dayColorIndex("2026-12-10")).toBe(0);
    expect(dayColorIndex("2026-12-11")).toBe(1);
    expect(dayColorIndex("2026-12-13")).toBe(3);
    expect(dayColorIndex("2026-12-14")).toBe(4);
    expect(dayColorIndex("2026-12-16")).toBe(6);
    expect(dayColorIndex("1969-12-31")).toBe(6);
  });
  it("a week later is the same color; a timestamp suffix is ignored", () => {
    expect(dayColorIndex("2026-12-21")).toBe(dayColorIndex("2026-12-14"));
    expect(dayColorIndex("2026-12-14T23:59:00.000Z")).toBe(4);
  });
  it("day chip «Lu 14»", () => {
    expect(dayChipLabel("2026-12-14")).toBe("Lu 14");
    expect(dayChipLabel("2026-12-13")).toBe("Do 13");
    expect(dayChipLabel("2026-12-19")).toBe("Sá 19");
  });
  it("rejects a non-date", () => {
    expect(() => dayColorIndex("nope")).toThrow();
  });
});

describe("B5 derived states and filters", () => {
  it("Pendiente de pago / Pagado pendiente de entrega are derived from the saldo", () => {
    expect(derivedState(L({}))).toBe("pendiente_pago");
    expect(derivedState(L({ status: "listo", paid: 100_000, balance: 0 }))).toBe("pagado_pendiente_entrega");
    expect(derivedState(L({ status: "entregado", balance: 0 }))).toBe("entregado");
    expect(derivedState(L({ status: "cancelado" }))).toBe("cancelado");
  });
  it("Activos = activo + listo; derived filters only for open ones", () => {
    expect(matchesFilter(L({ status: "listo" }), "activos")).toBe(true);
    expect(matchesFilter(L({ status: "entregado" }), "activos")).toBe(false);
    expect(matchesFilter(L({ status: "listo", balance: 0 }), "pagado_pendiente_entrega")).toBe(true);
    expect(matchesFilter(L({ status: "entregado", balance: 0 }), "pagado_pendiente_entrega")).toBe(false);
    expect(matchesFilter(L({ status: "cancelado" }), "cancelados")).toBe(true);
    expect(matchesFilter(L({ status: "cancelado" }), "todos")).toBe(true);
  });
  it("search by name, phone or number", () => {
    const row = { customerName: "Laura Gómez", phone: "3001234567", number: "SG-AP-000012" };
    expect(matchesQuery(row, "laura")).toBe(true);
    expect(matchesQuery(row, "300123")).toBe(true);
    expect(matchesQuery(row, "ap-000012")).toBe(true);
    expect(matchesQuery(row, "pedro")).toBe(false);
  });
  it("progress bar", () => {
    expect(progressPct({ total: 100_000, paid: 30_000 })).toBe(30);
    expect(progressPct({ total: 0, paid: 0 })).toBe(0);
  });
});

describe("B5 action rules", () => {
  it("Entregar needs saldo 0, with the visible reason", () => {
    expect(nb(deliverBlock(L({}))!)).toBe("Falta $ 70.000 · Abona el saldo para entregar");
    expect(deliverBlock(L({ status: "listo", paid: 100_000, balance: 0 }))).toBeNull();
    expect(deliverBlock(L({ status: "entregado", balance: 0 }))).toBe("Este apartado ya fue entregado.");
  });
  it("create: name, deposit > 0 and ≤ total, due date not in the past", () => {
    const base = { customerName: "Ana", total: 100_000, deposit: 10_000, dueDate: null, today: "2026-12-13" };
    expect(checkCreate(base)).toEqual({ ok: true });
    expect(checkCreate({ ...base, customerName: " " }).ok).toBe(false);
    expect(checkCreate({ ...base, deposit: 0 }).ok).toBe(false);
    expect(checkCreate({ ...base, deposit: 100_000 })).toEqual({ ok: true });
    expect(checkCreate({ ...base, deposit: 100_001 }).ok).toBe(false);
    expect(checkCreate({ ...base, dueDate: "2026-12-12" }).ok).toBe(false);
  });
  it("abono ≤ saldo", () => {
    expect(checkPayment(70_000, 70_000)).toEqual({ ok: true });
    expect(checkPayment(70_000, 70_001).ok).toBe(false);
    expect(checkPayment(70_000, 0).ok).toBe(false);
  });
  it("cancel: refund 0..paid; retention needs a reason; summary text", () => {
    const zero = cancelSummary(30_000, 0, "");
    expect(nb(zero.text)).toBe("Reembolso $ 0 · Retenido $ 30.000");
    expect(zero).toMatchObject({ valid: true, retained: 30_000, needsReason: true, canConfirm: false });
    expect(cancelSummary(30_000, 0, "No volvió").canConfirm).toBe(true);
    expect(cancelSummary(30_000, 30_000, "")).toMatchObject({ retained: 0, needsReason: false, canConfirm: true });
    expect(cancelSummary(30_000, 30_001, "x")).toMatchObject({ valid: false, canConfirm: false });
  });
});

describe("B5 available stock", () => {
  it("available = stock − reserved, never negative", () => {
    expect(availableUnits({ stock: 3, reserved: 2 })).toBe(1);
    expect(availableUnits({ stock: 1, reserved: 2 })).toBe(0);
    expect(availableUnits({ stock: 4 })).toBe(4);
  });
  it("withAvailableStock maps product and variants; untouched without reservations", () => {
    const p = { id: "p", stock: 3, reserved: 2, variants: [{ id: "s", stock: 2, reserved: 2 }, { id: "m", stock: 1 }] };
    expect(withAvailableStock(p)).toMatchObject({ stock: 1, variants: [{ id: "s", stock: 0 }, { id: "m", stock: 1 }] });
    const q = { id: "q", stock: 3, variants: [{ id: "s", stock: 3 }] };
    expect(withAvailableStock(q)).toBe(q);
  });
});
