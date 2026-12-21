"use client";

import { useEffect, useState } from "react";
import {
  DEFAULT_PALETTE,
  PALETTE_IDS,
  PALETTE_META,
  isClosedPalette,
  parsePalette,
  type PaletteId,
} from "@/theme/palettes";
import { DEFAULT_MODE, type ColorMode } from "@/theme/mode";
import { loadMode, loadPalette, saveMode, savePalette } from "@/theme/storage";
import { getPwaAuthSession } from "@/data/http/session";
import { getPwaApi } from "@/data/pwa/api";
import { BRANDING_CHANGED_EVENT, readCachedBranding, writeCachedBranding } from "@/data/pwa/business-branding";
import { useOnline } from "@/components/shell/use-online";

const CLASSIC = PALETTE_IDS.filter((id) => !isClosedPalette(id));
const FULL = PALETTE_IDS.filter((id) => isClosedPalette(id));

function ThemePreview({ id, mode }: { id: PaletteId; mode: ColorMode }) {
  return (
    <span
      data-theme={id}
      data-mode={isClosedPalette(id) ? undefined : mode}
      className="block overflow-hidden rounded-[var(--r-sm)] border border-border bg-bg"
      aria-hidden
    >
      <span className="block h-5 bg-hero" />
      <span className="flex items-center gap-1.5 bg-bg px-2 py-2">
        <span className="h-3 flex-1 rounded-full bg-nav-pill" />
        <span className="size-3 rounded-full bg-cta" />
      </span>
    </span>
  );
}

/**
 * Store palette is business-wide (server source of truth); customer/local
 * preference remains per-device. Light/dark mode always remains per-device.
 */
