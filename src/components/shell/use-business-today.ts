"use client";

import { useEffect, useState } from "react";
import { AUTH_CLEARED_EVENT, getPwaAuthSession } from "@/data/http/session";
import { BRANDING_CHANGED_EVENT, readCachedBranding } from "@/data/pwa/business-branding";
import { businessDateKey } from "@/domain/day-color/day-color";
import { useHydrated } from "./use-online";

export const DEFAULT_BUSINESS_TZ = "America/Bogota";

function validZone(tz: string | null | undefined): string {
  if (!tz) return DEFAULT_BUSINESS_TZ;
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: tz });
    return tz;
  } catch {
    return DEFAULT_BUSINESS_TZ;
  }
}

/**
 * B6 — the business time zone (from the device cache of GET /v1/business) and
 * «today» in it. «Hoy» and the day colors follow the business, not the device.
 */
export function useBusinessToday(): { timeZone: string; today: string } {
  const hydrated = useHydrated();
  const [tz, setTz] = useState(DEFAULT_BUSINESS_TZ);
  const [today, setToday] = useState(() => businessDateKey(Date.now(), DEFAULT_BUSINESS_TZ));
  useEffect(() => setToday(businessDateKey(Date.now(), tz)), [tz]);
  useEffect(() => {
    if (!hydrated) return;
    const sync = () => setTz(validZone(readCachedBranding(getPwaAuthSession().businessId)?.timezone));
    const cleared = () => setTz(DEFAULT_BUSINESS_TZ);
    sync();
    window.addEventListener(BRANDING_CHANGED_EVENT, sync);
    window.addEventListener(AUTH_CLEARED_EVENT, cleared);
    return () => {
      window.removeEventListener(BRANDING_CHANGED_EVENT, sync);
      window.removeEventListener(AUTH_CLEARED_EVENT, cleared);
    };
  }, [hydrated]);
  return { timeZone: tz, today };
}
