import { PLATFORM_NAME } from "@/domain/branding/branding";

/**
 * VENTIKA platform logo (VENTIKA-DISENO §2.1–2.2). ONLY for screens without a business
 * session (login, registro, acceso de tienda, login de clientes, verificación): an
 * authenticated business always shows its own name and logo, never this component.
 *
 * - below md: compact lockup (no tagline, legible at 36–44 px high);
 * - md and up: lockup with tagline, fixed width.
 * - surface="hero": always the dark variant (the hero is petrol/near-black in both modes);
 *   surface="page": light and dark variants switched by `data-mode` (.logo-light / .logo-dark in globals.css).
 * Plain <img> of the official outlined SVGs: no filter, no opacity, no recolouring.
 */
const COMPACT_RATIO = 1072 / 243;
const LOCKUP_RATIO = 1072 / 300;

type Props = {
  surface?: "hero" | "page";
  /** Height of the compact variant (mobile). */
  compactHeight?: number;
  /** Width of the lockup with tagline (md and up). */
  lockupWidth?: number;
  /** The name is already in the heading/button next to it. */
  decorative?: boolean;
  className?: string;
};

function Img({ src, w, h, cls, alt, hidden }: { src: string; w: number; h: number; cls?: string; alt: string; hidden: boolean }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} width={w} height={h} alt={hidden ? "" : alt} aria-hidden={hidden || undefined} className={cls} draggable={false} />
  );
}

export function PlatformLogo({ surface = "hero", compactHeight = 44, lockupWidth = 360, decorative = false, className = "" }: Props) {
  const cw = Math.round(compactHeight * COMPACT_RATIO);
  const lh = Math.round(lockupWidth / LOCKUP_RATIO);
  // The compact SVG carries 24 u of side air: pull the visible edge back to the 20 px gutter.
  const pull = { marginLeft: compactHeight >= 44 ? -4 : -3 };
  const variants = surface === "hero" ? (["dark"] as const) : (["light", "dark"] as const);
  const cls = (v: "light" | "dark") => (surface === "hero" ? "block" : v === "light" ? "logo-light" : "logo-dark");
  return (
    <span data-testid="platform-logo" className={className}>
      <span className="block md:hidden" style={pull}>
        {variants.map((v) => (
          <Img key={v} src={`/brand/ventika-logo-compact${v === "dark" ? "-dark" : ""}.svg`} w={cw} h={compactHeight} cls={cls(v)} alt={PLATFORM_NAME} hidden={decorative} />
        ))}
      </span>
      <span className="hidden md:block">
        {variants.map((v) => (
          <Img key={v} src={`/brand/ventika-logo${v === "dark" ? "-dark" : ""}.svg`} w={lockupWidth} h={lh} cls={cls(v)} alt={PLATFORM_NAME} hidden={decorative} />
        ))}
      </span>
    </span>
  );
}
