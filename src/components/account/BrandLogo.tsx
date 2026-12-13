import { GenericAppIcon } from "@/components/brand/GenericAppIcon";
import { resolveBranding, type BusinessBrandingInput, type ResolvedBranding } from "@/domain/branding/branding";

/**
 * B1 dynamic brand slot (Designer spec §1.4): square 1:1 tile, 22 % radius.
 * - no business → generic «Sistema de gestión» icon
 * - business logo → the logo
 * - no logo → initials of the business name on surface-2
 * The visible name is rendered by the caller (title), so the image is
 * labelled with the same name for screen readers.
 */
export function BrandLogo({
  business,
  branding,
  size = 72,
  decorative = false,
}: {
  business?: BusinessBrandingInput | null;
  branding?: ResolvedBranding;
  size?: number;
  /** When the name is already next to the logo, hide the image from AT. */
  decorative?: boolean;
}) {
  const b = branding ?? resolveBranding(business);
  const radius = Math.round(size * 0.22);
  const box = { width: size, height: size, borderRadius: radius };
  if (b.kind === "logo") {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={b.logoUrl}
        alt={decorative ? "" : b.name}
        width={size}
        height={size}
        style={box}
        className="shrink-0 bg-surface-2 object-contain"
        data-testid="brand-logo"
        data-brand-kind="logo"
      />
    );
  }
  if (b.kind === "initials") {
    return (
      <span
        role={decorative ? undefined : "img"}
        aria-hidden={decorative ? true : undefined}
        aria-label={decorative ? undefined : b.name}
        style={{ ...box, fontSize: Math.round(size * 0.4) }}
        className="flex shrink-0 items-center justify-center border border-border bg-surface-2 font-[family-name:var(--font-display)] font-semibold text-ink"
        data-testid="brand-logo"
        data-brand-kind="initials"
      >
        {b.initials}
      </span>
    );
  }
  return (
    <span
      role={decorative ? undefined : "img"}
      aria-hidden={decorative ? true : undefined}
      aria-label={decorative ? undefined : b.name}
      style={box}
      className="flex shrink-0 items-center justify-center bg-surface text-ink"
      data-testid="brand-logo"
      data-brand-kind="generic"
    >
      <GenericAppIcon size={Math.round(size * 0.62)} />
    </span>
  );
}
