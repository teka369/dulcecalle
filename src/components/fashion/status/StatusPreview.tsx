"use client";

import { useEffect, useState } from "react";
import type { RemoteProduct } from "@/data/http/mappers";
import {
  downloadBlob,
  renderStatusImage,
  shareOrDownloadStatus,
  statusFileName,
  type StatusCardData,
  type StatusImage,
} from "@/data/media/status-image";
import { Button } from "@/components/ui/Button";

export function StatusPreview({
  product,
  cardData,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  onDone,
  onBackToList,
}: {
  product: RemoteProduct;
  cardData: StatusCardData;
  hasPrev: boolean;
  hasNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  onDone: (productId: string) => void;
  onBackToList?: () => void;
}) {
  const [rendered, setRendered] = useState<StatusImage | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [retrySeq, setRetrySeq] = useState(0);

  useEffect(() => {
    let alive = true;
    let objectUrl: string | null = null;
    setRendered(null);
    setPreviewUrl(null);
    setError(null);
    setNotice(null);
    if (cardData.soldOut) {
      setBusy(false);
      return;
    }
    setBusy(true);
    void renderStatusImage(cardData)
      .then((img) => {
        if (!alive) return;
        objectUrl = URL.createObjectURL(img.blob);
        setRendered(img);
        setPreviewUrl(objectUrl);
        if (img.photoFailed) {
          setNotice("No se pudo cargar la foto; la imagen sale sin ella.");
        }
      })
      .catch(() => {
        if (alive) setError("No se pudo crear la imagen.");
      })
      .finally(() => {
        if (alive) setBusy(false);
      });
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [cardData, retrySeq]);

  async function handleShare() {
    if (!rendered || busy || cardData.soldOut) return;
    const res = await shareOrDownloadStatus(
      rendered.blob,
      statusFileName(product.name),
      product.name,
    );
    if (res === "cancelled") return;
    onDone(product.id);
    if (res === "downloaded") {
      setNotice("Imagen guardada. Ábrela en WhatsApp → Estados.");
    } else {
      setNotice("Lista para compartir.");
    }
  }

  function handleDownload() {
    if (!rendered || busy || cardData.soldOut) return;
    downloadBlob(rendered.blob, statusFileName(product.name));
    onDone(product.id);
    setNotice("Imagen guardada. Ábrela en WhatsApp → Estados.");
  }

  return (
    <div className="flex flex-col gap-3" data-testid="status-preview">
      {onBackToList ? (
        <button
          type="button"
          onClick={onBackToList}
          className="self-start text-sm font-semibold text-ink underline"
        >
          ‹ Volver a la lista
        </button>
      ) : null}

      <div
        className="relative mx-auto aspect-[9/16] w-full max-w-[400px] overflow-hidden rounded-[var(--r-lg)] border border-border bg-surface-2"
        aria-busy={busy}
      >
        {cardData.soldOut ? (
          <div className="flex h-full flex-col items-center justify-center p-6 text-center">
            <p className="text-sm font-semibold text-danger">Agotado</p>
            <p className="mt-1 text-xs text-ink-muted">
              Sin unidades disponibles: no se puede crear el estado.
            </p>
          </div>
        ) : busy ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-border-strong border-t-ink" />
            <p className="text-xs font-medium text-ink-muted">Preparando imagen…</p>
          </div>
        ) : error ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
            <p role="alert" className="text-sm font-medium text-danger">{error}</p>
            <Button type="button" variant="secondary" onClick={() => setRetrySeq((n) => n + 1)} className="h-11">
              Reintentar
            </Button>
          </div>
        ) : previewUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={previewUrl}
            alt={`Vista previa 9:16 de ${product.name}`}
            data-testid="status-preview-img"
            data-width={rendered?.width}
            data-height={rendered?.height}
            className="h-full w-full object-contain"
          />
        ) : null}
      </div>

      {!cardData.soldOut && !cardData.photoUrl ? (
        <p className="text-xs text-ink-muted">
          Este producto no tiene foto. Agrégala en su ficha para un mejor estado.
        </p>
      ) : null}

      {notice ? (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--r-md)] bg-ok-soft px-3 py-2 text-xs font-semibold text-ok">
          <span>{notice}</span>
          {hasNext ? (
            <button type="button" onClick={onNext} className="underline">
              Siguiente producto →
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="grid grid-cols-[auto_1fr_auto] items-center gap-2">
        <Button type="button" variant="secondary" disabled={!hasPrev} onClick={onPrev} className="h-11 px-3">
          ‹ Anterior
        </Button>
        <Button
          type="button"
          variant="primary"
          disabled={busy || cardData.soldOut || !rendered}
          onClick={() => void handleShare()}
          className="h-11 w-full"
          data-testid="status-share-btn"
        >
          Compartir imagen
        </Button>
        <Button type="button" variant="secondary" disabled={!hasNext} onClick={onNext} className="h-11 px-3">
          Siguiente ›
        </Button>
      </div>

      <Button
        type="button"
        variant="secondary"
        disabled={busy || cardData.soldOut || !rendered}
        onClick={handleDownload}
        className="h-11 w-full"
        data-testid="status-download-btn"
      >
        Descargar imagen (9:16)
      </Button>

      <p className="text-center text-xs text-ink-muted">
        Guárdala o compártela en tus Estados de WhatsApp.
      </p>
    </div>
  );
}
