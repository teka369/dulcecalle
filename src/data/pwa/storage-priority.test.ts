import { describe, expect, it, vi } from "vitest";
import { prepChipVisible } from "./prep-visibility";
import { offlineGateForMode } from "./offline-mode-gate";
import {
  EXPENDABLE_CACHE_NAMES,
  STORAGE_KEEP_PRIORITY,
  freeExpendableCaches,
  isQuotaExceededError,
} from "./storage-priority";

describe("storage conservation priority", () => {
  it("orders unsynced operations, recovery records, working data, histories, then caches", () => {
    expect(STORAGE_KEEP_PRIORITY.map((r) => r.id)).toEqual([
      "unsynced-operations",
      "recovery-records",
      "working-data",
      "cached-history",
      "expendable-caches",
    ]);
    expect(STORAGE_KEEP_PRIORITY.map((r) => r.rank)).toEqual([1, 2, 3, 4, 5]);
  });

  it("only the last rank is ever expendable", () => {
    expect(STORAGE_KEEP_PRIORITY.filter((r) => r.expendable).map((r) => r.rank)).toEqual([5]);
  });

  it("the cleanup deletes only rebuildable image caches, never documents", async () => {
    expect(EXPENDABLE_CACHE_NAMES).toEqual(["cloudinary-images"]);
    const del = vi.fn(async () => true);
    expect(await freeExpendableCaches({ delete: del })).toBe(1);
    expect(del).toHaveBeenCalledTimes(1);
    expect(del).toHaveBeenCalledWith("cloudinary-images");
    expect(del).not.toHaveBeenCalledWith("documents");
  });

  it("cleanup is best-effort and tolerates a missing Cache Storage", async () => {
    expect(await freeExpendableCaches(undefined)).toBe(0);
    expect(await freeExpendableCaches({ delete: async () => { throw new Error("x"); } })).toBe(0);
  });

  it("recognises quota errors from the browser, Dexie and legacy codes", () => {
    expect(isQuotaExceededError(Object.assign(new Error("x"), { name: "QuotaExceededError" }))).toBe(true);
    expect(isQuotaExceededError({ name: "AbortError", inner: { name: "QuotaExceededError" } })).toBe(true);
    expect(isQuotaExceededError({ code: 22 })).toBe(true);
    expect(isQuotaExceededError(new Error("The quota has been exceeded"))).toBe(true);
    expect(isQuotaExceededError(new Error("Network down"))).toBe(false);
    expect(isQuotaExceededError(null)).toBe(false);
    expect(isQuotaExceededError("QuotaExceededError")).toBe(false);
  });
});

describe("offline chip visibility (Inicio stays clean)", () => {
  it("shows nothing when idle or ready", () => {
    expect(prepChipVisible("idle")).toBe(false);
    expect(prepChipVisible("ready")).toBe(false);
  });
  it("shows only while preparing or when it failed", () => {
    expect(prepChipVisible("preparing")).toBe(true);
    expect(prepChipVisible("failed")).toBe(true);
  });
});

describe("offline mode gate", () => {
  it("candy and fashion work offline, ledger is online-only, unknown waits", () => {
    expect(offlineGateForMode("candy")).toBe("offline-capable");
    expect(offlineGateForMode("fashion")).toBe("offline-capable");
    expect(offlineGateForMode("ledger")).toBe("online-only");
    expect(offlineGateForMode(null)).toBe("unknown");
    expect(offlineGateForMode("whatever")).toBe("unknown");
  });
});
