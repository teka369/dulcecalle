"use client";

import { usePathname } from "next/navigation";
import type { BusinessMode } from "@/domain/mode/policy";
import { OfflineLink } from "./OfflineLink";

/**
 * Circular primary sale action beside the floating navigation.
 * Candy keeps its familiar dollar/plus glyph; fashion uses a shirt icon so
 * the action reads as the store's clothing sales shortcut.
 */
export function Fab({ mode = "candy" }: { mode?: BusinessMode }) {
  const pathname = usePathname();
  const home = pathname === "/";
  const fashion = mode === "fashion";
  return (
    <OfflineLink
      href="/ventas/nueva"
      className="flex size-12 shrink-0 items-center justify-center rounded-full bg-cta text-cta-fg shadow-[var(--shadow-lg)] ring-2 ring-[var(--bg)] min-[380px]:size-14"
      ariaLabel={fashion ? "Vender ropa o calzado" : "Nueva venta"}
    >
      <svg
        width="26"
        height="26"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
        data-glyph={fashion ? "shirt" : home ? "dollar" : "plus"}
      >
        {fashion ? (
          <path d="M9 4 6.2 5.8 3.5 9l3.2 3 2.1-1.7V20h6.4v-9.7l2.1 1.7 3.2-3-2.7-3.2L15 4c-.7 1-1.7 1.5-3 1.5S9.7 5 9 4Z" />
        ) : home ? (
          <path d="M12 3v18M16.5 7.5c-.8-1.3-2.5-2-4.5-2-2.5 0-4.5 1.3-4.5 3.3 0 4.4 9 2.4 9 6.9 0 2-2 3.3-4.5 3.3-2 0-3.8-.8-4.6-2.2" />
        ) : (
          <path d="M12 5v14M5 12h14" />
        )}
      </svg>
    </OfflineLink>
  );
}
