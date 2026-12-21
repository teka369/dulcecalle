"use client";

import { LAYAWAY_COPY } from "@/domain/layaway";

export function OfflineLayawayNotice({ capturedAt }: { capturedAt?: number | null } = {}) {
  const lastSaved = capturedAt
    ? new Intl.DateTimeFormat("es-CO", { dateStyle: "medium", timeStyle: "short" }).format(capturedAt)
    : null;
  return (
    <div role="status" data-testid="layaway-offline" className="rounded-[var(--r-md)] border border-warning bg-warning-soft px-3 py-2.5 text-sm">
      <p className="font-semibold text-ink">Sin conexión: consulta de apartados</p>
      <p className="text-ink-muted">
        Puedes revisar la última copia guardada en este dispositivo. {lastSaved ? `Última actualización: ${lastSaved}.` : ""}
      </p>
      <p className="mt-1 text-ink-muted">
        Para crear, abonar, marcar como listo, entregar o cancelar un apartado necesitas Internet. Estas acciones modifican pagos y reservas de inventario.
      </p>
    </div>
  );
}
