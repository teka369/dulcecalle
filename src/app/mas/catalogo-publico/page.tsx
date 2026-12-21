"use client";

import { useCallback, useEffect, useState } from "react";
import { getPwaApi } from "@/data/pwa/api";
import { errorText } from "@/domain/ux/user-message";
import { useOnline } from "@/components/shell/use-online";
import { useIsBusinessOwner } from "@/components/account/BusinessProfileForm";
import { HeroBlock } from "@/components/ui/HeroBlock";
import { Sheet } from "@/components/ui/Sheet";
import { SectionHead } from "@/components/ui/SectionHead";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

export default function CatalogoPublicoAdminPage() {
  const online = useOnline();
  const isOwner = useIsBusinessOwner();
  const [loading, setLoading] = useState(true);
  const [enabled, setEnabled] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<"rotate" | "disable" | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const st = await getPwaApi().business.publicCatalog.get();
      setEnabled(st.enabled);
      setToken(st.token);
    } catch (e) {
      setError(errorText(e, "No pudimos consultar el estado del catálogo público."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (online) void load();
    else setLoading(false);
  }, [online, load]);

  const publicUrl =
    token && typeof window !== "undefined"
      ? `${window.location.origin}/catalogo/${token}`
      : token
        ? `/catalogo/${token}`
        : "";

  async function doEnable() {
    if (!isOwner || !online || busy) return;
    setBusy(true);
    setError(null);
    try {
      const st = await getPwaApi().business.publicCatalog.enable();
      setEnabled(st.enabled);
      setToken(st.token);
    } catch (e) {
      setError(errorText(e, "No se pudo activar el catálogo público."));
    } finally {
      setBusy(false);
    }
  }

  async function doRotate() {
    if (!isOwner || !online || busy) return;
    setBusy(true);
    setError(null);
    try {
      const st = await getPwaApi().business.publicCatalog.rotate();
      setEnabled(st.enabled);
      setToken(st.token);
      setConfirmAction(null);
      setCopyStatus("Enlace renovado");
    } catch (e) {
      setError(errorText(e, "No se pudo renovar el enlace."));
    } finally {
      setBusy(false);
    }
  }

  async function doDisable() {
    if (!isOwner || !online || busy) return;
    setBusy(true);
    setError(null);
    try {
      const st = await getPwaApi().business.publicCatalog.disable();
      setEnabled(st.enabled);
      setToken(st.token);
      setConfirmAction(null);
    } catch (e) {
      setError(errorText(e, "No se pudo desactivar el catálogo."));
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    if (!publicUrl) return;
    try {
      await navigator.clipboard.writeText(publicUrl);
      setCopyStatus("Enlace copiado");
    } catch {
      setCopyStatus("Mantén presionado el enlace para copiar");
    }
  }

  async function shareLink() {
    if (!publicUrl || typeof navigator === "undefined" || typeof navigator.share !== "function") return;
    try {
      await navigator.share({
        title: "Catálogo",
        text: "Mira los productos disponibles:",
        url: publicUrl,
      });
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
    }
  }

  const canWebShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  return (
    <div className="flex flex-col pb-6">
      <HeroBlock
        size="compact"
        back={{ href: "/mas", label: "Volver a Más" }}
        title="Catálogo público"
        subtitle="Un enlace para que tus clientes vean tus productos"
      />
      <Sheet className="gap-6">
        {!online ? (
          <p className="rounded-[var(--r-md)] border border-border bg-surface-2 px-3 py-2 text-sm text-ink-muted">
            Necesita conexión para activar o cambiar el catálogo público.
          </p>
        ) : null}

        {loading ? (
          <div className="h-32 animate-pulse rounded-[var(--r-lg)] bg-surface-2" />
        ) : !enabled ? (
          <div className="flex flex-col gap-4 rounded-[var(--r-lg)] border border-border bg-surface p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-ink">Catálogo desactivado</h2>
              <Badge tone="neutral">Inactivo</Badge>
            </div>
            <p className="text-sm text-ink-muted">
              Cualquiera con el enlace verá foto, nombre, precio y tallas disponibles. No verá costos ni cuánto stock tienes.
            </p>
            {isOwner ? (
              <Button
                type="button"
                variant="primary"
                disabled={!online || busy}
                onClick={() => void doEnable()}
                className="h-11 w-full"
                data-testid="public-catalog-enable"
              >
                {busy ? "Activando…" : "Activar catálogo público"}
              </Button>
            ) : (
              <p className="text-xs text-ink-muted">Solo el dueño del negocio puede activar este enlace.</p>
            )}
          </div>
        ) : (
          <>
            <div className="flex flex-col gap-4 rounded-[var(--r-lg)] border border-border bg-surface p-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-ink">Enlace público</h2>
                <Badge tone="ok">Activo</Badge>
              </div>
              <Input
                readOnly
                disabled
                value={publicUrl}
                aria-label="Enlace del catálogo público"
                className="field-ro font-mono text-sm"
                data-testid="public-catalog-url"
              />
              <div className="flex flex-col gap-2">
                <Button type="button" variant="primary" onClick={() => void copyLink()} className="h-11 w-full">
                  Copiar enlace
                </Button>
                {canWebShare ? (
                  <Button type="button" variant="secondary" onClick={() => void shareLink()} className="h-11 w-full">
                    Compartir
                  </Button>
                ) : null}
                {publicUrl ? (
                  <a
                    href={publicUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-11 items-center justify-center rounded-[var(--r-md)] border border-border bg-surface text-sm font-semibold text-ink"
                  >
                    Ver como cliente
                  </a>
                ) : null}
              </div>
              {copyStatus ? (
                <p role="status" className="text-sm font-medium text-ok">
                  {copyStatus}
                </p>
              ) : null}
              <div className="border-t border-border pt-3 text-sm">
                <p className="font-semibold text-ink">Qué ven tus clientes</p>
                <ul className="mt-2 flex flex-col gap-1 text-ink-muted">
                  <li>✓ Foto, nombre y precio</li>
                  <li>✓ Tallas, colores y pares disponibles</li>
                  <li>✗ Costos</li>
                  <li>✗ Stock real y apartados</li>
                  <li>✗ Tus clientes y ventas</li>
                </ul>
              </div>
            </div>

            {isOwner ? (
              <section className="flex flex-col gap-3">
                <SectionHead title="Seguridad del enlace" />
                {confirmAction === "rotate" ? (
                  <div className="flex flex-col gap-3 rounded-[var(--r-lg)] border border-warning/40 bg-warning-soft/40 p-4">
                    <p className="text-sm font-semibold text-ink">¿Renovar el enlace?</p>
                    <p className="text-xs text-ink-muted">
                      El enlace actual dejará de funcionar de inmediato. Tendrás que enviar el nuevo.
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <Button type="button" variant="secondary" disabled={busy} onClick={() => setConfirmAction(null)} className="h-11">
                        Cancelar
                      </Button>
                      <Button type="button" variant="primary" disabled={busy} onClick={() => void doRotate()} className="h-11">
                        {busy ? "Renovando…" : "Renovar"}
                      </Button>
                    </div>
                  </div>
                ) : confirmAction === "disable" ? (
                  <div className="flex flex-col gap-3 rounded-[var(--r-lg)] border border-danger/30 bg-surface p-4">
                    <p className="text-sm font-semibold text-ink">¿Desactivar?</p>
                    <p className="text-xs text-ink-muted">
                      Tu enlace dejará de mostrar productos. Si lo vuelves a activar será el mismo enlace.
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <Button type="button" variant="secondary" disabled={busy} onClick={() => setConfirmAction(null)} className="h-11">
                        Cancelar
                      </Button>
                      <Button type="button" variant="danger" disabled={busy} onClick={() => void doDisable()} className="h-11">
                        {busy ? "Desactivando…" : "Desactivar"}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={!online || busy}
                      onClick={() => setConfirmAction("rotate")}
                      className="h-11 w-full"
                    >
                      Renovar enlace
                    </Button>
                    <button
                      type="button"
                      disabled={!online || busy}
                      onClick={() => setConfirmAction("disable")}
                      className="h-11 w-full rounded-[var(--r-md)] text-sm font-semibold text-danger disabled:opacity-50"
                    >
                      Desactivar catálogo
                    </button>
                  </div>
                )}
              </section>
            ) : null}
          </>
        )}

        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
      </Sheet>
    </div>
  );
}
