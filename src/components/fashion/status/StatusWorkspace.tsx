"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { RemoteProduct } from "@/data/http/mappers";
import { getPwaApi } from "@/data/pwa/api";
import { primaryImageUrl } from "@/data/media/urls";
import { readCachedBranding } from "@/data/pwa/business-branding";
import { brandInitials } from "@/domain/branding/branding";
import { formatCop } from "@/domain/money";
import { customerStatus, statusCardFields, unitKind, unitWord } from "@/domain/inventory/catalog";
import { errorText } from "@/domain/ux/user-message";
import { useOnline } from "@/components/shell/use-online";
import { useFashionConfig } from "@/components/fashion/use-fashion-config";
import { ProductThumbnail } from "@/components/product/ProductThumbnail";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { StateBlock } from "@/components/ui/StateBlock";
import { StatusPreview } from "./StatusPreview";

function todayKey(tz: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz || "America/Bogota",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === "year")?.value ?? "2026";
    const m = parts.find((p) => p.type === "month")?.value ?? "01";
    const d = parts.find((p) => p.type === "day")?.value ?? "01";
    return `${y}-${m}-${d}`;
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function StatusWorkspace() {
  const online = useOnline();
  const cfg = useFashionConfig();
  const [products, setProducts] = useState<RemoteProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [onlyStock, setOnlyStock] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobilePreviewOpen, setMobilePreviewOpen] = useState(false);
  const [doneIds, setDoneIds] = useState<Set<string>>(() => new Set());

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await getPwaApi().products.list();
      const sellable = list.filter((p) => !p.archivedAt && p.sellable && p.kind !== "combo");
      setProducts(sellable);
      setSelectedId((prev) => prev ?? sellable.find((p) => customerStatus(p, cfg.lowStockThreshold) !== "out")?.id ?? sellable[0]?.id ?? null);
    } catch (e) {
      setError(errorText(e, "No pudimos cargar tus productos."));
    } finally {
      setLoading(false);
    }
  }, [cfg.lowStockThreshold]);

  useEffect(() => {
    if (online) void load();
    else setLoading(false);
  }, [online, load]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return products.filter((p) => {
      if (q && !p.name.toLowerCase().includes(q)) return false;
      if (onlyStock && customerStatus(p, cfg.lowStockThreshold) === "out") return false;
      return true;
    });
  }, [products, query, onlyStock, cfg.lowStockThreshold]);

  const activeIdx = useMemo(() => {
    const i = filtered.findIndex((p) => p.id === selectedId);
    return i >= 0 ? i : 0;
  }, [filtered, selectedId]);

  const activeProduct = filtered[activeIdx] ?? null;

  const branding = useMemo(() => {
    const bizId = getPwaApi().session.businessId;
    const cached = bizId ? readCachedBranding(bizId) : null;
    const name = cached?.displayName?.trim() || cached?.name?.trim() || null;
    return {
      name,
      logoUrl: cached?.logoUrl ?? null,
      businessInitials: name ? brandInitials(name) : "",
      dateKey: todayKey(cached?.timezone || "America/Bogota"),
    };
  }, []);

  const cardData = useMemo(() => {
    if (!activeProduct) return null;
    return statusCardFields(
      activeProduct,
      cfg.lowStockThreshold,
      cfg.sizePresets,
      branding,
      primaryImageUrl(activeProduct.images),
    );
  }, [activeProduct, cfg.lowStockThreshold, cfg.sizePresets, branding]);

  if (!online) {
    return (
      <StateBlock
        kind="empty"
        title="Necesitas conexión para leer la disponibilidad actual."
      />
    );
  }

  if (loading) {
    return <div className="h-48 animate-pulse rounded-[var(--r-lg)] bg-surface-2" />;
  }

  if (error) {
    return <StateBlock kind="error" title={error} />;
  }

  if (products.length === 0) {
    return (
      <StateBlock
        kind="empty"
        title="Aún no tienes productos para crear estados."
      />
    );
  }

  function go(delta: number) {
    const next = filtered[activeIdx + delta];
    if (next) setSelectedId(next.id);
  }

  function markDone(id: string) {
    setDoneIds((prev) => new Set(prev).add(id));
  }

  return (
    <div className="grid grid-cols-1 gap-6 md:grid-cols-[1fr_320px] xl:grid-cols-[1fr_400px]">
      <div className={mobilePreviewOpen ? "hidden md:flex md:flex-col md:gap-4" : "flex flex-col gap-4"}>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="flex-1">
            <Input
              type="search"
              aria-label="Buscar producto"
              placeholder="Buscar producto…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="h-11"
            />
          </div>
          <div className="flex gap-1.5">
            <button
              type="button"
              aria-pressed={!onlyStock}
              onClick={() => setOnlyStock(false)}
              className={`min-h-11 rounded-full border px-3 text-sm font-medium ${
                !onlyStock ? "border-ink bg-ink text-surface" : "border-border bg-surface text-ink"
              }`}
            >
              Todos
            </button>
            <button
              type="button"
              aria-pressed={onlyStock}
              onClick={() => setOnlyStock(true)}
              className={`min-h-11 rounded-full border px-3 text-sm font-medium ${
                onlyStock ? "border-ink bg-ink text-surface" : "border-border bg-surface text-ink"
              }`}
            >
              Con stock
            </button>
          </div>
        </div>

        {filtered.length === 0 ? (
          <StateBlock kind="empty" title="No hay productos que coincidan con el filtro." />
        ) : (
          <div className="grid grid-cols-1 gap-2 xl:grid-cols-3 xl:gap-3" data-testid="status-product-list">
            {filtered.map((p) => {
              const st = customerStatus(p, cfg.lowStockThreshold);
              const kind = unitKind(p, cfg.sizePresets);
              const avail = Math.max(0, p.stock - (p.reserved ?? 0));
              const selected = activeProduct?.id === p.id;
              const done = doneIds.has(p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(p.id);
                    setMobilePreviewOpen(true);
                  }}
                  className={`flex items-center gap-3 rounded-[var(--r-lg)] border p-3 text-left transition-colors xl:flex-col xl:items-stretch ${
                    selected ? "border-ink bg-surface ring-1 ring-ink" : "border-border bg-surface hover:border-border-strong"
                  }`}
                >
                  <ProductThumbnail secureUrl={primaryImageUrl(p.images)} alt={p.name} size="md" decorative />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-ink">{p.name}</p>
                    <p className="text-sm font-bold tabular-nums text-ink">{formatCop(p.price)}</p>
                    <p className="text-xs text-ink-muted">
                      {avail} {unitWord(kind, avail)}
                    </p>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {st === "out" ? <Badge tone="danger">Agotado</Badge> : null}
                      {st === "low" ? <Badge tone="warning">Últimas</Badge> : null}
                      {done ? <Badge tone="ok">✓ Listo</Badge> : null}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className={mobilePreviewOpen ? "block md:sticky md:top-4 md:self-start" : "hidden md:sticky md:top-4 md:block md:self-start"}>
        {activeProduct && cardData ? (
          <StatusPreview
            product={activeProduct}
            cardData={cardData}
            hasPrev={activeIdx > 0}
            hasNext={activeIdx < filtered.length - 1}
            onPrev={() => go(-1)}
            onNext={() => go(1)}
            onDone={markDone}
            onBackToList={mobilePreviewOpen ? () => setMobilePreviewOpen(false) : undefined}
          />
        ) : null}
      </div>
    </div>
  );
}
