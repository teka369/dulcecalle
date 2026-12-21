"use client";

import { useEffect, useRef, useState } from "react";
import type { RemoteProduct } from "@/data/http/mappers";
import { parseAmountInput } from "@/domain/money/limits";
import { errorText } from "@/domain/ux/user-message";
import { inventoryStore } from "@/store/inventoryStore";
import { isCombo } from "@/components/inventory/inventory";
import { useFashionConfig } from "@/components/fashion/use-fashion-config";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

type Snapshot = {
  name: string;
  price: string;
  category: string;
  description: string;
  low: string;
  sellable: boolean;
};

function snapshotFrom(p: RemoteProduct): Snapshot {
  return {
    name: p.name,
    price: String(p.price),
    category: p.category || "General",
    description: p.description ?? "",
    low: String(p.lowStockAt),
    sellable: p.sellable,
  };
}

export function ProductInfoCard({
  product,
  onSaved,
}: {
  product: RemoteProduct;
  onSaved: (updated: RemoteProduct) => void;
}) {
  const cfg = useFashionConfig();
  const archived = Boolean(product.archivedAt);
  const [editing, setEditing] = useState(false);
  const [snap, setSnap] = useState<Snapshot>(() => snapshotFrom(product));
  const [name, setName] = useState(snap.name);
  const [price, setPrice] = useState(snap.price);
  const [category, setCategory] = useState(snap.category);
  const [description, setDescription] = useState(snap.description);
  const [low, setLow] = useState(snap.low);
  const [sellable, setSellable] = useState(snap.sellable);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  const nameRef = useRef<HTMLInputElement | null>(null);
  const editBtnRef = useRef<HTMLButtonElement | null>(null);
  const keepEditingRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (editing) return;
    const next = snapshotFrom(product);
    setSnap(next);
    setName(next.name);
    setPrice(next.price);
    setCategory(next.category);
    setDescription(next.description);
    setLow(next.low);
    setSellable(next.sellable);
  }, [product, editing]);

  const dirty =
    editing &&
    (name !== snap.name ||
      price !== snap.price ||
      category !== snap.category ||
      description !== snap.description ||
      low !== snap.low ||
      sellable !== snap.sellable);

  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  useEffect(() => {
    if (!savedNotice) return;
    const t = window.setTimeout(() => setSavedNotice(false), 4000);
    return () => window.clearTimeout(t);
  }, [savedNotice]);

  useEffect(() => {
    if (confirmDiscard) keepEditingRef.current?.focus();
  }, [confirmDiscard]);

  const nameErr = editing && !name.trim() ? "Ponle un nombre para guardarlo." : null;
  const priceParsed = parseAmountInput(price);
  const priceErr = editing && "error" in priceParsed ? priceParsed.error : null;
  const lowErr = editing && (low.trim() === "" || !/^\d+$/.test(low.trim())) ? "Escribe un número entero (0 o más)." : null;
  const hasValidationError = Boolean(nameErr || priceErr || lowErr);

  function enterEdit() {
    if (archived) return;
    const current = snapshotFrom(product);
    setSnap(current);
    setName(current.name);
    setPrice(current.price);
    setCategory(current.category);
    setDescription(current.description);
    setLow(current.low);
    setSellable(current.sellable);
    setError(null);
    setConfirmDiscard(false);
    setSavedNotice(false);
    setEditing(true);
    window.requestAnimationFrame(() => {
      const el = nameRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
        el.scrollIntoView({ block: "nearest" });
      }
    });
  }

  function restoreAndExit() {
    setName(snap.name);
    setPrice(snap.price);
    setCategory(snap.category);
    setDescription(snap.description);
    setLow(snap.low);
    setSellable(snap.sellable);
    setError(null);
    setConfirmDiscard(false);
    setEditing(false);
    window.requestAnimationFrame(() => editBtnRef.current?.focus());
  }

  function requestCancel() {
    if (busy) return;
    if (!dirty) {
      restoreAndExit();
      return;
    }
    setConfirmDiscard(true);
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!editing || busy || hasValidationError || !dirty) return;
    setBusy(true);
    setError(null);
    try {
      await inventoryStore.patchProduct({
        productId: product.id,
        name: name.trim(),
        category: category.trim() || "General",
        description: description.trim() || null,
        priceRaw: price,
        lowStockAtRaw: low,
        sellable,
      });
      const updated = await inventoryStore.getProduct(product.id);
      if (updated) {
        const nextSnap = snapshotFrom(updated);
        setSnap(nextSnap);
        setName(nextSnap.name);
        setPrice(nextSnap.price);
        setCategory(nextSnap.category);
        setDescription(nextSnap.description);
        setLow(nextSnap.low);
        setSellable(nextSnap.sellable);
        onSaved(updated);
      }
      setEditing(false);
      setConfirmDiscard(false);
      setSavedNotice(true);
      window.requestAnimationFrame(() => editBtnRef.current?.focus());
    } catch (err: unknown) {
      setError(errorText(err, "No se pudo guardar."));
    } finally {
      setBusy(false);
    }
  }

  const ro = !editing || archived;
  const fieldClass = ro
    ? "field-ro"
    : "border-[var(--border-strong)] bg-surface text-ink focus-visible:ring-2 focus-visible:ring-[var(--ink)]";

  return (
    <form
      onSubmit={(e) => void onSubmit(e)}
      onKeyDown={(e) => {
        if (e.key === "Escape" && editing) {
          e.preventDefault();
          requestCancel();
        }
      }}
      data-testid="product-info-card"
      data-editing={editing ? "true" : "false"}
      className={`flex flex-col gap-4 rounded-[var(--r-lg)] border bg-surface p-4 md:p-5 ${
        editing ? "border-[var(--border-strong)] ring-1 ring-[var(--border-strong)]" : "border-border"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold text-ink">Datos del producto</h2>
          {archived ? (
            <Badge tone="danger">Archivado</Badge>
          ) : editing ? (
            <Badge tone="info">Editando</Badge>
          ) : (
            <Badge tone="neutral">Solo lectura</Badge>
          )}
          {savedNotice ? (
            <span role="status" className="text-xs font-semibold text-ok">
              ✓ Cambios guardados
            </span>
          ) : null}
        </div>
        {!archived && !editing ? (
          <Button
            ref={editBtnRef}
            type="button"
            variant="secondary"
            onClick={enterEdit}
            className="h-11 px-4"
            data-testid="product-info-edit"
          >
            Editar
          </Button>
        ) : null}
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="flex flex-col gap-1.5 md:col-span-2">
          <label htmlFor="editar-nombre-prod" className="text-sm font-medium text-ink">
            Nombre
          </label>
          <Input
            ref={nameRef}
            id="editar-nombre-prod"
            disabled={ro}
            value={name}
            aria-invalid={nameErr ? true : undefined}
            aria-describedby={nameErr ? "editar-nombre-err" : undefined}
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
            className={fieldClass}
          />
          {nameErr ? (
            <p id="editar-nombre-err" className="text-sm text-danger">
              {nameErr}
            </p>
          ) : null}
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="editar-precio-prod" className="text-sm font-medium text-ink">
            Precio de venta
          </label>
          <div className="relative">
            <span
              aria-hidden
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm font-semibold text-ink-muted"
            >
              $
            </span>
            <Input
              id="editar-precio-prod"
              inputMode="numeric"
              disabled={ro}
              value={price}
              aria-invalid={priceErr ? true : undefined}
              aria-describedby={priceErr ? "editar-precio-err" : undefined}
              onChange={(e) => {
                setPrice(e.target.value);
                setError(null);
              }}
              className={`pl-7 tabular-nums ${fieldClass}`}
            />
          </div>
          {priceErr ? (
            <p id="editar-precio-err" className="text-sm text-danger">
              {priceErr}
            </p>
          ) : null}
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="editar-low-prod" className="text-sm font-medium text-ink">
            Umbral de stock bajo
          </label>
          <Input
            id="editar-low-prod"
            inputMode="numeric"
            disabled={ro}
            value={low}
            aria-invalid={lowErr ? true : undefined}
            aria-describedby="editar-low-help"
            onChange={(e) => {
              setLow(e.target.value.replace(/\D/g, ""));
              setError(null);
            }}
            className={`tabular-nums ${fieldClass}`}
          />
          <p id="editar-low-help" className="text-xs text-ink-muted">
            Avisa cuando el total del producto sea ≤ este número. Las tallas usan el umbral general de la tienda ({cfg.lowStockThreshold}).
          </p>
          {lowErr ? <p className="text-sm text-danger">{lowErr}</p> : null}
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="editar-categoria-prod" className="text-sm font-medium text-ink">
            Categoría
          </label>
          <Input
            id="editar-categoria-prod"
            disabled={ro}
            maxLength={60}
            value={category}
            placeholder="General"
            onChange={(e) => {
              setCategory(e.target.value);
              setError(null);
            }}
            className={fieldClass}
          />
        </div>

        <div className="flex flex-col gap-1.5 md:col-span-2">
          <label htmlFor="editar-descripcion-prod" className="text-sm font-medium text-ink">
            Descripción corta (opcional)
          </label>
          <textarea
            id="editar-descripcion-prod"
            rows={2}
            maxLength={240}
            disabled={ro}
            value={description}
            placeholder={ro ? "Sin descripción" : "Material, horma o detalle para tus clientes (máx. 240 caracteres)"}
            onChange={(e) => {
              setDescription(e.target.value);
              setError(null);
            }}
            className={`w-full rounded-[var(--r-md)] border px-3 py-2.5 text-sm outline-none ${fieldClass}`}
          />
        </div>
      </div>

      {isCombo(product) ? (
        <p className="text-sm text-ink-muted">
          Es un combo histórico: nunca se vende.
        </p>
      ) : (
        <div className="flex items-start justify-between gap-3 pt-1">
          <div>
            <label htmlFor="editar-vende-prod" className="text-sm font-medium text-ink">
              Se vende
            </label>
            <p className="mt-0.5 text-xs text-ink-muted">
              Si lo apagas, no aparece para vender ni en el catálogo de clientes.
            </p>
          </div>
          <button
            id="editar-vende-prod"
            type="button"
            role="switch"
            aria-checked={sellable}
            disabled={ro}
            onClick={() => {
              setSellable((v) => !v);
              setError(null);
            }}
            className={`relative mt-0.5 inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors ${
              ro
                ? "cursor-default border-border-strong border-dashed bg-surface-2"
                : sellable
                  ? "border-ink bg-ink"
                  : "border-border-strong bg-surface-2"
            }`}
          >
            <span
              aria-hidden
              className={`inline-block size-5 rounded-full transition-transform ${
                sellable ? "translate-x-6" : "translate-x-1"
              } ${ro ? "bg-ink-muted" : sellable ? "bg-surface" : "bg-ink"}`}
            />
          </button>
        </div>
      )}

      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}

      {editing ? (
        confirmDiscard ? (
          <div className="flex flex-col gap-2 rounded-[var(--r-md)] border border-warning/40 bg-warning-soft/40 p-3">
            <p className="text-sm font-medium text-ink">¿Descartar los cambios?</p>
            <div className="grid grid-cols-2 gap-2">
              <Button
                ref={keepEditingRef}
                type="button"
                variant="primary"
                onClick={() => setConfirmDiscard(false)}
                className="h-11"
              >
                Seguir editando
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={restoreAndExit}
                className="h-11"
              >
                Descartar
              </Button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={requestCancel}
              className="h-11"
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={busy || !dirty || hasValidationError}
              className="h-11"
            >
              {busy ? "Guardando…" : "Guardar cambios"}
            </Button>
          </div>
        )
      ) : null}

      <p className="text-xs text-ink-muted">
        El stock y el costo promedio cambian solo con movimientos (Surtir y Ajustes). Tallas, fotos e historial se editan abajo, sin pulsar «Editar».
      </p>
    </form>
  );
}
