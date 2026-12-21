/** Allowed business-wide UI palettes. Keep in sync with src/theme/palettes.ts. */
export const THEME_PALETTE_IDS = [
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
] as const;

export type ThemePaletteId = (typeof THEME_PALETTE_IDS)[number];

export const DEFAULT_THEME_PALETTE: ThemePaletteId = "neutral";

export function isThemePaletteId(value: unknown): value is ThemePaletteId {
  return typeof value === "string" && (THEME_PALETTE_IDS as readonly string[]).includes(value);
}
