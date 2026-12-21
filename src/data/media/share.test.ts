import { describe, expect, it, vi } from "vitest";
import { shareOrDownload } from "./share";

const file = new File([new Uint8Array([1, 2, 3])], "catalogo-tenis.jpg", { type: "image/jpeg" });

describe("B4.2 share: Web Share with files, download as fallback", () => {
  it("shares the file when the browser accepts files", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const download = vi.fn();
    const out = await shareOrDownload(file, "Tenis", { nav: { canShare: () => true, share }, download });
    expect(out).toBe("shared");
    expect(share).toHaveBeenCalledWith({ files: [file], title: "Tenis" });
    expect(download).not.toHaveBeenCalled();
  });
  it("no support (desktop): downloads the file", async () => {
    const download = vi.fn();
    expect(await shareOrDownload(file, "Tenis", { nav: {}, download })).toBe("downloaded");
    expect(await shareOrDownload(file, "Tenis", { nav: null, download })).toBe("downloaded");
    expect(await shareOrDownload(file, "Tenis", { nav: { canShare: () => false, share: vi.fn() }, download })).toBe("downloaded");
    expect(download).toHaveBeenCalledTimes(3);
  });
  it("the user cancelling the share sheet does nothing (no download, no error)", async () => {
    const download = vi.fn();
    const abort = Object.assign(new Error("cancelled"), { name: "AbortError" });
    expect(await shareOrDownload(file, "T", { nav: { canShare: () => true, share: vi.fn().mockRejectedValue(abort) }, download })).toBe("cancelled");
    expect(download).not.toHaveBeenCalled();
  });
  it("any other share failure falls back to the download", async () => {
    const download = vi.fn();
    expect(await shareOrDownload(file, "T", { nav: { canShare: () => true, share: vi.fn().mockRejectedValue(new Error("boom")) }, download })).toBe("downloaded");
    expect(download).toHaveBeenCalledWith(file);
  });
});
