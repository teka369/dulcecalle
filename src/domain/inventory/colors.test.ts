import { describe, expect, it } from "vitest";
import { COLOR_PALETTE, colorSwatch, normalizeColorText } from "./colors";

describe("Phase 6: Spanish color dictionary", () => {
  it("contains 42 distinct named colors", () => {
    expect(Object.keys(COLOR_PALETTE).length).toBe(42);
  });

  it("normalizes accents, case, extra spaces, underscores, and trailing dots", () => {
    expect(normalizeColorText("  Café_Oscuro. ")).toBe("cafe oscuro");
    expect(colorSwatch("  CAFÉ. ").known).toBe(true);
    expect(colorSwatch("  CAFÉ. ").key).toBe("cafe");
  });

  it("handles gender and plural forms (Negra == negro, Blancas == blanco)", () => {
    expect(colorSwatch("Negra")).toEqual(colorSwatch("negro"));
    expect(colorSwatch("Blancas")).toEqual(colorSwatch("blanco"));
    expect(colorSwatch("Rojos").key).toBe("rojo");
  });

  it("resolves aliases and specials", () => {
    expect(colorSwatch("Marrón").key).toBe("cafe");
    expect(colorSwatch("Burdeos").key).toBe("vino");
    expect(colorSwatch("Denim").key).toBe("jean");
    expect(colorSwatch("Off white").key).toBe("hueso");
    expect(colorSwatch("Multicolor").css).toContain("conic-gradient");
    expect(colorSwatch("Animal print").known).toBe(true);
  });

  it("resolves bicolor combinations with linear-gradient", () => {
    const bi = colorSwatch("Negro / Blanco");
    expect(bi.known).toBe(true);
    expect(bi.css).toContain("linear-gradient(135deg");
    expect(colorSwatch("Azul y Rojo").css).toContain("linear-gradient(135deg");
  });

  it("applies claro/oscuro 35% modifiers", () => {
    const base = colorSwatch("azul").css;
    const light = colorSwatch("azul claro").css;
    const dark = colorSwatch("azul oscuro").css;
    expect(light).not.toBe(base);
    expect(dark).not.toBe(base);
    expect(light).toBe("#7894c6");
  });

  it("returns neutral for unknown colors without altering user text", () => {
    const unk = colorSwatch("Tornasol galaxia 99");
    expect(unk).toEqual({ css: "transparent", known: false, key: null });
  });
});
