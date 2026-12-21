"use client";

import { errorText } from "@/domain/ux/user-message";
import { useRouter } from "next/navigation";
import { navigateOfflineAware } from "@/data/pwa/offline-nav";
import { useState } from "react";
import { INVENTORY_ERRORS } from "@/domain/inventory";
import { useInventory } from "@/store/inventoryStore";
import { useBusinessMode } from "@/components/brand/use-business-mode";
import { ProductImageManager } from "@/components/product/ProductImageManager";
import { getPwaApi } from "@/data/pwa/api";
import type { RemoteProductImage } from "@/data/http/mappers";
import { Input } from "@/components/ui/Input";
import { HeroBlock } from "@/components/ui/HeroBlock";
import { Sheet } from "@/components/ui/Sheet";
import { SectionHead } from "@/components/ui/SectionHead";
import { AmountField, amountInputInvalid } from "@/components/ui/AmountField";
import { StateBlock } from "@/components/ui/StateBlock";
import { ActionBar, ACTION_BAR_SPACE } from "@/components/ui/ActionBar";
import { ActionToast } from "@/components/ui/ActionToast";
import { QtyStepper } from "@/components/inventory/QtyStepper";

export default function AgregarProductoPage() {
  const router = useRouter();
  const mode = useBusinessMode();
  const { createProduct } = useInventory();
  const [name, setName] = useState("");
  const [category, setCategory] = useState("");
  const [description, setDescription] = useState("");
  const [priceRaw, setPriceRaw] = useState("");
  const [stockRaw, setStockRaw] = useState("");
  const [costRaw, setCostRaw] = useState("");
  const [gifted, setGifted] = useState(false);
  const [unknownCost, setUnknownCost] = useState(false);
  const [tipo, setTipo] = useState<"venta" | "insumo" | "combo">("venta");
  const effectiveTipo = mode === "candy" ? tipo : tipo === "combo" ? "venta" : tipo;
  const sellable = effectiveTipo === "venta";
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [createdImages, setCreatedImages] = useState<RemoteProductImage[]>([]);

  async function reloadCreatedImages(id: string) {
    try {
      setCreatedImages(await getPwaApi().products.listImages(id));
    } catch {
      /* offline: pending list inside the manager still shows */
    }
  }

  function toggleGifted(checked: boolean) {
    setGifted(checked);
    if (checked) setUnknownCost(false);
  }

  function toggleUnknownCost(checked: boolean) {
    setUnknownCost(checked);
    if (checked) {
      setGifted(false);
      setStockRaw("0");
      setCostRaw("");
    }
  }

  async function onSave() {
    if (amountInputInvalid()) return;
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      const result = await createProduct({
        name,
        ...(mode === "fashion" && category.trim() ? { category: category.trim() } : {}),
        ...(mode === "fashion" && description.trim() ? { description: description.trim() } : {}),
        priceRaw: priceRaw || "0",
        stockRaw: unknownCost ? "0" : stockRaw || "0",
        avgCostRaw: gifted || unknownCost ? "0" : costRaw || "0",
        gifted: unknownCost ? false : gifted,
        sellable,
        kind: effectiveTipo === "combo" ? "combo" : "standard",
      });
      setToast(
        result.mode === "offline"
          ? "Producto guardado sin conexión"
          : "Producto guardado",
      );
      setCreatedId(result.id);
    } catch (e) {
      setError(errorText(e, INVENTORY_ERRORS.emptyProductName));
      setBusy(false);
    }
  }

  const label = "text-xs font-semibold uppercase tracking-wide text-ink-muted";
  const group = "flex flex-col gap-4 rounded-[var(--r-lg)] border border-border bg-surface p-3";

  const tipoOptions = (
    [
      ["venta", "Para vender", "Aparece en ventas y en el catálogo de clientes."],
      ["insumo", "Insumo", "No se vende. Se compra con proveedor."],
      ...(mode === "candy"
        ? ([
            [
              "combo",
              "Combo para preparar",
              "Lote que se transforma con Preparar. Nunca se vende. El tipo no se puede cambiar cuando ya tiene stock.",
            ],
          ] as const)
        : []),
    ] as const
  );

  if (createdId) {
    return (
      <div className={`flex flex-col ${ACTION_BAR_SPACE}`}>
        <HeroBlock size="compact" title="Fotos del producto" subtitle={toast ?? undefined} />
        <Sheet>
          <p className="text-sm text-ink-muted">Agrega fotos ahora o termina y hazlo después desde el producto.</p>
          <ProductImageManager
            productId={createdId}
            images={createdImages}
            onChanged={() => void reloadCreatedImages(createdId)}
          />
        </Sheet>
        <ActionBar primary={{ label: "Terminar", onClick: () => navigateOfflineAware(router, `/inventario/${createdId}`) }} />
      </div>
    );
  }

  return (
    <div className={`flex flex-col ${ACTION_BAR_SPACE}`}>
      <HeroBlock size="compact" back={{ href: "/inventario", label: "Volver a Inventario" }} title="Agregar producto" />

      <Sheet>
        <section className="flex flex-col gap-2">
          <SectionHead title="Básico" />
          <div className={group}>
            <div>
              <label className={label} htmlFor="nombre">
                Nombre
              </label>
              <Input id="nombre" value={name} onChange={(e) => setName(e.target.value)} className="mt-2" autoFocus />
            </div>
            <AmountField label="Precio venta" value={priceRaw} onChange={setPriceRaw} />
            {mode === "fashion" ? (
              <>
                <div>
                  <label htmlFor="prod-categoria" className={label}>Categoría (opcional)</label>
                  <Input
                    id="prod-categoria"
                    placeholder="Ej: Calzado, Camisas (vacío = General)"
                    maxLength={60}
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="mt-2"
                  />
                </div>
                <div>
                  <label htmlFor="prod-descripcion" className={label}>Descripción corta (opcional)</label>
                  <textarea
                    id="prod-descripcion"
                    rows={2}
                    maxLength={240}
                    placeholder="Material, horma o detalle para tus clientes (máx. 240 caracteres)"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    className="mt-2 w-full rounded-[var(--r-md)] border border-border bg-surface px-3 py-2.5 text-sm text-ink placeholder:text-ink-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ink)]"
                  />
                </div>
              </>
            ) : null}
          </div>
        </section>

        <section className="flex flex-col gap-2">
          <SectionHead title="Stock" />
          <div className={group}>
            {unknownCost ? (
              <p className="text-sm text-ink-muted">
                Stock inicial: <strong>0</strong>. Luego agrega las unidades desde <strong>Surtir</strong> con su costo real.
              </p>
            ) : (
              <>
                <QtyStepper label="Stock inicial" value={stockRaw} onChange={setStockRaw} />
                {gifted ? (
                  <p className="text-sm text-ink-muted">Costo $ 0 real (nota «Me lo regalaron»).</p>
                ) : (
                  <AmountField
                    label={effectiveTipo === "combo" ? "Costo del lote" : "Costo unitario"}
                    value={costRaw}
                    onChange={setCostRaw}
                  />
                )}
              </>
            )}

            <label className="flex min-h-11 items-start gap-3 text-sm">
              <input
                type="checkbox"
                checked={gifted}
                onChange={(e) => toggleGifted(e.target.checked)}
                className="mt-1 h-5 w-5 shrink-0 border-border"
                data-testid="prod-gifted"
              />
              <span>
                <span className="font-medium">Me lo regalaron</span>
                <span className="mt-1 block text-ink-muted">
                  {gifted
                    ? "Queda guardado con costo $0 real (nota «Me lo regalaron»)."
                    : "Marca esto solo si estas unidades de verdad te costaron $0."}
                </span>
              </span>
            </label>

            <label className="flex min-h-11 items-start gap-3 text-sm">
              <input
                type="checkbox"
                checked={unknownCost}
                onChange={(e) => toggleUnknownCost(e.target.checked)}
                className="mt-1 h-5 w-5 shrink-0 border-border"
                data-testid="prod-unknown-cost"
              />
              <span>
                <span className="font-medium">No conozco el costo todavía</span>
                <span className="mt-1 block text-ink-muted">
                  {unknownCost
                    ? "Se creará con stock 0 para no inventar ganancias falsas. Luego agrega las unidades desde Surtir con su costo real."
                    : "Si aún no sabes cuánto te costó, créalo en 0 y súrtelo después cuando tengas el dato."}
                </span>
              </span>
            </label>
          </div>
        </section>

        <section className="flex flex-col gap-2">
          <SectionHead title="Tipo" />
          <div className={group} role="radiogroup" aria-label="Tipo de producto">
            {tipoOptions.map(([value, title, hint]) => (
              <label key={value} className="flex min-h-11 items-start gap-3 text-sm">
                <input
                  type="radio"
                  name="tipo"
                  value={value}
                  checked={effectiveTipo === value}
                  onChange={() => setTipo(value)}
                  className="mt-1 h-5 w-5 shrink-0 border-border"
                />
                <span>
                  <span className="font-medium">{title}</span>
                  <span className="mt-1 block text-ink-muted">{hint}</span>
                </span>
              </label>
            ))}
          </div>
        </section>

        <section className="flex flex-col gap-2">
          <SectionHead title="Fotos" />
          <p className="text-sm text-ink-muted">Fotos del producto: las agregas después de guardar.</p>
        </section>

        {error ? <StateBlock kind="error" title={error} /> : null}
      </Sheet>

      <ActionBar primary={{ label: "Guardar producto", onClick: () => void onSave(), busy }} />
      <ActionToast text={toast} />
    </div>
  );
}
