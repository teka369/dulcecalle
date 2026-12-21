"use client";

import { usePathname } from "next/navigation";
import { BottomNav } from "./BottomNav";
import { Fab } from "./Fab";
import { AuthGate } from "./AuthGate";
import { EntityViewHost } from "./EntityViewHost";
import { useEntityView } from "@/store/entityViewStore";
import { SHELL_COLUMN, shellHidesChrome, shellHidesFab, shellWidth } from "./shell-chrome";
import { ModeUnavailable } from "./ModeUnavailable";
import { useActiveBranding } from "@/components/brand/use-active-branding";
import { useBusinessMode } from "@/components/brand/use-business-mode";
import { blockedFeatureForPath, modeShowsFab } from "@/domain/mode/policy";

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  // B3: one GET /v1/business per app load keeps the mode cache fresh; the mode drives the chrome.
  useActiveBranding(!shellHidesChrome(pathname));
  const mode = useBusinessMode();
  const blocked = blockedFeatureForPath(mode, pathname);
  const hideChrome = shellHidesChrome(pathname) && !blocked;
  const hideFab = shellHidesFab(pathname) || !modeShowsFab(mode);
  // A ficha overlay owns the screen: the list underneath is hidden, not just covered.
  const overlayOpen = useEntityView().stack.length > 0;

  // Floating pill + circular action + sync pill above them, plus the home-indicator inset.
  const mainPad = hideChrome
    ? "pb-6 pt-4"
    : "pb-[calc(8.75rem+env(safe-area-inset-bottom))] pt-4";

  return (
    <div className="flex min-h-dvh w-full flex-col overflow-x-hidden bg-bg text-ink">
      <AuthGate>
      <main className={`mx-auto w-full flex-1 px-4 ${SHELL_COLUMN[shellWidth(pathname, mode)]} ${mainPad}`} hidden={overlayOpen} aria-hidden={overlayOpen || undefined}>
        {/* One h1 on screen: the page underneath is not rendered while a ficha overlay owns it. */}
        {overlayOpen ? null : blocked ? <ModeUnavailable feature={blocked} /> : children}
      </main>
      <EntityViewHost />
      {!hideChrome && (
        <div className="pointer-events-none fixed inset-x-0 z-40 px-1.5 bottom-[max(0.75rem,env(safe-area-inset-bottom))] min-[380px]:px-3">
          <div className="pointer-events-auto mx-auto flex w-full max-w-lg items-center gap-1.5 min-[380px]:gap-2">
            <BottomNav mode={mode} />
            {!hideFab && <Fab mode={mode} />}
          </div>
        </div>
      )}
      </AuthGate>
    </div>
  );
}
