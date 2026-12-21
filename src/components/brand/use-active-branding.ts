"use client";

import { useEffect, useState } from "react";
import { AUTH_CLEARED_EVENT, getPwaAuthSession } from "@/data/http/session";
import { getPwaApi } from "@/data/pwa/api";
import {
  BRANDING_CHANGED_EVENT,
  clearCachedBranding,
  readCachedBranding,
  refreshActiveBranding,
  type CachedBranding,
} from "@/data/pwa/business-branding";
import { useHydrated } from "@/components/shell/use-online";
import { savePalette } from "@/theme/storage";
import { DEFAULT_PALETTE } from "@/theme/palettes";

/**
 * Active business branding for the store side. SSR and the first client
 * render return null (generic identity); after hydration the device cache
 * shows immediately and GET /v1/business refreshes it when online.
 */
export function useActiveBranding(enabled = true): CachedBranding | null {
  const hydrated = useHydrated();
  const [branding, setBranding] = useState<CachedBranding | null>(null);

  useEffect(() => {
    if (!hydrated || !enabled) return;
    const session = getPwaAuthSession();
    if (!session.authenticated || !session.businessId) {
      setBranding(null);
      return;
    }
    let alive = true;
    const sync = () => {
      const cached = readCachedBranding(getPwaAuthSession().businessId);
      if (alive) {
        setBranding(cached);
        if (cached?.themePalette) void savePalette(cached.themePalette);
      }
    };
    sync();
    void refreshActiveBranding(getPwaApi()).then((v) => {
      if (alive && v) {
        setBranding(v);
        if (v.themePalette) void savePalette(v.themePalette);
      }
    });
    // Logout: forget the cached name/logo on this device and go generic.
    const onCleared = () => {
      clearCachedBranding();
      void savePalette(DEFAULT_PALETTE);
      if (alive) setBranding(null);
    };
    window.addEventListener(BRANDING_CHANGED_EVENT, sync);
    window.addEventListener(AUTH_CLEARED_EVENT, onCleared);
    return () => {
      alive = false;
      window.removeEventListener(BRANDING_CHANGED_EVENT, sync);
      window.removeEventListener(AUTH_CLEARED_EVENT, onCleared);
    };
  }, [hydrated, enabled]);

  return hydrated && enabled ? branding : null;
}
