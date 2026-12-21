/**
 * Phase 6 — local Spanish color dictionary (42 colors + aliases + specials + modifiers).
 * Pure, zero network, never alters or rejects user-typed text.
 */

export const COLOR_PALETTE: Readonly<Record<string, string>> = {
  negro: "#151515",
  blanco: "#F7F7F5",
  hueso: "#EDE8DC",
  crema: "#F6E7B8",
  beige: "#D9C4A3",
  arena: "#CDB284",
  camel: "#B98A4E",
  cafe: "#6F4E37",
  chocolate: "#4A2C1D",
  tabaco: "#8B5A2B",
  kaki: "#A89F6B",
  gris: "#8A8D91",
  plata: "#C0C0C4",
  grafito: "#3F4348",
  azul: "#2F5AA8",
  "azul marino": "#14284B",
  "azul rey": "#1F3FA0",
  celeste: "#8EC5E8",
  turquesa: "#2AB7B0",
  jean: "#4B6E9E",
  rojo: "#C0392B",
  vino: "#6D1F2F",
  fucsia: "#D81B8C",
  rosado: "#E58FB0",
  "palo de rosa": "#D9A5A0",
  coral: "#F26B5B",
  naranja: "#E67E22",
  terracota: "#C77A55",
  cobre: "#A9593A",
  mostaza: "#C9951A",
  amarillo: "#F0D03C",
  dorado: "#D4AF37",
  verde: "#2E7D4F",
  "verde oliva": "#6B7B3A",
  "verde militar": "#4B5320",
  "verde limon": "#B5D334",
  menta: "#A8E0C5",
  esmeralda: "#0F8A5F",
  morado: "#7D4FA8",
  lila: "#D3A5E3",
  lavanda: "#AFA3E0",
  crudo: "#E8DCC4",
};

const ALIASES: Readonly<Record<string, string>> = {
  marron: "cafe",
  rosa: "rosado",
  purpura: "morado",
  violeta: "morado",
  burdeos: "vino",
  tinto: "vino",
  guinda: "vino",
  denim: "jean",
  jeans: "jean",
  marfil: "hueso",
  "off white": "hueso",
  plateado: "plata",
  dorada: "dorado",
  habano: "camel",
  tostado: "camel",
  caqui: "kaki",
  khaki: "kaki",
  aqua: "turquesa",
  salmon: "coral",
  nude: "beige",
  naranjado: "naranja",
  anaranjado: "naranja",
};

const SPECIAL_CONIC =
  "conic-gradient(#C0392B,#F0D03C,#2E7D4F,#2F5AA8,#7D4FA8,#C0392B)";
const SPECIALS = new Set(["multicolor", "estampado", "combinado", "animal print"]);

export const DEFAULT_COLOR_SUGGESTIONS = ["Negro", "Blanco", "Hueso", "Azul", "Rojo", "Café"] as const;

export function normalizeColorText(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/_/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\.+$/, "");
}

function foldGenderPlural(word: string): string[] {
  const out = [word];
  if (word.endsWith("es") && word.length > 3) out.push(word.slice(0, -2));
  if (word.endsWith("s") && word.length > 2) out.push(word.slice(0, -1));
  for (const w of [...out]) {
    if (w.endsWith("a") && w.length > 2) out.push(w.slice(0, -1) + "o");
  }
  return out;
}

function resolveBaseKey(norm: string): string | null {
  if (!norm) return null;
  if (SPECIALS.has(norm)) return norm;
  if (COLOR_PALETTE[norm]) return norm;
  if (ALIASES[norm]) return ALIASES[norm]!;
  for (const candidate of foldGenderPlural(norm)) {
    if (SPECIALS.has(candidate)) return candidate;
    if (COLOR_PALETTE[candidate]) return candidate;
    if (ALIASES[candidate]) return ALIASES[candidate]!;
  }
  return null;
}

function mixHex(hex: string, target: [number, number, number], ratio: number): string {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const mix = (a: number, t: number) => Math.round(a * (1 - ratio) + t * ratio);
  const toHex = (n: number) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0");
  return `#${toHex(mix(r, target[0]))}${toHex(mix(g, target[1]))}${toHex(mix(b, target[2]))}`;
}

function applyModifier(hex: string, norm: string): string {
  const words = norm.split(" ");
  if (words.some((w) => w === "claro" || w === "clara" || w === "claros" || w === "claras")) {
    return mixHex(hex, [255, 255, 255], 0.35);
  }
  if (words.some((w) => w === "oscuro" || w === "oscura" || w === "oscuros" || w === "oscuras")) {
    return mixHex(hex, [0, 0, 0], 0.35);
  }
  return hex;
}

const ALL_PHRASES = [
  ...Object.keys(COLOR_PALETTE),
  ...Object.keys(ALIASES),
  ...SPECIALS,
].sort((a, b) => b.length - a.length);

export type ColorSwatchResult = {
  css: string;
  known: boolean;
  key: string | null;
};

export function colorSwatch(raw: string | null | undefined): ColorSwatchResult {
  const norm = normalizeColorText(raw ?? "");
  if (!norm) return { css: "transparent", known: false, key: null };

  const exact = resolveBaseKey(norm);
  if (exact) {
    if (SPECIALS.has(exact)) return { css: SPECIAL_CONIC, known: true, key: exact };
    return { css: COLOR_PALETTE[exact]!, known: true, key: exact };
  }

  const biParts = norm.split(/\s*(?:\/|\s-\s|-|\sy\s)\s*/).filter(Boolean);
  if (biParts.length === 2) {
    const a = colorSwatch(biParts[0]!);
    const b = colorSwatch(biParts[1]!);
    if (a.known && b.known && !a.css.includes("gradient") && !b.css.includes("gradient")) {
      return {
        css: `linear-gradient(135deg, ${a.css} 50%, ${b.css} 50%)`,
        known: true,
        key: `${a.key}/${b.key}`,
      };
    }
  }

  const padded = ` ${norm} `;
  for (const phrase of ALL_PHRASES) {
    if (padded.includes(` ${phrase} `)) {
      const k = resolveBaseKey(phrase)!;
      if (SPECIALS.has(k)) return { css: SPECIAL_CONIC, known: true, key: k };
      return { css: applyModifier(COLOR_PALETTE[k]!, norm), known: true, key: k };
    }
  }

  for (const word of norm.split(" ")) {
    const k = resolveBaseKey(word);
    if (k) {
      if (SPECIALS.has(k)) return { css: SPECIAL_CONIC, known: true, key: k };
      return { css: applyModifier(COLOR_PALETTE[k]!, norm), known: true, key: k };
    }
  }

  return { css: "transparent", known: false, key: null };
}
