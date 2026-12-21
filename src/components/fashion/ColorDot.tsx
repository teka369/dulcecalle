"use client";

import { colorSwatch } from "@/domain/inventory/colors";

const SIZE_PX = { sm: 12, md: 16, lg: 24 } as const;

export function ColorDot({
  color,
  size = "md",
  className = "",
}: {
  color: string | null | undefined;
  size?: keyof typeof SIZE_PX;
  className?: string;
}) {
  const sw = colorSwatch(color);
  const px = SIZE_PX[size];
  if (!sw.known) {
    return (
      <span
        aria-hidden
        title="Color sin muestra"
        data-testid="color-dot"
        data-known="false"
        style={{ width: px, height: px }}
        className={`inline-block shrink-0 rounded-full border-[1.5px] border-dashed border-border-strong bg-transparent ${className}`}
      />
    );
  }
  return (
    <span
      aria-hidden
      data-testid="color-dot"
      data-known="true"
      style={{
        width: px,
        height: px,
        background: sw.css,
        boxShadow: "inset 0 0 0 1.5px color-mix(in srgb, var(--ink) 60%, transparent)",
      }}
      className={`inline-block shrink-0 rounded-full ${className}`}
    />
  );
}
