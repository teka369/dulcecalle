"use client";

import { useEffect, useState } from "react";
import { getPwaApi } from "@/data/pwa/api";
import { fashionConfig, withLowStockThreshold, DEFAULT_LOW_STOCK_THRESHOLD } from "@/domain/inventory/fashion";
import { errorText } from "@/domain/ux/user-message";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { SectionHead } from "@/components/ui/SectionHead";

/** B4 — Ajustes → Inventario (fashion): low-stock threshold per variant, saved in modesConfig. */
export function FashionInventorySettings() {
  const [modesConfig, setModesConfig] = useState<Record<string, unknown> | null>(null);
  const [raw, setRaw] = useState(String(DEFAULT_LOW_STOCK_THRESHOLD));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    getPwaApi()
      .business.get()
      .then((b) => {
        setModesConfig(b.modesConfig ?? {});
        setRaw(String(fashionConfig(b.modesConfig).lowStockThreshold));
      })
      .catch(() => undefined);
  }, []);

  async function save() {
    const n = Number.parseInt(raw, 10);
    if (!Number.isInteger(n) || n < 0 || n > 999 || String(n) !== raw.trim()) {
      setMsg({ ok: false, text: "Escribe un número entero entre 0 y 999." });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const next = withLowStockThreshold(modesConfig, n);
      const b = await getPwaApi().business.update({ modesConfig: next });
      setModesConfig(b.modesConfig ?? next);
      setMsg({ ok: true, text: "Guardado." });
    } catch (e) {
      setMsg({ ok: false, text: errorText(e, "No se pudo guardar.") });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex flex-col gap-2" aria-label="Inventario">
      <SectionHead title="Inventario" />
      <label className="text-sm">
        Stock bajo por talla (unidades)
        <Input value={raw} onChange={(e) => setRaw(e.target.value.replace(/[^\d]/g, ""))} inputMode="numeric" aria-label="Stock bajo por talla" disabled={modesConfig === null} />
      </label>
      <p className="text-xs text-ink-muted">Una prenda se marca «Bajo» si alguna talla tiene esta cantidad o menos (y más de 0).</p>
      {msg ? (
        <p role={msg.ok ? "status" : "alert"} className={`text-sm ${msg.ok ? "text-ink" : "text-danger"}`}>
          {msg.text}
        </p>
      ) : null}
      <Button variant="secondary" onClick={() => void save()} disabled={busy || modesConfig === null}>
        {busy ? "Guardando…" : "Guardar umbral"}
      </Button>
    </section>
  );
}
