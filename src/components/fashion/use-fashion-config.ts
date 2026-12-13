"use client";

import { useCallback, useEffect, useState } from "react";
import { getPwaApi } from "@/data/pwa/api";
import { fashionConfig, type FashionConfig } from "@/domain/inventory/fashion";

/**
 * B4 — modesConfig.fashion (threshold, size presets). Until the business is
 * read (or offline) the approved defaults apply: threshold 2, Ropa/Calzado.
 */
export function useFashionConfig(): FashionConfig & {
  modesConfig: Record<string, unknown> | null;
  role: "owner" | "staff" | null;
  reload: () => void;
} {
  const [modesConfig, setModesConfig] = useState<Record<string, unknown> | null>(null);
  const [role, setRole] = useState<"owner" | "staff" | null>(null);
  const load = useCallback(() => {
    getPwaApi()
      .business.get()
      .then((b) => {
        setModesConfig(b.modesConfig ?? {});
        setRole(b.role);
      })
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  return { ...fashionConfig(modesConfig), modesConfig, role, reload: load };
}
