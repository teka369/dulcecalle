"use client";

import { useEffect, useState } from "react";
import { AUTH_CLEARED_EVENT, getPwaAuthSession } from "@/data/http/session";
import { BRANDING_CHANGED_EVENT, readCachedBranding } from "@/data/pwa/business-branding";
import { useHydrated } from "@/components/shell/use-online";
import { asBusinessMode, type BusinessMode } from "@/domain/mode/policy";

/**
 * B3 — active business mode from the device cache (filled by GET /v1/business,
 * see useActiveBranding, which AppShell mounts once). No fetch here.
 * Unknown (first paint, no cache yet) reads as candy: the app as it always was;
 * the server still enforces every mode rule.
 */
export function useBusinessMode(): BusinessMode {
  const hydrated = useHydrated();
  const [mode, setMode] = useState<BusinessMode | null>(null);
  useEffect(() => {
    if (!hydrated) return;
    const sync = () => setMode(asBusinessMode(readCachedBranding(getPwaAuthSession().businessId)?.mode));
    const cleared = () => setMode(null);
    sync();
    window.addEventListener(BRANDING_CHANGED_EVENT, sync);
    window.addEventListener(AUTH_CLEARED_EVENT, cleared);
    return () => {
      window.removeEventListener(BRANDING_CHANGED_EVENT, sync);
      window.removeEventListener(AUTH_CLEARED_EVENT, cleared);
    };
  }, [hydrated]);
  return mode ?? "candy";
}
