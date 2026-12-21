"use client";

import { usePathname } from "next/navigation";
import { OfflineLink } from "./OfflineLink";
import { activeNavHref, navItemsForMode, type BusinessMode, type NavIcon } from "@/domain/mode/policy";

type IconName = NavIcon;

function NavIcon({ name }: { name: IconName }) {
  const common = {
    width: 22,
    height: 22,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.85,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true as const,
  };

  switch (name) {
    case "home":
      return (
        <svg {...common}>
          <path d="M3 10.5 12 3l9 7.5" />
          <path d="M5 9.5V20h14V9.5" />
          <path d="M10 20v-6h4v6" />
        </svg>
      );
    case "receipt":
      return (
        <svg {...common}>
          <path d="M6 3h12v18l-2-1.5L14 21l-2-1.5L10 21l-2-1.5L6 21V3z" />
          <path d="M9 8h6M9 12h6M9 16h4" />
        </svg>
      );
    case "users":
      return (
        <svg {...common}>
          <circle cx="9" cy="8" r="3.25" />
          <path d="M2.5 19c.6-3.2 2.9-5 6.5-5s5.9 1.8 6.5 5" />
          <circle cx="17" cy="9" r="2.5" />
          <path d="M16 14c2.4.3 4.2 1.5 4.8 4" />
        </svg>
      );
    case "package":
      return (
        <svg {...common}>
          <path d="M12 3 20 7.5v9L12 21l-8-4.5v-9L12 3z" />
          <path d="M12 12 20 7.5M12 12v9M12 12 4 7.5" />
        </svg>
      );
    case "tag":
      return (
        <svg {...common}>
          <path d="M3 12V4h8l10 10-8 8L3 12z" />
          <circle cx="7.5" cy="8.5" r="1.4" />
        </svg>
      );
    case "bookmark":
      return (
        <svg {...common}>
          <path d="M6 3h12v18l-6-4.5L6 21V3z" />
        </svg>
      );
    case "trend":
      return (
        <svg {...common}>
          <path d="M3 17l6-6 4 4 8-8" />
          <path d="M15 7h6v6" />
        </svg>
      );
    case "chart":
      return (
        <svg {...common}>
          <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
        </svg>
      );
    case "more":
      return (
        <svg {...common}>
          <circle cx="6" cy="12" r="1.35" fill="currentColor" stroke="none" />
          <circle cx="12" cy="12" r="1.35" fill="currentColor" stroke="none" />
          <circle cx="18" cy="12" r="1.35" fill="currentColor" stroke="none" />
        </svg>
      );
  }
}

/** B3: the tabs depend on the business mode (candy keeps its five tabs exactly). */
export function BottomNav({ mode = "candy" }: { mode?: BusinessMode }) {
  const pathname = usePathname();
  const items = navItemsForMode(mode);
  const activeHref = activeNavHref(items, pathname);

  return (
    <nav
      className="flex h-12 min-w-0 flex-1 items-stretch rounded-full bg-nav-pill px-1 py-1 text-on-nav shadow-[var(--shadow-lg)] min-[380px]:h-14"
      aria-label="Navegación principal"
      data-mode={mode}
    >
      <ul className="flex w-full items-stretch justify-between gap-0.5">
        {items.map((item) => {
          const active = item.href === activeHref;
          return (
            <li key={item.href} className={`flex min-w-0 ${item.label.length > 8 ? "flex-[1.4_1_0%]" : "flex-1"}`}>
              <OfflineLink
                href={item.href}
                ariaCurrent={active ? "page" : undefined}
                className="flex min-h-11 w-full min-w-0 flex-col items-center justify-center gap-0.5 rounded-full px-0.5 text-on-nav"
              >
                <span
                  className={`flex size-8 items-center justify-center rounded-full motion-safe:transition-colors motion-safe:duration-200 min-[380px]:size-9 ${
                    active ? "bg-nav-active-bg text-nav-active-ink" : ""
                  }`}
                  aria-hidden
                >
                  <NavIcon name={item.icon} />
                </span>
                <span
                  className={`max-w-full whitespace-nowrap text-[clamp(8.5px,2.6vw,10px)] md:text-[11px] leading-none tracking-[-0.02em] ${
                    active ? "font-bold" : "font-semibold"
                  }`}
                >
                  {item.label}
                </span>
                <span
                  className={`h-1 w-1 rounded-full ${active ? "bg-nav-active-bg" : "bg-transparent"}`}
                  aria-hidden
                />
              </OfflineLink>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
