import { splitRefundByMethodNet } from "./layaway-refund-split";

const net = (e: number, n: number, t: number) =>
  new Map([
    ["Efectivo", BigInt(e)],
    ["Nequi", BigInt(n)],
    ["Transferencia", BigInt(t)],
  ] as const);
const parts = (p: Array<{ method: string; amount: bigint }>) => p.map((x) => [x.method, Number(x.amount)]);

describe("B5 BUG-60-1 — refund split by method net", () => {
  it("partial: preferred method first, never above its net, then Efectivo → Nequi → Transferencia", () => {
    expect(parts(splitRefundByMethodNet(50_000n, net(30_000, 45_000, 25_000), "Nequi"))).toEqual([["Nequi", 45_000], ["Efectivo", 5_000]]);
    expect(parts(splitRefundByMethodNet(20_000n, net(30_000, 45_000, 25_000), "Nequi"))).toEqual([["Nequi", 20_000]]);
  });
  it("exact: each method gets back exactly its remaining net (void after the return)", () => {
    expect(parts(splitRefundByMethodNet(50_000n, net(25_000, 0, 25_000), "Nequi"))).toEqual([["Efectivo", 25_000], ["Transferencia", 25_000]]);
  });
  it("negative or zero nets are skipped; uncovered rest goes to the preferred method", () => {
    expect(parts(splitRefundByMethodNet(10_000n, net(-5_000, 4_000, 0), "Efectivo"))).toEqual([["Efectivo", 6_000], ["Nequi", 4_000]]);
    expect(splitRefundByMethodNet(0n, net(1, 1, 1), "Nequi")).toEqual([]);
  });
});
