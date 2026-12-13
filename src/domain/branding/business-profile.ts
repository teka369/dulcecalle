/**
 * B1 (OBS-3): «Mi negocio» form rules. Pure so the screen and its tests share
 * them. The mode is read-only (the server rejects it in PATCH).
 */
import type { BusinessMode } from "@/data/http/repository";

export const MODE_LABELS: Record<BusinessMode, string> = {
  candy: "Dulcería",
  fashion: "Ropa y calzado",
  ledger: "Registro de ingresos",
};

export const TIMEZONE_OPTIONS = [
  "America/Bogota",
  "America/Mexico_City",
  "America/Lima",
  "America/Guayaquil",
  "America/Caracas",
  "America/Santiago",
  "America/Argentina/Buenos_Aires",
  "America/Sao_Paulo",
  "America/Panama",
  "America/New_York",
  "Europe/Madrid",
  "UTC",
] as const;

/** Same rule as the server (PatchBusinessDto.contactPhone). */
export const PHONE_RE = /^\+?[0-9 ()-]{7,20}$/;

export type ProfileSource = {
  name: string;
  displayName: string | null;
  contactPhone: string | null;
  timezone: string;
};

export type ProfileForm = { displayName: string; contactPhone: string; timezone: string };

export type ProfilePatch = {
  displayName?: string | null;
  contactPhone?: string | null;
  timezone?: string;
};

export function profileFormFrom(b: ProfileSource): ProfileForm {
  return { displayName: b.displayName?.trim() || b.name, contactPhone: b.contactPhone ?? "", timezone: b.timezone };
}

/**
 * Only the fields that changed. The visible name equal to the business name
 * (or empty) clears displayName, so the name stays the single fallback.
 */
export function buildProfilePatch(
  source: ProfileSource,
  form: ProfileForm,
): { ok: true; patch: ProfilePatch } | { ok: false; error: string } {
  const patch: ProfilePatch = {};
  const visible = form.displayName.trim();
  if (visible.length > 80) return { ok: false, error: "El nombre es demasiado largo (máximo 80)." };
  const nextDisplay = !visible || visible === source.name.trim() ? null : visible;
  if (nextDisplay !== (source.displayName?.trim() || null)) patch.displayName = nextDisplay;

  const phone = form.contactPhone.trim();
  if (phone && !PHONE_RE.test(phone)) return { ok: false, error: "Teléfono inválido." };
  const nextPhone = phone || null;
  if (nextPhone !== (source.contactPhone?.trim() || null)) patch.contactPhone = nextPhone;

  const tz = form.timezone.trim();
  if (!tz) return { ok: false, error: "Elige una zona horaria." };
  if (tz !== source.timezone) patch.timezone = tz;
  return { ok: true, patch };
}
