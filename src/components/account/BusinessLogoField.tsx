"use client";

import { useEffect, useRef, useState } from "react";
import { BrandLogo } from "./BrandLogo";
import { ApiError } from "@/data/errors";
import type { RemoteBusiness } from "@/data/http/repository";
import { getPwaApi } from "@/data/pwa/api";
import { readCachedBranding, writeCachedBranding } from "@/data/pwa/business-branding";
import { fashionConfig } from "@/domain/inventory/fashion";
import { uploadToCloudinary } from "@/data/pwa/product-images";
import { errorText } from "@/domain/ux/user-message";

export const LOGO_UNAVAILABLE_TEXT = "La subida de logo no está disponible.";
export const LOGO_ACCEPT = "image/png,image/jpeg,image/webp";
export const LOGO_MAX_BYTES = 2 * 1024 * 1024;

/** Designer §1.4: PNG/JPG/WebP (no SVG), max 2 MB. Returns user copy or null. */
export function validateLogoFile(file: { type: string; size: number }): string | null {
  if (!LOGO_ACCEPT.split(",").includes(file.type)) return "Usa una imagen PNG, JPG o WebP.";
  if (file.size > LOGO_MAX_BYTES) return "La imagen pesa más de 2 MB.";
  return null;
}

export function isMediaNotConfigured(e: unknown): boolean {
  return e instanceof ApiError && e.code === "MEDIA_NOT_CONFIGURED";
}

/** Presentational part (unit-tested): logo slot + upload/remove or the unavailable notice. */
export function BusinessLogoPanel({
  business,
  unavailable,
  busy = false,
  error = null,
  onPick,
  onRemove,
}: {
  business: Pick<RemoteBusiness, "name" | "displayName" | "logoUrl" | "role"> | null;
  unavailable: boolean;
  busy?: boolean;
  error?: string | null;
  onPick?: () => void;
  onRemove?: () => void;
}) {
  if (!business || business.role !== "owner") return null;
  const hasLogo = Boolean(business.logoUrl);
  return (
    <section className="flex flex-col gap-2" aria-label="Logo del negocio" data-testid="business-logo-field">
      <div className="flex items-center gap-3">
        <BrandLogo business={business} size={64} />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-ink">Logo del negocio</p>
          {unavailable ? (
            <p className="text-xs text-ink-muted" role="status" data-testid="logo-unavailable">
              {LOGO_UNAVAILABLE_TEXT}
            </p>
          ) : (
            <p className="text-xs text-ink-muted">PNG, JPG o WebP, máximo 2 MB.</p>
          )}
        </div>
      </div>
      {!unavailable ? (
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onPick}
            disabled={busy}
            className="flex min-h-11 flex-1 items-center justify-center rounded-[var(--r-md)] border border-border bg-surface text-sm font-semibold text-ink disabled:opacity-60"
          >
            {busy ? "Subiendo…" : hasLogo ? "Cambiar" : "Subir logo"}
          </button>
          {hasLogo ? (
            <button
              type="button"
              onClick={onRemove}
              disabled={busy}
              className="flex min-h-11 items-center justify-center rounded-[var(--r-md)] border border-border bg-surface px-4 text-sm font-semibold text-ink disabled:opacity-60"
            >
              Quitar
            </button>
          ) : null}
        </div>
      ) : null}
      {error ? (
        <p className="text-xs text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function cache(b: RemoteBusiness) {
  const previous = readCachedBranding(b.id);
  writeCachedBranding({
    ...previous,
    businessId: b.id,
    name: b.name,
    displayName: b.displayName,
    logoUrl: b.logoUrl,
    mode: b.mode,
    themePalette: b.themePalette,
    role: b.role,
    timezone: b.timezone ?? null,
    lowStockThreshold: b.mode === "fashion" ? fashionConfig(b.modesConfig ?? null).lowStockThreshold : null,
  });
}

/**
 * B1 owner-only logo upload through the server-signed Cloudinary upload.
 * When the server has no Cloudinary config (503 MEDIA_NOT_CONFIGURED or
 * logoUploadAvailable=false) it shows the unavailable notice and the slot
 * keeps the generic/initials identity. No Base64 or local fallback.
 */
export function BusinessLogoField() {
  const [business, setBusiness] = useState<RemoteBusiness | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let alive = true;
    getPwaApi()
      .business.get()
      .then((b) => {
        if (!alive) return;
        setBusiness(b);
        setUnavailable(!b.logoUploadAvailable);
        cache(b);
      })
      .catch(() => {
        /* offline or not a member: the field stays hidden */
      });
    return () => {
      alive = false;
    };
  }, []);

  async function upload(file: File) {
    const invalid = validateLogoFile(file);
    if (invalid) {
      setError(invalid);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const api = getPwaApi();
      const requestId = crypto.randomUUID();
      const sig = await api.business.signLogo(requestId);
      const raw = (await uploadToCloudinary(
        sig.uploadUrl,
        { api_key: sig.apiKey, timestamp: sig.timestamp, public_id: sig.publicId, signature: sig.signature },
        file,
      )) as { secure_url?: unknown; public_id?: unknown };
      const updated = await api.business.setLogo({
        requestId,
        publicId: typeof raw.public_id === "string" ? raw.public_id : sig.publicId,
        secureUrl: typeof raw.secure_url === "string" ? raw.secure_url : "",
      });
      setBusiness(updated);
      cache(updated);
    } catch (e) {
      if (isMediaNotConfigured(e)) setUnavailable(true);
      else setError(errorText(e, "No se pudo subir el logo. Intenta de nuevo."));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      const updated = await getPwaApi().business.clearLogo();
      setBusiness(updated);
      cache(updated);
    } catch (e) {
      setError(errorText(e, "No se pudo quitar el logo."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <BusinessLogoPanel
        business={business}
        unavailable={unavailable}
        busy={busy}
        error={error}
        onPick={() => input.current?.click()}
        onRemove={() => void remove()}
      />
      {business?.role === "owner" && !unavailable ? (
        <input
          ref={input}
          type="file"
          accept={LOGO_ACCEPT}
          className="hidden"
          aria-hidden
          tabIndex={-1}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void upload(file);
          }}
        />
      ) : null}
    </>
  );
}
