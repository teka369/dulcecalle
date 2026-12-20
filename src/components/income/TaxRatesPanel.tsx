"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { HeroBlock } from "@/components/ui/HeroBlock";
import { Sheet } from "@/components/ui/Sheet";
import { useOnline } from "@/components/shell/use-online";
import { useIsBusinessOwner } from "@/components/account/BusinessProfileForm";
import { getPwaApi } from "@/data/pwa/api";
import type { RemoteTaxRate } from "@/data/http/income-mappers";
import { computeEntry, INCOME_COPY, parseRatePercent, rateLabel } from "@/domain/income";
import { formatCop } from "@/domain/money";
import { errorText } from "@/domain/ux/user-message";

const inputCls = "min-h-11 w-full rounded-[var(--r-md)] border border-border bg-surface px-3 text-sm text-ink";

/** B7 — Impuestos (ledger): none predefined; the owner adds them (incluido / adicional) and can deactivate them. */
export function TaxRatesPanel() {
  const online = useOnline();
  const isOwner = useIsBusinessOwner();
  const [rates, setRates] = useState<RemoteTaxRate[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [rate, setRate] = useState("");
  const [mode, setMode] = useState<"included" | "added">("included");
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setError(null);
    getPwaApi()
      .income.taxRates()
      .then(setRates)
      .catch((e) => setError(errorText(e, "No se pudieron cargar los impuestos.")));
  }, []);
  useEffect(() => {
    if (online) load();
  }, [online, load]);

  const bp = parseRatePercent(rate);
  const example = bp ? computeEntry(mode === "included" ? 100_000 + Math.round(bp * 10) : 100_000, [{ name: "x", rateBp: bp, mode }]) : null;

  async function add() {
    setFormError(null);
    if (!name.trim()) return setFormError("Ponle un nombre al impuesto (por ejemplo IVA).");
    if (!bp) return setFormError("Escribe la tarifa en porcentaje, entre 0,01 y 100.");
    setBusy(true);
    try {
      await getPwaApi().income.createTaxRate({ name: name.trim(), rateBp: bp, mode });
      setName("");
      setRate("");
      load();
    } catch (e) {
      setFormError(errorText(e, "No se pudo guardar el impuesto."));
    } finally {
      setBusy(false);
    }
  }

  async function toggle(r: RemoteTaxRate) {
    setError(null);
    try {
      await getPwaApi().income.updateTaxRate(r.id, { active: !r.active });
      load();
    } catch (e) {
      setError(errorText(e, "No se pudo cambiar el impuesto."));
    }
  }

  return (
    <div className="flex flex-col pb-24">
      <HeroBlock size="compact" title="Impuestos" subtitle="Se aplican al registrar un ingreso" back={{ href: "/mas", label: "Más" }} />
      <Sheet>
        <div className="flex flex-col gap-3">
          {!online ? <p className="rounded-[var(--r-md)] bg-surface-2 p-3 text-sm text-ink">{INCOME_COPY.online}</p> : null}
          <p className="text-sm text-ink-muted">
            No hay impuestos predefinidos. «Incluido»: el monto que escribes ya lo trae (neto = bruto − impuesto). «Adicional»: se suma al monto. Redondeo al peso, una vez por asiento.
          </p>
          {error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}
          {rates && rates.length === 0 ? <p className="text-sm font-semibold" data-testid="tax-rates-empty">{INCOME_COPY.noTaxes}</p> : null}
          {rates && rates.length > 0 ? (
            <ul className="flex flex-col gap-2" aria-label="Impuestos">
              {rates.map((r) => (
                <li key={r.id} data-testid="tax-rate-row" className="flex min-h-12 items-center justify-between gap-2 rounded-[var(--r-md)] border border-border bg-surface px-3 py-2">
                  <span className="min-w-0">
                    <span className="block font-semibold text-ink">
                      {r.name} {rateLabel(r.rateBp)}
                    </span>
                    <span className="text-xs text-ink-muted">
                      {r.mode === "included" ? "Incluido" : "Adicional"} · {r.active ? "Activo" : "Inactivo"}
                    </span>
                  </span>
                  {isOwner ? (
                    <button type="button" className="min-h-11 shrink-0 px-2 text-sm font-semibold underline" onClick={() => toggle(r)} disabled={!online}>
                      {r.active ? "Desactivar" : "Activar"}
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
          {isOwner ? (
            <section className="flex flex-col gap-2 rounded-[var(--r-lg)] border border-border bg-surface p-3" aria-label="Nuevo impuesto">
              <h2 className="text-sm font-semibold text-ink">Nuevo impuesto</h2>
              <label className="flex flex-col gap-1 text-xs text-ink-muted">
                Nombre
                <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} className={inputCls} placeholder="IVA" />
              </label>
              <label className="flex flex-col gap-1 text-xs text-ink-muted">
                Tarifa (%)
                <input value={rate} onChange={(e) => setRate(e.target.value)} inputMode="decimal" className={inputCls} placeholder="19" />
              </label>
              <div className="flex gap-2" role="group" aria-label="Tipo">
                {(["included", "added"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={mode === m}
                    onClick={() => setMode(m)}
                    className={"min-h-11 flex-1 rounded-full border px-3 text-sm " + (mode === m ? "border-ink bg-ink text-surface" : "border-border bg-surface text-ink")}
                  >
                    {m === "included" ? "Incluido" : "Adicional"}
                  </button>
                ))}
              </div>
              {example ? (
                <p className="text-xs text-ink-muted" aria-live="polite">
                  Ejemplo: bruto {formatCop(example.grossCOP)} · impuesto {formatCop(example.taxCOP)} · neto {formatCop(example.netCOP)}
                </p>
              ) : null}
              {formError ? (
                <p role="alert" className="text-sm text-danger">
                  {formError}
                </p>
              ) : null}
              <Button type="button" onClick={add} disabled={busy || !online}>
                {busy ? "Guardando…" : "Agregar impuesto"}
              </Button>
            </section>
          ) : (
            <p className="text-sm text-ink-muted">Solo el dueño del negocio configura los impuestos.</p>
          )}
        </div>
      </Sheet>
    </div>
  );
}
