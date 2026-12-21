"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { getPwaAuthSession } from "@/data/http/session";
import { StoreLoginForm } from "@/components/auth/StoreLoginForm";
import { ActiveSessionGroup } from "@/components/account/ActiveSessionGroup";
import { BrandLogo } from "@/components/account/BrandLogo";
import { PlatformLogo } from "@/components/brand/PlatformLogo";
import { HeroBlock } from "@/components/ui/HeroBlock";
import { Sheet } from "@/components/ui/Sheet";
import { useHydrated } from "@/components/shell/use-online";
import { useActiveBranding } from "@/components/brand/use-active-branding";
import { GENERIC_APP_NAME, resolveBranding } from "@/domain/branding/branding";

export default function StoreLoginPage() {
  const session = useMemo(() => getPwaAuthSession(), []);
  const [, setRev] = useState(0);
  // B4: the session lives in localStorage; SSR + hydration render signed-out, then the real state.
  const hydrated = useHydrated();
  const authenticated = hydrated && session.authenticated;
  const brand = resolveBranding(useActiveBranding(authenticated));

  function onLogout() {
    session.clear();
    setRev((n) => n + 1);
  }

  return (
    <div className="flex flex-col">
      <HeroBlock
        size="tall"
        title={authenticated ? (brand.kind === "generic" ? "Cuenta de tienda" : brand.name) : "Acceso de tienda"}
        subtitle={authenticated ? undefined : `${GENERIC_APP_NAME} · Administración privada de tu negocio.`}
      >
        <div className="mt-4">
          {authenticated ? (
            <BrandLogo branding={brand} decorative={brand.kind !== "generic"} />
          ) : (
            <PlatformLogo surface="hero" compactHeight={44} lockupWidth={360} />
          )}
        </div>
      </HeroBlock>
      <Sheet>
        {authenticated ? (
          <ActiveSessionGroup email={session.user?.email} hasBusiness={Boolean(session.businessId)} onLogout={onLogout} />
        ) : (
          <>
            <StoreLoginForm />
            <Link href="/cliente/login" className="flex min-h-11 items-center justify-center text-sm font-semibold text-ink">
              ¿Eres cliente? Consulta tu saldo
            </Link>
          </>
        )}
      </Sheet>
    </div>
  );
}
