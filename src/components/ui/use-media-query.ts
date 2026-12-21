"use client";

import { useSyncExternalStore } from "react";

/**
 * matchMedia as a hook. The server snapshot is false, so the first paint (and hydration)
 * is the narrow layout; the real match applies right after, with no hydration mismatch.
 */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia(query);
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}
