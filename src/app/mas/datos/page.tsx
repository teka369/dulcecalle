"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { getPwaAuthSession } from "@/data/http/session";
import { getPwaApi, resetPwaApi } from "@/data/pwa/api";
import { usePrep } from "@/store/prepStore";
import { useSync } from "@/store/syncStore";
import { useBusinessMode } from "@/components/brand/use-business-mode";
import { SyncStatusSummary } from "@/components/shell/SyncStatusSummary";
import { StorageProtectionCard } from "@/components/shell/StorageProtectionCard";
import { Button } from "@/components/ui/Button";
import { HeroBlock } from "@/components/ui/HeroBlock";
import { Sheet } from "@/components/ui/Sheet";
import { SectionHead } from "@/components/ui/SectionHead";
import { RowGroup } from "@/components/ui/RowGroup";
import { Row } from "@/components/ui/Row";

export default function DatosPage() {
  const router = useRouter();
  const [done, setDone] = useState(false);
  const { phase, lastReadyAt, start, openPanel } = usePrep();
  const { online: syncOnline, counts, flushing, authRequired, lastDoneAt, syncNow } = useSync();
  const onlineOnly = useBusinessMode() === "ledger";
  const canSync = syncOnline && (counts.total > 0 || (counts.backups ?? 0) > 0) && !flushing && !authRequired;
  const [online, setOnline] = useState(true);

  useEffect(() => {
    try {
      setOnline(navigator.onLine);
    } catch {
      /* ignore */
    }
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  async function onLogout() {
    try {
      await getPwaApi().auth.logout();
    } catch {
      getPwaAuthSession().clear();
    }
    resetPwaApi();
    setDone(true);
    router.replace("/login");
  }

  return (
    <div className="flex flex-col pb-6">
      <HeroBlock
        size="compact"
        back={{ href: "/mas", label: "Volver a Más" }}
        title="Datos"
        subtitle="El negocio vive en tu cuenta y en este dispositivo"
      />
      <Sheet>
        <p className="text-sm text-ink-muted">
          Ventas, fiados, caja e inventario que ya se enviaron quedan en tu cuenta.
          Este teléfono también guarda una copia para trabajar sin conexión y las operaciones que todavía no se han enviado.
          Si sales de la cuenta, lo que ya está en tu cuenta no se borra. Cerrar sesión tampoco borra esa copia local.
        </p>
        <section className="flex flex-col gap-2" aria-label="Sincronización y almacenamiento" data-testid="datos-sync-storage">
          <SectionHead title="Sincronización y almacenamiento" />
          <SyncStatusSummary
            online={syncOnline}
            counts={counts}
            flushing={flushing}
            authRequired={authRequired}
            lastDoneAt={lastDoneAt}
          />
          {canSync && (
            <Button type="button" variant="primary" onClick={() => void syncNow()} className="w-full">
              Sincronizar ahora
            </Button>
          )}
          <RowGroup label="Pendientes y almacenamiento">
            <Row href="/sincronizacion" title="Ver pendientes y detalle" />
          </RowGroup>
          <StorageProtectionCard />
        </section>

        <section className="flex flex-col gap-2" data-testid="datos-offline">
          <SectionHead title="Sin conexión" />
          <div className="rounded-[var(--r-lg)] border border-border bg-surface p-3">
            {onlineOnly ? (
              <>
                <p className="text-sm font-medium text-ink">Este negocio trabaja con conexión</p>
                <p className="mt-1 text-xs text-ink-muted">
                  El registro de ingresos se guarda directo en tu cuenta, así que no necesita preparación para usar sin internet.
                </p>
              </>
            ) : (
              <>
                <p className="text-sm font-medium text-ink">Preparación para trabajar sin conexión</p>
                <p className="mt-1 text-xs text-ink-muted" data-testid="datos-prep-status">
                  {phase === "ready" && lastReadyAt
                    ? `Dispositivo preparado el ${new Date(lastReadyAt).toLocaleString()}. Se actualiza solo cuando hace falta.`
                    : phase === "preparing"
                      ? "Preparando este dispositivo…"
                      : phase === "failed"
                        ? "La preparación quedó incompleta. Se reintenta sola al volver la conexión."
                        : "Se prepara sola al entrar, cuando hay conexión."}
                </p>
                <Button
                  type="button"
                  variant="primary"
                  onClick={() => void start({ refresh: true })}
                  disabled={!online || phase === "preparing"}
                  className="mt-3 w-full"
                >
                  Actualizar preparación offline
                </Button>
                {phase !== "idle" && (
                  <Button type="button" variant="secondary" onClick={openPanel} className="mt-2 w-full">
                    Ver detalle de la preparación
                  </Button>
                )}
              </>
            )}
          </div>
        </section>

        <section className="flex flex-col gap-2" aria-label="Sesión">
          <div className="rounded-[var(--r-lg)] border border-danger/30 bg-surface p-3">
            <p className="text-sm font-semibold text-ink">Cerrar sesión en este teléfono</p>
            <p className="mt-1 text-sm text-ink-muted">Quita la sesión de aquí. No toca productos, ventas ni deudas.</p>
            <button
              type="button"
              onClick={() => void onLogout()}
              className="mt-3 flex min-h-11 w-full items-center justify-center rounded-[var(--r-md)] border border-danger bg-surface text-sm font-semibold text-danger"
            >
              Cerrar sesión
            </button>
          </div>
          {done && (
            <p role="status" className="text-sm text-ink-muted">
              Sesión cerrada. Puedes entrar de nuevo.
            </p>
          )}
        </section>
      </Sheet>
    </div>
  );
}
