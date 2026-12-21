import { beforeEach, describe, expect, it, vi } from "vitest";
import { storageRequestMessage } from "./origin-storage";
import {
  autoPersistStorage,
  readStoredAttempt,
  storageAttemptLine,
  storagePersistStore,
} from "./storage-persistence";
import type { OriginStorageProbe } from "./origin-storage";

const BIZ = "11111111-1111-4111-8111-111111111111";
const OTHER = "99999999-9999-4999-8999-999999999999";

function memory() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
  };
}

function probe(initial: boolean, grant: boolean | "throw" = true) {
  let persisted = initial;
  const p = {
    persisted: vi.fn(async () => persisted),
    estimate: vi.fn(async () => ({ usage: 5 * 1048576, quota: 100 * 1048576 })),
    persist: vi.fn(async () => {
      if (grant === "throw") throw new Error("denied");
      if (grant) persisted = true;
      return grant;
    }),
  };
  return p satisfies OriginStorageProbe;
}

describe("automatic storage persistence", () => {
  beforeEach(() => storagePersistStore.__reset());

  it("already protected: persist() is never called", async () => {
    const p = probe(true);
    const st = await autoPersistStorage(BIZ, { probe: p, storage: memory() });
    expect(p.persist).not.toHaveBeenCalled();
    expect(st.snapshot?.persistent).toBe(true);
  });

  it("not protected: asks once and reflects the granted state read back from the browser", async () => {
    const p = probe(false, true);
    const mem = memory();
    const st = await autoPersistStorage(BIZ, { probe: p, storage: mem, now: () => 1000 });
    expect(p.persist).toHaveBeenCalledTimes(1);
    expect(st.snapshot?.persistent).toBe(true);
    expect(st.lastAttempt).toMatchObject({ persistResult: true, auto: true });
    expect(readStoredAttempt(BIZ, mem)?.persistResult).toBe(true);
  });

  it("a refusal is shown as «sin protección», never faked as protected", async () => {
    const p = probe(false, false);
    const st = await autoPersistStorage(BIZ, { probe: p, storage: memory() });
    expect(st.snapshot?.persistent).toBe(false);
    expect(st.lastAttempt?.persistResult).toBe(false);
    const msg = storageRequestMessage({ ...st.snapshot!, persistResult: st.lastAttempt!.persistResult, error: st.lastAttempt!.error });
    expect(msg).toMatch(/no activó la protección esta vez/);
    expect(msg).not.toMatch(/Protección activada/);
    expect(storageAttemptLine(st.lastAttempt, () => "hoy 14:02")).toBe("Se pidió automáticamente al entrar · hoy 14:02");
  });

  it("many navigations in the same session: still one persist() call", async () => {
    const p = probe(false, false);
    const deps = { probe: p, storage: memory() };
    await Promise.all([autoPersistStorage(BIZ, deps), autoPersistStorage(BIZ, deps), autoPersistStorage(BIZ, deps)]);
    for (let i = 0; i < 5; i++) await autoPersistStorage(BIZ, deps);
    expect(p.persist).toHaveBeenCalledTimes(1);
  });

  it("a later visit does not ask again once the browser has answered; the manual retry does", async () => {
    const mem = memory();
    const first = probe(false, false);
    await autoPersistStorage(BIZ, { probe: first, storage: mem });
    storagePersistStore.__reset(); // new session
    const second = probe(false, false);
    await autoPersistStorage(BIZ, { probe: second, storage: mem });
    expect(second.persist).not.toHaveBeenCalled();
    const manual = probe(false, true);
    const st = await storagePersistStore.requestManually(BIZ, { probe: manual, storage: mem });
    expect(manual.persist).toHaveBeenCalledTimes(1);
    expect(st.snapshot?.persistent).toBe(true);
    expect(st.lastAttempt?.auto).toBe(false);
  });

  it("each business is asked on its own", async () => {
    const mem = memory();
    const p = probe(false, false);
    await autoPersistStorage(BIZ, { probe: p, storage: mem });
    await autoPersistStorage(OTHER, { probe: p, storage: mem });
    expect(p.persist).toHaveBeenCalledTimes(2);
  });

  it("persist() throwing is not remembered as an answer and deletes nothing", async () => {
    const mem = memory();
    const p = probe(false, "throw");
    const st = await autoPersistStorage(BIZ, { probe: p, storage: mem });
    expect(st.snapshot?.persistent).toBe(false);
    expect(readStoredAttempt(BIZ, mem)).toBeNull();
    const msg = storageRequestMessage({ ...st.snapshot!, persistResult: st.lastAttempt!.persistResult, error: st.lastAttempt!.error });
    expect(msg).toMatch(/No pudimos pedir la protección\. No se borró nada/);
  });

  it("unsupported browser: no call, honest unsupported state", async () => {
    const st = await autoPersistStorage(BIZ, { probe: null, storage: memory() });
    expect(st.snapshot?.supported).toBe(false);
    expect(st.snapshot?.persistent).toBeNull();
  });

  it("a plain refresh (Datos screens) never calls persist()", async () => {
    const p = probe(false);
    const st = await storagePersistStore.refresh(BIZ, { probe: p, storage: memory() });
    expect(p.persist).not.toHaveBeenCalled();
    expect(st.snapshot?.persistent).toBe(false);
    expect(st.snapshot?.usage).toBe(5 * 1048576);
    expect(st.snapshot?.quota).toBe(100 * 1048576);
  });

  it("does not invent usage or quota when the browser gives none", async () => {
    const p = { persisted: async () => false, persist: async () => false } satisfies OriginStorageProbe;
    const st = await autoPersistStorage(BIZ, { probe: p, storage: memory() });
    expect(st.snapshot?.usage).toBeNull();
    expect(st.snapshot?.quota).toBeNull();
    expect(st.snapshot?.warning).toBe(false);
  });

  it("warns near the limit", async () => {
    const p = {
      persisted: async () => false,
      persist: async () => false,
      estimate: async () => ({ usage: 85, quota: 100 }),
    } satisfies OriginStorageProbe;
    const st = await autoPersistStorage(BIZ, { probe: p, storage: memory() });
    expect(st.snapshot?.warning).toBe(true);
  });
});
