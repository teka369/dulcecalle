"use client";

import { ShrinkForm } from "@/components/inventory/ShrinkForm";

export default function AjustePage() {
  return (
    <ShrinkForm
      title="Ajuste de inventario"
      reason="adjust"
      cta="Confirmar ajuste"
      toast="Ajuste registrado"
      showNote
      requireMotivo
    />
  );
}
