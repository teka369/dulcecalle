/**
 * B1 generic «Sistema de gestión» glyph (Designer spec §1.1): 2×2 rounded
 * modules on a 32×32 grid, three solid and one outlined — the outlined cell
 * is the slot where each business puts its own identity.
 */
export function GenericAppIcon({ size = 32, className = "", title }: { size?: number; className?: string; title?: string }) {
  const stroke = size <= 16 ? 1.5 : 2;
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      className={className}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
      data-testid="generic-app-icon"
      fill="none"
    >
      <rect x="4" y="4" width="11" height="11" rx="3" fill="currentColor" />
      <rect x="17" y="4" width="11" height="11" rx="3" fill="currentColor" />
      <rect x="4" y="17" width="11" height="11" rx="3" fill="currentColor" />
      <rect
        x={17 + stroke / 2}
        y={17 + stroke / 2}
        width={11 - stroke}
        height={11 - stroke}
        rx={3 - stroke / 2}
        stroke="currentColor"
        strokeWidth={stroke}
      />
    </svg>
  );
}