export function ThemeSelector() {
  const online = useOnline();
  const [current, setCurrent] = useState<PaletteId>(DEFAULT_PALETTE);
  const [mode, setMode] = useState<ColorMode>(DEFAULT_MODE);
  const [ready, setReady] = useState(false);
  const [businessId, setBusinessId] = useState<string | null>(null);
  const [role, setRole] = useState<"owner" | "staff" | null>(null);
  const [businessLoading, setBusinessLoading] = useState(false);
  const [savingPalette, setSavingPalette] = useState(false);
  const [paletteError, setPaletteError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const session = getPwaAuthSession();
    const id = session.authenticated ? session.businessId : null;
    setBusinessId(id);

    void loadMode().then((m) => {
      if (alive) setMode(m);
    });

    if (!id) {
      void Promise.all([loadPalette(), loadMode()]).then(([palette, loadedMode]) => {
        if (!alive) return;
        setCurrent(palette);
        setMode(loadedMode);
        setReady(true);
      });
      return () => { alive = false; };
    }

    const cached = readCachedBranding(id);
    if (cached?.themePalette) setCurrent(parsePalette(cached.themePalette));
    if (cached?.role) setRole(cached.role);
    setBusinessLoading(true);

    getPwaApi().business.get().then(async (business) => {
      if (!alive) return;
      const palette = parsePalette(business.themePalette);
      setCurrent(palette);
      setRole(business.role);
      writeCachedBranding({
        ...readCachedBranding(id),
        businessId: id,
        name: business.name,
        displayName: business.displayName,
        logoUrl: business.logoUrl,
        mode: business.mode,
        themePalette: palette,
        role: business.role,
        timezone: business.timezone,
      });
      await savePalette(palette);
      if (alive) setReady(true);
    }).catch(() => {
      if (!alive) return;
      if (!cached?.themePalette) {
        void loadPalette().then((palette) => {
          if (!alive) return;
          setCurrent(palette);
          setReady(true);
        });
      } else {
        setReady(true);
      }
      setPaletteError("No se pudo actualizar la configuración de la tienda. Se muestra el último color guardado.");
    }).finally(() => {
      if (alive) setBusinessLoading(false);
    });

    const onBrandingChanged = () => {
      const next = readCachedBranding(id);
      if (next?.themePalette) setCurrent(parsePalette(next.themePalette));
      if (next?.role) setRole(next.role);
    };
    window.addEventListener(BRANDING_CHANGED_EVENT, onBrandingChanged);
    return () => {
      alive = false;
      window.removeEventListener(BRANDING_CHANGED_EVENT, onBrandingChanged);
    };
  }, []);

  async function onPick(id: PaletteId) {
    setPaletteError(null);
    if (businessId) {
      if (role !== "owner" || !online || savingPalette || businessLoading) return;
      setSavingPalette(true);
      try {
        const business = await getPwaApi().business.update({ themePalette: id });
        const palette = parsePalette(business.themePalette);
        setCurrent(palette);
        writeCachedBranding({
          ...readCachedBranding(businessId),
          businessId,
          name: business.name,
          displayName: business.displayName,
          logoUrl: business.logoUrl,
          mode: business.mode,
          themePalette: palette,
          role: business.role,
          timezone: business.timezone,
        });
        await savePalette(palette);
      } catch {
        setPaletteError("No se pudo guardar el color de la tienda. Comprueba tu conexión e inténtalo de nuevo.");
      } finally {
        setSavingPalette(false);
      }
      return;
    }
    setCurrent(id);
    await savePalette(id);
  }

  async function onMode(next: ColorMode) {
    setMode(next);
    await saveMode(next);
  }

  const closed = ready && isClosedPalette(current);
  const dark = ready && mode === "dark";
  const modeDisabled = !ready || closed;
  const paletteDisabled = !ready || savingPalette || businessLoading || (Boolean(businessId) && (role !== "owner" || !online));

  function grid(ids: readonly PaletteId[]) {
    return (
      <ul className="mt-2 grid grid-cols-2 gap-2 min-[420px]:grid-cols-3">
        {ids.map((id) => {
          const meta = PALETTE_META[id];
          const selected = ready && current === id;
          return (
            <li key={id}>
              <button
                type="button"
                onClick={() => void onPick(id)}
                aria-pressed={selected}
                disabled={paletteDisabled}
                className={"flex min-h-11 w-full flex-col gap-1.5 rounded-[var(--r-md)] border-2 p-1.5 text-left text-xs font-semibold disabled:opacity-50 " + (selected ? "border-cta" : "border-transparent")}
              >
                <ThemePreview id={id} mode={mode} />
                <span className="flex items-start justify-between gap-1 px-0.5">
                  <span className="min-w-0 break-words leading-tight">{meta.label}</span>
                  {selected ? (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path d="m5 12 5 5 9-10" />
                    </svg>
                  ) : null}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <section className="rounded-[var(--r-lg)] border border-border bg-surface p-4 shadow-[var(--shadow-sm)]">
        <h2 className="text-sm font-semibold">Color de la tienda</h2>
        <p className="mt-1 text-sm text-ink-muted">
          {businessId
            ? role === "owner"
              ? "Este color se aplica a toda la tienda y a sus integrantes, también en otros dispositivos."
              : "La paleta pertenece a la tienda. Solo el propietario puede cambiarla."
            : "Este color se guarda en este dispositivo."}
        </p>
        {businessId && !online ? <p className="mt-2 text-xs text-warning">Conéctate para cambiar el color compartido de la tienda.</p> : null}
        {businessId && (savingPalette || businessLoading) ? <p role="status" className="mt-2 text-xs text-ink-muted">Actualizando color…</p> : null}
        {paletteError ? <p role="alert" className="mt-2 text-sm text-danger">{paletteError}</p> : null}
        <h3 className="mt-4 text-xs font-semibold uppercase tracking-wide text-ink-muted">
          Clásicos (con modo claro/oscuro)
        </h3>
        {grid(CLASSIC)}
        <h3 className="mt-4 text-xs font-semibold uppercase tracking-wide text-ink-muted">
          Temas completos
        </h3>
        {grid(FULL)}
      </section>

      <section className="rounded-[var(--r-lg)] border border-border bg-surface p-4 shadow-[var(--shadow-sm)]">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold">Modo oscuro</h2>
            <p className="mt-1 text-sm text-ink-muted">
              {closed
                ? "Este tema ya define claro/oscuro."
                : "Independiente de la paleta. Se guarda en este teléfono."}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={dark}
            aria-label="Modo oscuro"
            disabled={modeDisabled}
            onClick={() => void onMode(dark ? "light" : "dark")}
            className="relative flex h-11 min-h-11 w-14 min-w-11 shrink-0 items-center justify-center disabled:opacity-50"
          >
            <span aria-hidden className={"relative flex h-7 w-12 items-center rounded-full border transition-colors " + (dark ? "border-cta bg-cta" : "border-border bg-surface-2")}>
              <span className={"absolute h-5 w-5 rounded-full bg-surface shadow-[var(--shadow-sm)] transition-transform " + (dark ? "translate-x-6" : "translate-x-1")} />
            </span>
          </button>
        </div>
        <div className="mt-3 flex gap-2">
          {(["light", "dark"] as const).map((m) => (
            <button
              key={m}
              type="button"
              disabled={modeDisabled}
              onClick={() => void onMode(m)}
              aria-pressed={ready && mode === m}
              className={"flex min-h-11 flex-1 items-center justify-center rounded-[var(--r-md)] border px-3 text-sm font-semibold disabled:opacity-50 " + (ready && mode === m ? "border-cta bg-primary/25" : "border-border bg-surface")}
            >
              {m === "light" ? "Claro" : "Oscuro"}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
