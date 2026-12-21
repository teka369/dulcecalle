import { afterEach, describe, expect, it, vi } from "vitest";
import { IMAGE_LOAD_TIMEOUT_MS, SHARE_FOOTER_TEXT, loadImage, shareFileName, shareSizeCells, wrapLines } from "./share-image";

class FakeImage {
  static last: FakeImage | null = null;
  crossOrigin: string | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private _src = "";
  constructor() {
    FakeImage.last = this;
  }
  set src(v: string) {
    this._src = v;
  }
  get src() {
    return this._src;
  }
}

describe("share card image loading (Cloudinary CORS)", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  it("requests every image with crossOrigin=anonymous so the canvas is never tainted", async () => {
    vi.stubGlobal("Image", FakeImage);
    const p = loadImage("https://res.cloudinary.com/demo/image/upload/x.png");
    expect(FakeImage.last?.crossOrigin).toBe("anonymous");
    FakeImage.last?.onload?.();
    await expect(p).resolves.toBe(FakeImage.last);
  });
  it("rejects on a load error (so the card falls back to the placeholder)", async () => {
    vi.stubGlobal("Image", FakeImage);
    const p = loadImage("https://res.cloudinary.com/demo/image/upload/x.png");
    FakeImage.last?.onerror?.();
    await expect(p).rejects.toThrow("image");
  });
  it("gives up on a stalled image instead of freezing Compartir", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("Image", FakeImage);
    const p = loadImage("https://res.cloudinary.com/demo/image/upload/x.png");
    const assertion = expect(p).rejects.toThrow("image-timeout");
    await vi.advanceTimersByTimeAsync(IMAGE_LOAD_TIMEOUT_MS + 1);
    await assertion;
  });
});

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

describe("share card brand (VENTIKA-DISENO §3.3)", () => {
  it("has a discreet «Hecho con VENTIKA» footer and never falls back to a platform/business chip", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("src/data/media/share-image.ts", "utf8");
    expect(SHARE_FOOTER_TEXT).toBe("Hecho con VENTIKA");
    expect(src).toContain("drawPlatformFooter(ctx)");
    expect(src).not.toMatch(/Sistema de gesti/);
    expect(src).not.toMatch(/\|\| "VENTIKA"/);
    // the scrim is brand tinted, not pure black
    expect(src).toContain("rgba(8,18,16,0.72)");
  });
});
