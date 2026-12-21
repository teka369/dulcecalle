"use client";

import { errorText } from "@/domain/ux/user-message";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatCop, mulCop } from "@/domain/money";
import { refundLabel } from "@/domain/sale/refund-label";
import { getPwaApi } from "@/data/pwa/api";
import { newRequestId } from "@/domain/requestId";
import { RETURN_ERRORS, RETURN_TOAST, splitReturnSettlement } from "@/domain/sale/returns";
import { loadCustomerMoneyState, type CustomerMoneyState } from "@/data/pwa/customer-allocations";
import type { ReturnRemainder } from "@/data/pwa/offline-returns";
import { useEntityId } from "@/components/shell/entity-route";
import { navigateOfflineAware } from "@/data/pwa/offline-nav";
import { createReturnWithOfflineFallback } from "@/data/pwa/offline-returns";
import { getSaleDetailWithOfflineFallback } from "@/data/pwa/offline-sales";
import type { SaleDetailResult } from "@/data/pwa/offline-sales";
import { getPwaAuthSession } from "@/data/http/session";
import { listCachedCustomers } from "@/data/pwa/catalog";
import { useProductImageMap } from "@/data/pwa/product-image-map";
import { ProductThumbnail } from "@/components/product/ProductThumbnail";
import { HeroBlock } from "@/components/ui/HeroBlock";
import { Sheet } from "@/components/ui/Sheet";
import { SectionHead } from "@/components/ui/SectionHead";
import { RowGroup } from "@/components/ui/RowGroup";
import { Row } from "@/components/ui/Row";
import { StateBlock } from "@/components/ui/StateBlock";
import { ListErrorState } from "@/components/ui/ListErrorState";
import { SkeletonHero, SkeletonRows } from "@/components/ui/Skeleton";
import { ActionBar, ACTION_BAR_SPACE, ABOVE_ACTION_BAR } from "@/components/ui/ActionBar";
import {
  LegacyVariantTargets,
  isLegacyLineError,
  legacyLinesOf,
  loadProductVariants,
  useProductVariants,
  type LegacyTargetLine,
} from "@/components/fashion/LegacyVariantTargets";

