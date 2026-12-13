"use client";

import { useEffect, useState, type FormEvent } from "react";
import { BusinessLogoField } from "./BusinessLogoField";
import { ApiError } from "@/data/errors";
import type { RemoteBusiness } from "@/data/http/repository";
import { getPwaApi } from "@/data/pwa/api";
import { writeCachedBranding } from "@/data/pwa/business-branding";
import {
  MODE_LABELS,
  TIMEZONE_OPTIONS,
  buildProfilePatch,
  profileFormFrom,
  type ProfileForm,
} from "@/domain/branding/business-profile";
import { errorText } from "@/domain/ux/user-message";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";

export const NOT_OWNER_TEXT = "Solo el dueño puede cambiar los datos del negocio.";

type Profile = Pick<RemoteBusiness, "name" | "displayName" | "contactPhone" | "timezone" | "mode" | "role">;

/** Presentational part (unit-tested): owner form, or the notice for staff. */
export function BusinessProfilePanel({
  business,
  form,
  busy = false,
  error = null,
  saved = false,
  onChange,
  onSubmit,
}: {
  business: Profile | null;
  form: ProfileForm;
  busy?: boolean;
  error?: string | null;
  saved?: boolean;
  onChange?: (next: ProfileForm) => void;
  onSubmit?: (e: FormEvent) => void;
}) {
  if (!business) return null;
  if (business.role !== "owner") {
    return (
      <p className="text-sm text-ink-muted" role="status" data-testid="negocio-not-owner">
        {NOT_OWNER_TEXT}
      </p>
    );
  }
  const zones: string[] = [...TIMEZONE_OPTIONS];
  if (!zones.includes(form.timezone)) zones.push(form.timezone);
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" data-testid="negocio-form" noValidate>
      <Card>
        <label className="text-sm font-medium" htmlFor="negocio-name">
          Nombre del negocio
        </label>
        <Input
          id="negocio-name"
          value={form.displayName}
          maxLength={80}
          onChange={(e) => onChange?.({ ...form, displayName: e.target.value })}
          className="mt-2"
          autoComplete="organization"
        />
        <label className="mt-4 block text-sm font-medium" htmlFor="negocio-phone">
          Teléfono
        </label>
        <Input
          id="negocio-phone"
          type="tel"
          inputMode="tel"
          value={form.contactPhone}
          maxLength={20}
          onChange={(e) => onChange?.({ ...form, contactPhone: e.target.value })}
          className="mt-2"
          autoComplete="tel"
        />
        <label className="mt-4 block text-sm font-medium" htmlFor="negocio-tz">
          Zona horaria
        </label>
        <select
          id="negocio-tz"
          value={form.timezone}
          onChange={(e) => onChange?.({ ...form, timezone: e.target.value })}
          className="mt-2 min-h-11 w-full rounded-[var(--r-md)] border border-border bg-surface px-3 text-base text-ink"
        >
          {zones.map((z) => (
            <option key={z} value={z}>
              {z}
            </option>
          ))}
        </select>
        <p className="mt-4 text-sm font-medium">Tipo de negocio</p>
        <p className="mt-1 text-sm text-ink-muted" data-testid="negocio-mode">
          {MODE_LABELS[business.mode] ?? business.mode} · no se puede cambiar aquí
        </p>
        {error ? (
          <p role="alert" className="mt-3 text-sm text-danger">
            {error}
          </p>
        ) : null}
        {saved ? (
          <p role="status" className="mt-3 text-sm text-ink-muted" data-testid="negocio-saved">
            Cambios guardados.
          </p>
        ) : null}
      </Card>
      <Button type="submit" variant="primary" disabled={busy} className="min-h-12 w-full">
        {busy ? "Guardando…" : "Guardar cambios"}
      </Button>
    </form>
  );
}

/** Owner-only «Mi negocio»: name, phone, timezone (mode read-only) + the B1 logo flow. */
export function BusinessProfileScreen() {
  const [business, setBusiness] = useState<RemoteBusiness | null>(null);
  const [form, setForm] = useState<ProfileForm>({ displayName: "", contactPhone: "", timezone: "America/Bogota" });
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let alive = true;
    getPwaApi()
      .business.get()
      .then((b) => {
        if (!alive) return;
        setBusiness(b);
        setForm(profileFormFrom(b));
      })
      .catch((e) => {
        if (alive) setLoadError(errorText(e, "No pudimos cargar el negocio. Revisa tu conexión."));
      });
    return () => {
      alive = false;
    };
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!business) return;
    setSaved(false);
    const built = buildProfilePatch(business, form);
    if (!built.ok) {
      setError(built.error);
      return;
    }
    if (Object.keys(built.patch).length === 0) {
      setError(null);
      setSaved(true);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const updated = await getPwaApi().business.update(built.patch);
      setBusiness(updated);
      setForm(profileFormFrom(updated));
      writeCachedBranding({ businessId: updated.id, name: updated.name, displayName: updated.displayName, logoUrl: updated.logoUrl });
      setSaved(true);
    } catch (err) {
      setError(err instanceof ApiError && err.status === 403 ? NOT_OWNER_TEXT : errorText(err, "No se pudo guardar. Intenta de nuevo."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {loadError ? (
        <p role="alert" className="text-sm text-danger">
          {loadError}
        </p>
      ) : null}
      <BusinessProfilePanel
        business={business}
        form={form}
        busy={busy}
        error={error}
        saved={saved}
        onChange={(next) => {
          setForm(next);
          setSaved(false);
        }}
        onSubmit={(e) => void submit(e)}
      />
      {business?.role === "owner" ? <BusinessLogoField /> : null}
    </div>
  );
}

/** True only for the owner of the active business (Más hides «Mi negocio» otherwise). */
export function useIsBusinessOwner(): boolean {
  const [owner, setOwner] = useState(false);
  useEffect(() => {
    let alive = true;
    getPwaApi()
      .business.get()
      .then((b) => {
        if (alive) setOwner(b.role === "owner");
      })
      .catch(() => {
        if (alive) setOwner(false);
      });
    return () => {
      alive = false;
    };
  }, []);
  return owner;
}
