"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  fetchPublicCatalog,
  type PublicCatalogPayload,
  type PublicCatalogProduct,
} from "@/data/http/public-catalog";
import { availabilityLine, availableSizesOf, categoriesOf, filterCustomerProducts } from "@/domain/inventory/catalog";
import { BrandLogo } from "@/components/account/BrandLogo";
import { Input } from "@/components/ui/Input";
import { PublicProductCard, toFashionShape } from "./PublicProductCard";
import { PublicProductDetail } from "./PublicProductDetail";
import { PublicCenteredNotice, PublicSkeletonGrid } from "./PublicStates";
import { parsePalette } from "@/theme/palettes";

function dateKeyForTz(iso: string, tz: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz || "America/Bogota",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date(iso));
    const y = parts.find((p) => p.type === "year")?.value ?? "2026";
    const m = parts.find((p) => p.type === "month")?.value ?? "01";
    const d = parts.find((p) => p.type === "day")?.value ?? "01";
    return `${y}-${m}-${d}`;
  } catch {
    return iso.slice(0, 10);
  }
}

type LoadState =
  | { kind: "loading" }
  | { kind: "ok"; data: PublicCatalogPayload }
  | { kind: "disabled" }
  | { kind: "not_found" }
  | { kind: "error" };

export function PublicCatalog({ token }: { token: string }) {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const [size, setSize] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  const load = useCallback(async () => {
    setState({ kind: "loading" });
    const res = await fetchPublicCatalog(token);
    if (res.kind === "ok") setState({ kind: "ok", data: res.data });
    else setState({ kind: res.kind });
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (state.kind === "ok") {
      document.title = `${state.data.business.name} · Catálogo`;
    }
  }, [state]);

  // Sync detail sheet with #producto-{id} so browser Back closes it
  useEffect(() => {
    const syncFromHash = () => {
      const m = window.location.hash.match(/^#producto-(.+)$/);
      setSelectedId(m ? decodeURIComponent(m[1]!) : null);
    };
    syncFromHash();
    window.addEventListener("hashchange", syncFromHash);
    return () => window.removeEventListener("hashchange", syncFromHash);
  }, []);

  const products = useMemo(() => (state.kind === "ok" ? state.data.products : []), [state]);
  const shapes = useMemo(() => products.map(toFashionShape), [products]);
  const categories = useMemo(() => categoriesOf(products), [products]);
  const sizes = useMemo(() => availableSizesOf(shapes), [shapes]);

  const filtered = useMemo(() => {
    const matchedIds = new Set(
      filterCustomerProducts(shapes, { query, category, size }).map((s) => s.id),
    );
    return products
      .filter((p) => matchedIds.has(p.id))
      .sort((a, b) => (a.available > 0 ? 0 : 1) - (b.available > 0 ? 0 : 1));
  }, [products, shapes, query, category, size]);

  const selectedProduct = useMemo(
    () => (selectedId ? products.find((p) => p.id === selectedId) ?? null : null),
    [products, selectedId],
  );

  function openDetail(p: PublicCatalogProduct, btn: HTMLButtonElement | null) {
    triggerRef.current = btn;
    setSelectedId(p.id);
    window.history.pushState(null, "", `#producto-${encodeURIComponent(p.id)}`);
  }

  function closeDetail() {
    setSelectedId(null);
    if (window.location.hash.startsWith("#producto-")) {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
    window.requestAnimationFrame(() => triggerRef.current?.focus());
  }

  const availability = state.kind === "ok"
    ? availabilityLine(dateKeyForTz(state.data.generatedAt, state.data.timezone))
    : "";

  return (
    <div data-theme={state.kind === "ok" ? parsePalette(state.data.business.themePalette) : "neutral"} data-mode="light" className="min-h-dvh bg-bg text-ink" data-testid="public-catalog-root">
      {state.kind === "ok" ? (
        <header className="sticky top-0 z-30 -mx-4 border-b border-border bg-bg/95 px-4 backdrop-blur">
          <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 md:h-20">
            <BrandLogo
              business={{ name: state.data.business.name, logoUrl: state.data.business.logoUrl }}
              size={44}
              decorative
            />
            <div className="min-w-0 flex-1">
              <h1 className="truncate text-lg font-semibold leading-tight text-ink md:text-[22px]">
                {state.data.business.name}
              </h1>
              <p className="text-xs text-ink-muted">{availability}</p>
            </div>
          </div>
        </header>
      ) : null}

      <div className="py-4">
        {state.kind === "loading" ? <PublicSkeletonGrid /> : null}
        {state.kind === "disabled" ? (
          <PublicCenteredNotice
            testId="public-catalog-disabled"
            title="Este catálogo no está disponible por ahora."
            detail="Pídele a la tienda el enlace actualizado."
          />
        ) : null}
        {state.kind === "not_found" ? (
          <PublicCenteredNotice
            testId="public-catalog-not-found"
            title="Este enlace no es válido o ya fue reemplazado."
            detail="Pídele a la tienda uno nuevo."
          />
        ) : null}
        {state.kind === "error" ? (
          <PublicCenteredNotice
            testId="public-catalog-error"
            title="No pudimos cargar el catálogo."
            detail="Revisa tu conexión."
            actionLabel="Reintentar"
            onAction={() => void load()}
          />
        ) : null}

        {state.kind === "ok" && products.length === 0 ? (
          <PublicCenteredNotice
            testId="public-catalog-empty"
            title="Esta tienda aún no tiene productos disponibles."
            detail="Vuelve pronto."
          />
        ) : null}

        {state.kind === "ok" && products.length > 0 ? (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-3 md:flex-row md:items-center">
              <div className="w-full md:w-80 md:shrink-0">
                <Input
                  type="search"
                  aria-label="Buscar producto"
                  placeholder="Buscar por nombre…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="h-11"
                />
              </div>
              <div className="flex snap-x items-center gap-2 overflow-x-auto pb-1">
                {categories.length >= 2
                  ? categories.map((c) => (
                      <button
                        key={`cat-${c}`}
                        type="button"
                        aria-pressed={category === c}
                        onClick={() => setCategory(category === c ? null : c)}
                        className={`min-h-11 shrink-0 snap-start rounded-full border px-3.5 text-sm font-medium ${
                          category === c ? "border-ink bg-ink text-surface" : "border-border bg-surface text-ink"
                        }`}
                      >
                        {c}
                      </button>
                    ))
                  : null}
                {sizes.map((s) => (
                  <button
                    key={`size-${s}`}
                    type="button"
                    aria-pressed={size === s}
                    onClick={() => setSize(size === s ? null : s)}
                    className={`min-h-11 shrink-0 snap-start rounded-full border px-3.5 text-sm font-medium ${
                      size === s ? "border-ink bg-ink text-surface" : "border-border bg-surface text-ink"
                    }`}
                  >
                    Talla {s}
                  </button>
                ))}
              </div>
            </div>

            <p className="text-xs font-medium text-ink-muted">
              {filtered.length} {filtered.length === 1 ? "producto" : "productos"}
            </p>

            {filtered.length === 0 ? (
              <PublicCenteredNotice
                title={`Nada con «${query || category || size || ""}».`}
                actionLabel="Limpiar filtros"
                onAction={() => {
                  setQuery("");
                  setCategory(null);
                  setSize(null);
                }}
              />
            ) : (
              <div
                data-testid="public-catalog-grid"
                className="grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4 xl:grid-cols-4 xl:gap-5"
              >
                {filtered.map((p) => (
                  <PublicProductCard key={p.id} product={p} onSelect={openDetail} />
                ))}
              </div>
            )}
          </div>
        ) : null}
      </div>

      {selectedProduct ? (
        <PublicProductDetail
          product={selectedProduct}
          availability={availability}
          onClose={closeDetail}
        />
      ) : null}
    </div>
  );
}
