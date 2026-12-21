import { describe, expect, it } from "vitest";
import { shareFileName, shareSizeCells, wrapLines } from "./share-image";

describe("B4.2 share image helpers", () => {
  it("6 size cells max: 5 + «+N tallas más»", () => {
    expect(shareSizeCells(["a", "b", "c"])).toEqual(["a", "b", "c"]);
    expect(shareSizeCells(["1", "2", "3", "4", "5", "6", "7", "8"])).toEqual(["1", "2", "3", "4", "5", "+3 tallas más"]);
  });
  it("names wrap to 2 lines and end in «…» when cut", () => {
    const m = (t: string) => t.length * 10;
    expect(wrapLines(m, "Tenis Runner", 200, 2)).toEqual(["Tenis Runner"]);
    const long = wrapLines(m, "Tenis Runner edición limitada color blanco con suela", 160, 2);
    expect(long).toHaveLength(2);
    expect(long[1]!.endsWith("…")).toBe(true);
  });
  it("file name is a safe slug", () => {
    expect(shareFileName("Tenis Runner Ñandú")).toBe("catalogo-tenis-runner-nandu.jpg");
    expect(shareFileName("¡¡!!")).toBe("catalogo-producto.jpg");
  });
});
