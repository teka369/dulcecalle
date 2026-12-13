import { MODE_UNAVAILABLE_COPY, type ModeFeature } from "@/domain/mode/policy";
import { OfflineLink } from "./OfflineLink";

/** B3: a screen this business mode does not offer, reached by URL. Honest, no fake data. */
export function ModeUnavailable({ feature }: { feature: ModeFeature }) {
  const copy = MODE_UNAVAILABLE_COPY[feature];
  return (
    <section className="flex flex-col gap-3 py-10 text-center" data-testid="mode-unavailable" data-feature={feature}>
      <h1 className="text-xl font-semibold">{copy.title}</h1>
      <p className="text-sm text-ink-muted">{copy.detail}</p>
      <OfflineLink href="/" className="mx-auto inline-flex min-h-11 items-center rounded-[var(--r-pill)] bg-surface-2 px-4 text-sm font-semibold">
        Volver al inicio
      </OfflineLink>
    </section>
  );
}
