import { beforeEach, describe, expect, it } from "vitest";
import { __resetDbForTests } from "@/storage/db";
import {
  DEFAULT_PALETTE,
  PALETTE_IDS,
  PALETTE_META,
  isClosedPalette,
  parsePalette,
} from "./palettes";
import {
  DEFAULT_MODE,
  MODE_IDS,
  parseMode,
} from "./mode";
import { loadMode, loadPalette, saveMode, savePalette } from "./storage";

describe("palette system", () => {
  beforeEach(async () => {
    await __resetDbForTests();
  });

  it("lists neutral (default), the six classic palettes plus four full themes", () => {
    expect([...PALETTE_IDS]).toEqual([
      "neutral",
      "amber",
      "ocean",
      "emerald",
      "violet",
      "rose",
      "slate",
      "cacao",
      "menta",
      "mora",
      "contraste",
    ]);
    for (const id of PALETTE_IDS) {
      expect(PALETTE_META[id].label.length).toBeGreaterThan(0);
    }
  });

  it("falls back to the neutral default for unknown values", () => {
    expect(DEFAULT_PALETTE).toBe("neutral");
    expect(parsePalette(undefined)).toBe(DEFAULT_PALETTE);
    expect(parsePalette(null)).toBe("neutral");
    expect(parsePalette("neon")).toBe("neutral");
    expect(parsePalette("amber")).toBe("amber");
    expect(parsePalette("ocean")).toBe("ocean");
    expect(parsePalette("cacao")).toBe("cacao");
  });

  it("marks only the four new themes as closed (ignore mode)", () => {
    const closed = PALETTE_IDS.filter((id) => isClosedPalette(id));
    expect(closed).toEqual(["cacao", "menta", "mora", "contraste"]);
  });

  it("persists the selected palette in Dexie settings", async () => {
    expect(await loadPalette()).toBe("neutral");
    await savePalette("slate");
    expect(await loadPalette()).toBe("slate");
    await savePalette("ocean");
    expect(await loadPalette()).toBe("ocean");
  });

  it("mirrors the palette to a local cache for reload", async () => {
    await savePalette("violet");
    if (typeof localStorage === "undefined") return;
    expect(localStorage.getItem("dulcecalle.palette")).toBe("violet");
  });
});

describe("color mode system", () => {
  beforeEach(async () => {
    await __resetDbForTests();
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem("dulcecalle.mode");
    }
  });

  it("lists light and dark", () => {
    expect([...MODE_IDS]).toEqual(["light", "dark"]);
  });

  it("falls back to light for unknown values", () => {
    expect(parseMode(undefined)).toBe(DEFAULT_MODE);
    expect(parseMode("neon")).toBe("light");
    expect(parseMode("dark")).toBe("dark");
  });

  it("persists mode in Dexie settings independently of palette", async () => {
    expect(await loadMode()).toBe("light");
    await saveMode("dark");
    expect(await loadMode()).toBe("dark");
    await savePalette("ocean");
    expect(await loadMode()).toBe("dark");
    expect(await loadPalette()).toBe("ocean");
    await saveMode("light");
    expect(await loadMode()).toBe("light");
    expect(await loadPalette()).toBe("ocean");
  });

  it("mirrors mode to a local cache for reload", async () => {
    await saveMode("dark");
    if (typeof localStorage === "undefined") return;
    expect(localStorage.getItem("dulcecalle.mode")).toBe("dark");
  });
});

import { effectiveMode as _effectiveMode, PALETTE_META as _META, PALETTE_IDS as _IDS } from "./palettes";
import { describe as _describe, expect as _expect, it as _it } from "vitest";

_describe("B10: fixed palettes report the scheme they render", () => {
  _it("closed palettes ignore a saved dark mode; open palettes keep it", () => {
    _expect(_effectiveMode("menta", "dark")).toBe("light");
    _expect(_effectiveMode("mora", "dark")).toBe("light");
    _expect(_effectiveMode("contraste", "dark")).toBe("light");
    _expect(_effectiveMode("cacao", "light")).toBe("dark");
    _expect(_effectiveMode("amber", "dark")).toBe("dark");
    for (const id of _IDS) if (_META[id].closed) _expect(_META[id].scheme, id).toBeDefined();
  });
});
