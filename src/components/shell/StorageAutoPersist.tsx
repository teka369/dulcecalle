"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { AUTH_CLEARED_EVENT, getPwaAuthSession } from "@/data/http/session";
import { BRANDING_CHANGED_EVENT } from "@/data/pwa/business-branding";
import { offlineGateFor } from "@/data/pwa/offline-mode-gate";
import { autoPersistStorage } from "@/data/pwa/storage-persistence";

const SKIP_PREFIXES = ["/cliente", "/login", "/register", "/catalogo"];

/**
 * Asks the browser once to protect this site's storage, after sign-in and
 * once the business (and its mode) has loaded. No UI. Safe on every
 * navigation: autoPersistStorage never asks twice. Not used for ledger
 * (online-only) businesses.
 */
export function StorageAutoPersist() {
  const pathname = usePathname();
  useEffect(() => {
    if (SKIP_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return;
    let alive = true;
    const run = () => {
      if (!alive) return;
      let session;
      try {
        session = getPwaAuthSession();
      } catch {
        return;
      }
      if (!session.authenticated || !session.businessId) return;
      if (offlineGateFor(session.businessId) !== "offline-capable") return;
      void autoPersistStorage(session.businessId).catch(() => undefined);
    };
    run();
    window.addEventListener(BRANDING_CHANGED_EVENT, run);
    const stop = () => {
      alive = false;
    };
    window.addEventListener(AUTH_CLEARED_EVENT, stop);
    return () => {
      alive = false;
      window.removeEventListener(BRANDING_CHANGED_EVENT, run);
      window.removeEventListener(AUTH_CLEARED_EVENT, stop);
    };
  }, [pathname]);
  return null;
}
