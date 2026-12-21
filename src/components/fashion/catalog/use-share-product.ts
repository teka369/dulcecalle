"use client";

import { useCallback, useRef, useState } from "react";
import type { RemoteProduct } from "@/data/http/mappers";
import { getPwaAuthSession } from "@/data/http/session";
import { readCachedBranding } from "@/data/pwa/business-branding";
import { renderShareImage, shareFileName } from "@/data/media/share-image";
import { shareOrDownload } from "@/data/media/share";
import { primaryImageUrl } from "@/data/media/urls";
import { resolveBranding } from "@/domain/branding/branding";
import { shareCardFields } from "@/domain/inventory/catalog";
import { businessDateKey } from "@/domain/day-color/day-color";
import { useOnline } from "@/components/shell/use-online";

const DEFAULT_TZ = "America/Bogota";

export type ShareState = { busy: boolean; message: string | null; error: boolean };

/**
 * B4.2 §5.4 — generate the 1080×1350 card on the device and share or download it.
 * Needs a connection (the availability must be fresh); a double tap is ignored while preparing.
 */
export function useShareProduct(presets: Record<string, string[]>) {
  const online = useOnline();
  const [state, setState] = useState<ShareState>({ busy: false, message: null, error: false });
  const busyRef = useRef(false);
  const share = useCallback(
    async (p: RemoteProduct) => {
      if (busyRef.current) return;
      if (!online) {
        setState({ busy: false, message: "Compartir necesita conexión para leer la disponibilidad actual.", error: true });
        return;
      }
      busyRef.current = true;
      setState({ busy: true, message: null, error: false });
      try {
        const cached = readCachedBranding(getPwaAuthSession().businessId);
        const b = resolveBranding(cached);
        let tz = cached?.timezone || DEFAULT_TZ;
        try {
          new Intl.DateTimeFormat("en-CA", { timeZone: tz });
        } catch {
          tz = DEFAULT_TZ;
        }
        const fields = shareCardFields(
          p,
          presets,
          {
            name: b.kind === "generic" ? null : b.name,
            logoUrl: b.kind === "logo" ? b.logoUrl : null,
            businessInitials: b.kind === "initials" ? b.initials : "",
            dateKey: businessDateKey(Date.now(), tz),
          },
          primaryImageUrl(p.images),
        );
        const img = await renderShareImage(fields);
        const file = new File([img.blob], shareFileName(p.name), { type: img.blob.type || "image/jpeg" });
        const out = await shareOrDownload(file, p.name);
        const parts: string[] = [];
        if (img.photoFailed) parts.push("No se pudo cargar la foto; la imagen sale sin ella.");
        if (out === "downloaded") parts.push("Imagen descargada. Adjúntala en WhatsApp.");
        setState({ busy: false, message: parts.length ? parts.join(" ") : null, error: false });
      } catch {
        setState({ busy: false, message: "No se pudo crear la imagen.", error: true });
      } finally {
        busyRef.current = false;
      }
    },
    [online, presets],
  );
  return { ...state, share, online, clear: () => setState({ busy: false, message: null, error: false }) };
}
