"use client";

import { BusinessProfileScreen } from "@/components/account/BusinessProfileForm";
import { useBusinessMode } from "@/components/brand/use-business-mode";
import { FashionInventorySettings } from "@/components/fashion/FashionInventorySettings";
import { HeroBlock } from "@/components/ui/HeroBlock";
import { Sheet } from "@/components/ui/Sheet";

/** B1 (OBS-3): owner-only business profile (name, logo, phone, timezone; mode read-only). B4: fashion inventory threshold. */
export default function MiNegocioPage() {
  const mode = useBusinessMode();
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
        {mode === "fashion" ? <FashionInventorySettings /> : null}
      </Sheet>
    </div>
  );
}