export default function DevolverVentaPage() {
  const router = useRouter();
  const id = useEntityId();
  const [data, setData] = useState<SaleDetailResult | null>(null);
  const [qtyByLine, setQtyByLine] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [customerName, setCustomerName] = useState<string | null>(null);
  // C04 W9 / J2 — the remainder comes preselected as saldo a favor (T33).
  const [remainder, setRemainder] = useState<ReturnRemainder>("credit");
  const [money, setMoney] = useState<CustomerMoneyState | null>(null);
  const requestIdRef = useRef<string | null>(null);
  // B4 — legacy lines (sold before the product had sizes/colors): chosen target per line.
  const [targets, setTargets] = useState<Record<string, string>>({});
  const [legacyAsked, setLegacyAsked] = useState(false);
  const [askedLines, setAskedLines] = useState<LegacyTargetLine[]>([]);
  const variantsByProduct = useProductVariants((data?.lines ?? []).map((l) => l.productId));
  const imageMap = useProductImageMap(getPwaAuthSession().businessId);

  const load = useCallback(async () => {
    if (!id) {
      setReady(true);
      return;
    }
    setLoadError(null);
    try {
      const row = await getSaleDetailWithOfflineFallback(id);
      setData(row);
      if (row) {
        const next: Record<string, string> = {};
        for (const l of row.lines) next[l.id] = "";
        setQtyByLine(next);
        if (row.sale.customerId) {
          const cid = row.sale.customerId;
          void listCachedCustomers()
            .then((cs) => setCustomerName(cs.find((c) => c.id === cid)?.name ?? null))
            .catch(() => setCustomerName(null));
          void loadCustomerMoneyState(cid)
            .then(setMoney)
            .catch(() => setMoney(null));
        }
      }
    } catch (e: unknown) {
      setLoadError(errorText(e, ""));
    } finally {
      setReady(true);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const selected = useMemo(() => {
    if (!data) return [];
    return data.lines
      .map((l) => {
        const raw = qtyByLine[l.id] ?? "";
        const qty = Number.parseInt(raw, 10);
        return { line: l, qty: Number.isInteger(qty) ? qty : 0 };
      })
      .filter((x) => x.qty > 0);
  }, [data, qtyByLine]);

  const previewValue = useMemo(
    () => selected.reduce((s, x) => s + mulCop(x.line.unitPrice, x.qty), 0),
    [selected],
  );

  const hasCustomer = !!data?.sale.customerId;
  const settlement = useMemo(() => {
    if (!data || previewValue <= 0) return null;
    return splitReturnSettlement({
      returnValue: previewValue,
      saleCredit: data.sale.credit,
      alreadyDebtReduced: 0,
      customerDebt: money?.debt ?? 0,
      saleId: data.sale.id,
      hasCustomer: hasCustomer && money != null,
      obligations: money?.obligations ?? [],
      remainder: hasCustomer ? remainder : "refund",
    });
  }, [data, previewValue, money, hasCustomer, remainder]);
  // B4.2 (B7 Q4): before confirming, ask the server how the refund would be split by
  // method (same calculation as the return; a mixed apartado sale refunds by its abonos).
  const refundToPreview = !settlement ? 0 : hasCustomer ? settlement.rest : settlement.refundAmount;
  const saleIdForPreview = data?.source === "server" ? data.sale.id : null;
  const [refundSplit, setRefundSplit] = useState<{ key: string; parts: Array<{ method: string; amount: number }> } | null>(null);
  useEffect(() => {
    if (!saleIdForPreview || refundToPreview <= 0) return;
    let live = true;
    const key = saleIdForPreview + ":" + refundToPreview;
    getPwaApi()
      .sales.refundPreview(saleIdForPreview, refundToPreview)
      .then((r) => {
        if (live) setRefundSplit({ key, parts: r.parts });
      })
      .catch(() => {
        if (live) setRefundSplit(null);
      });
    return () => {
      live = false;
    };
  }, [saleIdForPreview, refundToPreview]);
  const splitParts = refundSplit && saleIdForPreview && refundSplit.key === saleIdForPreview + ":" + refundToPreview ? refundSplit.parts : null;
  const ownReduced = settlement?.lines.find((l) => l.kind === "sale" && l.id === data?.sale.id)?.amount ?? 0;
  const otherReduced = (settlement?.debtReduced ?? 0) - ownReduced;

  // Pre-shown when the client knows the line was sold without a variant and the product has them now;
  // otherwise shown after the server answers 409 LEGACY_LINE_HAS_VARIANTS.
  const knownLegacy = data && data.source === "server" ? legacyLinesOf(selected.map((x) => x.line), variantsByProduct) : [];
  const legacyLines = knownLegacy.length > 0 ? knownLegacy : legacyAsked ? askedLines : [];
  const missingTarget = legacyLines.some((l) => !targets[l.id]);
  const canSubmit = selected.length > 0 && selected.every((x) => x.qty <= x.line.remaining) && !missingTarget;

  function fillAll() {
    if (!data) return;
    const next: Record<string, string> = {};
    for (const l of data.lines) {
      next[l.id] = l.remaining > 0 ? String(l.remaining) : "";
    }
    setQtyByLine(next);
  }

  async function confirm() {
    if (!data || busy) return;
    setError(null);
    if (selected.length === 0) {
      setError(RETURN_ERRORS.empty);
      return;
    }
    for (const x of selected) {
      if (x.qty > x.line.remaining) {
        setError(RETURN_ERRORS.exceeds);
        return;
      }
    }
    setBusy(true);
    try {
      if (!requestIdRef.current) requestIdRef.current = newRequestId("dev");
      const result = await createReturnWithOfflineFallback(
        data.sale.id,
        selected.map((x) => ({
          saleLineId: x.line.id,
          qty: x.qty,
          ...(legacyLines.some((l) => l.id === x.line.id) && targets[x.line.id] ? { variantId: targets[x.line.id] } : {}),
        })),
        requestIdRef.current,
        // C04 T33 — explicit for every customer sale; walk-in is always a refund.
        hasCustomer ? remainder : undefined,
      );
      setToast(
        result.mode === "offline"
          ? "Devolución guardada en este dispositivo · se sincronizará automáticamente."
          : RETURN_TOAST,
      );
      setTimeout(() => {
        navigateOfflineAware(router, `/ventas/${data.sale.id}`);
      }, 700);
    } catch (e) {
      if (isLegacyLineError(e)) {
        // B4 — not a failure: ask which size/color the units go back to, then resend.
        const sel = selected.map((x) => x.line).filter((l) => !l.variantId);
        const map = await loadProductVariants(sel.map((l) => l.productId));
        const found = legacyLinesOf(sel, map);
        setAskedLines(found.length > 0 ? found : sel.map((l) => ({ ...l, variants: map.get(l.productId) ?? [] })));
        setLegacyAsked(true);
        setError(null);
      } else {
        setError(errorText(e, "Error al devolver"));
      }
      setBusy(false);
    }
  }

  function step(lineId: string, remaining: number, delta: number) {
    setQtyByLine((prev) => {
      const cur = Number.parseInt(prev[lineId] ?? "", 10) || 0;
      const next = Math.min(remaining, Math.max(0, cur + delta));
      return { ...prev, [lineId]: next > 0 ? String(next) : "" };
    });
  }

  if (!ready) {
    return (
      <div className="flex flex-col">
        <SkeletonHero title="Devolver" />
        <Sheet>
          <SkeletonRows rows={3} />
        </Sheet>
      </div>
    );
  }

  if (loadError !== null) {
    return (
      <div className="flex flex-col">
        <HeroBlock size="compact" back={{ href: "/ventas", label: "Volver a Ventas", entity: true }} title="Devolver" />
        <Sheet>
          <ListErrorState
            message={loadError}
            online={typeof navigator === "undefined" || navigator.onLine}
            onRetry={() => {
              setReady(false);
              void load();
            }}
          />
        </Sheet>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex flex-col">
        <HeroBlock size="compact" back={{ href: "/ventas", label: "Volver a Ventas", entity: true }} title="Devolver">
          <StateBlock kind="empty" onHero title="No encontramos esa venta." />
        </HeroBlock>
      </div>
    );
  }

  const remainingLines = data.lines.filter((l) => l.remaining > 0);

  return (
    <div className={`flex flex-col ${ACTION_BAR_SPACE}`}>
      <HeroBlock
        size="compact"
        back={{ href: `/ventas/${data.sale.id}`, label: "Volver a la venta", entity: true }}
        title="Devolver"
        subtitle={[`Venta ${formatCop(data.sale.saleTotal)}`, customerName].filter(Boolean).join(" · ")}
        offline={data.source === "cache" ? { text: "Sin conexión · mostrando venta guardada en este dispositivo." } : null}
      />

      <Sheet>
        {data.returnPending && (
          <p className="rounded-[var(--r-lg)] bg-warning-soft px-3 py-2.5 text-sm text-warning">
            Hay una devolución pendiente. El inventario todavía no cambió.
          </p>
        )}

        {remainingLines.length === 0 ? (
          <StateBlock
            kind="empty"
            title={data.returnPending ? "La devolución está pendiente de confirmación." : "Esta venta ya se devolvió."}
          />
        ) : (
          <>
            <section className="flex flex-col gap-2" aria-label="Cantidades">
              <div className="flex items-baseline justify-between gap-2">
                <SectionHead title="Elige qué vuelve" />
                <button
                  type="button"
                  onClick={fillAll}
                  className="min-h-11 text-xs font-semibold text-ink underline underline-offset-2"
                >
                  Devolver todo
                </button>
              </div>
              <RowGroup>
                {remainingLines.map((l) => {
                  const qty = Number.parseInt(qtyByLine[l.id] ?? "", 10) || 0;
                  return (
                    <Row
                      key={l.id}
                      leading={
                        <ProductThumbnail secureUrl={imageMap.get(l.productId) ?? null} alt={l.productName} size="sm" />
                      }
                      title={l.productName}
                      meta={`Quedan ${l.remaining} · ${formatCop(l.unitPrice)} c/u`}
                      trailing={
                        <span className="flex items-center gap-1" role="group" aria-label={`Cantidad a devolver de ${l.productName}`}>
                          <button
                            type="button"
                            onClick={() => step(l.id, l.remaining, -1)}
                            disabled={qty === 0}
                            aria-label={`Quitar uno de ${l.productName}`}
                            className="flex size-11 items-center justify-center rounded-full bg-surface-2 text-lg font-semibold text-ink disabled:opacity-40"
                          >
                            −
                          </button>
                          <span className="min-w-6 text-center text-sm font-semibold tabular-nums" aria-live="polite">
                            {qty}
                          </span>
                          <button
                            type="button"
                            onClick={() => step(l.id, l.remaining, 1)}
                            disabled={qty >= l.remaining}
                            aria-label={`Agregar uno de ${l.productName}`}
                            className="flex size-11 items-center justify-center rounded-full bg-surface-2 text-lg font-semibold text-ink disabled:opacity-40"
                          >
                            +
                          </button>
                        </span>
                      }
                    />
                  );
                })}
              </RowGroup>
            </section>

            <LegacyVariantTargets
              lines={legacyLines}
              value={targets}
              onChange={(lineId, v) => {
                setTargets((prev) => ({ ...prev, [lineId]: v }));
                requestIdRef.current = null;
              }}
            />

            {previewValue > 0 && (
              <RowGroup>
                <Row
                  title={`Se devuelve ${formatCop(previewValue)}`}
                  meta="El inventario sube cuando el servidor confirme la devolución."
                />
                {splitParts && splitParts.length > 1 && (!hasCustomer || remainder === "refund") ? (
                  <Row title="Reembolso por método" meta={refundLabel({ refundAmount: refundToPreview, method: null, refunds: splitParts })} />
                ) : null}
                {hasCustomer && settlement ? (
                  <>
                    <Row title="Baja esta compra" trailing={<span className="tabular-nums">{formatCop(ownReduced)}</span>} />
                    <Row title="Baja otras deudas" trailing={<span className="tabular-nums">{`${formatCop(otherReduced)} (FIFO)`}</span>} />
                    <Row title="Resto" trailing={<span className="tabular-nums">{formatCop(settlement.rest)}</span>} />
                  </>
                ) : null}
              </RowGroup>
            )}

            {hasCustomer && previewValue > 0 ? (
              <fieldset className="flex flex-col">
                <legend className="text-xs font-semibold uppercase tracking-wide text-ink-muted">¿Cómo devuelves el resto?</legend>
                <label className="flex min-h-11 items-center gap-3 text-sm text-ink">
                  <input
                    type="radio"
                    name="resto"
                    className="h-5 w-5"
                    checked={remainder === "credit"}
                    onChange={() => setRemainder("credit")}
                  />
                  Como saldo a favor (no mueve caja)
                </label>
                <label className="flex min-h-11 items-center gap-3 text-sm text-ink">
                  <input
                    type="radio"
                    name="resto"
                    className="h-5 w-5"
                    checked={remainder === "refund"}
                    onChange={() => setRemainder("refund")}
                  />
                  {splitParts && splitParts.length > 1
                    ? `En ${splitParts.map((p) => `${formatCop(p.amount)} ${p.method}`).join(" + ")} (según los abonos)`
                    : `En ${splitParts?.[0]?.method ?? data.sale.method ?? "Efectivo"} (método de la venta)`}
                </label>
              </fieldset>
            ) : null}

            {error && <StateBlock kind="error" title={error} />}

            <p className="text-xs text-ink-muted">
              Si la venta fue pagada, sale plata de caja o Nequi. Si fue fiada, baja la deuda. La venta original no se borra.
            </p>
          </>
        )}
      </Sheet>

      {remainingLines.length > 0 && (
        <ActionBar
          primary={{
            label: previewValue > 0 ? `Devolver ${formatCop(previewValue)}` : "Elige qué vuelve",
            onClick: () => void confirm(),
            disabled: !canSubmit,
            busy,
          }}
        />
      )}

      {toast && (
        <div
          role="status"
          className={`fixed ${ABOVE_ACTION_BAR} left-1/2 z-50 max-w-[min(20rem,calc(100vw-2rem))] -translate-x-1/2 rounded-full bg-ink px-4 py-2 text-center text-sm text-bg`}
        >
          {toast}
        </div>
      )}
    </div>
  );
}
