import { HeroBlock } from "@/components/ui/HeroBlock";
import { Sheet } from "@/components/ui/Sheet";
import { COMING_SOON } from "@/domain/mode/policy";

/** B3: a screen that belongs to a later block. Says what is coming; shows no data. */
export function ComingSoon({ kind }: { kind: keyof typeof COMING_SOON }) {
  const copy = COMING_SOON[kind];
  return (
    <div className="flex flex-col pb-6">
      <HeroBlock size="tall" title={copy.title} subtitle="Próximamente" />
      <Sheet>
        <section
          className="rounded-[var(--r-lg)] border border-dashed border-border bg-surface px-4 py-6 text-center"
          data-testid="coming-soon"
          data-kind={kind}
        >
          <p className="text-sm font-semibold">Todavía no está disponible</p>
          <p className="mt-2 text-sm text-ink-muted">{copy.detail}</p>
        </section>
      </Sheet>
    </div>
  );
}

/** Inline notice (e.g. variants on the fashion inventory). */
export function ComingSoonNote({ kind }: { kind: keyof typeof COMING_SOON }) {
  const copy = COMING_SOON[kind];
  return (
    <p className="rounded-[var(--r-lg)] border border-dashed border-border bg-surface px-3 py-2.5 text-sm text-ink-muted" data-testid="coming-soon" data-kind={kind}>
      <span className="font-semibold text-ink">{copy.title}: </span>
      {copy.detail}
    </p>
  );
}
