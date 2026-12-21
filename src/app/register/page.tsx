"use client";

import Link from "next/link";
import { RegisterForm } from "@/components/auth/RegisterForm";
import { PlatformLogo } from "@/components/brand/PlatformLogo";
import { HeroBlock } from "@/components/ui/HeroBlock";
import { Sheet } from "@/components/ui/Sheet";

export default function RegisterPage() {
  return (
    <div className="flex flex-col">
      <HeroBlock size="tall" title="Crear cuenta" subtitle="Registra tu tienda; el acceso se habilita cuando Ventika apruebe la solicitud.">
        <div className="mb-4">
          {/* VENTIKA is the platform; the store brand appears once the account exists. */}
          <PlatformLogo surface="hero" compactHeight={36} lockupWidth={360} />
        </div>
      </HeroBlock>
      <Sheet>
        <RegisterForm />
        <Link href="/login" className="flex min-h-11 items-center justify-center text-sm font-semibold text-ink">
          Ya tengo cuenta
        </Link>
      </Sheet>
    </div>
  );
}
