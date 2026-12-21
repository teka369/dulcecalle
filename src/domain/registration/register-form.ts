/**
 * B2 — public registration form rules. Pure so the screen and its tests share them.
 * Same limits as the server (SubmitRegistrationDto). The timezone can only be chosen
 * here: after approval it is read-only (PATCH /business answers TIMEZONE_READ_ONLY).
 */
import type { BusinessMode } from "@/data/http/repository";
import { MODE_LABELS, PHONE_RE } from "@/domain/branding/business-profile";
import { DEFAULT_PALETTE, PALETTE_IDS, type PaletteId } from "@/theme/palettes";

export const DEFAULT_TIMEZONE = "America/Bogota";

/** Short, explicit list (no free text): the server also checks it is a real IANA zone. */
export const TIMEZONE_OPTIONS: ReadonlyArray<{ id: string; label: string }> = [
  { id: "America/Bogota", label: "Colombia (Bogotá)" },
  { id: "America/Lima", label: "Perú (Lima)" },
  { id: "America/Guayaquil", label: "Ecuador (Guayaquil)" },
  { id: "America/Panama", label: "Panamá" },
  { id: "America/Caracas", label: "Venezuela (Caracas)" },
  { id: "America/Mexico_City", label: "México (Ciudad de México)" },
  { id: "America/Santiago", label: "Chile (Santiago)" },
  { id: "America/Argentina/Buenos_Aires", label: "Argentina (Buenos Aires)" },
  { id: "America/New_York", label: "Estados Unidos (Nueva York)" },
  { id: "Europe/Madrid", label: "España (Madrid)" },
];

export const MODE_OPTIONS: ReadonlyArray<{ id: BusinessMode; label: string }> = (
  ["candy", "fashion", "ledger"] as const
).map((id) => ({ id, label: MODE_LABELS[id] }));

export type RegisterFormValues = {
  name: string;
  email: string;
  password: string;
  confirmPassword: string;
  storeName: string;
  mode: BusinessMode | "";
  themePalette: PaletteId;
  timezone: string;
  contactPhone: string;
};

/** First problem to show, or null when the form can be sent. */
export function registerFormError(v: RegisterFormValues): string | null {
  if (v.name.trim().length < 2) return "Escribe tu nombre.";
  if (!v.email.includes("@")) return "Escribe un correo válido.";
  if (v.password.length < 8) return "La contraseña debe tener al menos 8 caracteres.";
  if (v.password !== v.confirmPassword) return "Las contraseñas no coinciden.";
  const store = v.storeName.trim();
  if (store.length < 2) return "Escribe el nombre de la tienda.";
  if (store.length > 80) return "El nombre de la tienda es muy largo.";
  if (!v.mode) return "Elige el tipo de negocio.";
  if (!(PALETTE_IDS as readonly string[]).includes(v.themePalette)) return "Elige un color válido para la tienda.";
  if (!TIMEZONE_OPTIONS.some((t) => t.id === v.timezone)) return "Elige la zona horaria.";
  const phone = v.contactPhone.trim();
  if (phone && !PHONE_RE.test(phone)) return "El teléfono no es válido.";
  return null;
}

export function registerPayload(v: RegisterFormValues) {
  const phone = v.contactPhone.trim();
  return {
    name: v.name.trim(),
    email: v.email.trim(),
    password: v.password,
    confirmPassword: v.confirmPassword,
    storeName: v.storeName.trim(),
    mode: v.mode as BusinessMode,
    themePalette: v.themePalette ?? DEFAULT_PALETTE,
    timezone: v.timezone,
    ...(phone ? { contactPhone: phone } : {}),
  };
}
