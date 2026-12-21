"use client";

import { HeroBlock } from "@/components/ui/HeroBlock";
import { Sheet } from "@/components/ui/Sheet";
import { StatusWorkspace } from "@/components/fashion/status/StatusWorkspace";

export default function EstadosWhatsappPage() {
  return (
    <div className="flex flex-col pb-6">
      <HeroBlock
        size="compact"
        back={{ href: "/mas", label: "Volver a Más" }}
        title="Estados de WhatsApp"
        subtitle="Imágenes verticales 9:16 listas para guardar o compartir"
      />
      <Sheet>
        <StatusWorkspace />
      </Sheet>
    </div>
  );
}
