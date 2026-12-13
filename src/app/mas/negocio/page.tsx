"use client";

import { BusinessProfileScreen } from "@/components/account/BusinessProfileForm";
import { HeroBlock } from "@/components/ui/HeroBlock";
import { Sheet } from "@/components/ui/Sheet";

/** B1 (OBS-3): owner-only business profile (name, logo, phone, timezone; mode read-only). */
export default function MiNegocioPage() {
  return (
    <div className="flex flex-col pb-6">
      <HeroBlock
        size="compact"
        back={{ href: "/mas", label: "Volver a Más" }}
        title="Mi negocio"
        subtitle="Nombre, logo, teléfono y zona horaria"
      />
      <Sheet>
        <BusinessProfileScreen />
      </Sheet>
    </div>
  );
}
