"use client";

import { Button } from "@/components/ui/Button";

export function PublicSkeletonGrid() {
  return (
    <div
      className="grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4 xl:grid-cols-4 xl:gap-5"
      aria-busy="true"
      aria-label="Cargando catálogo"
    >
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="overflow-hidden rounded-[var(--r-lg)] border border-border bg-surface">
          <div className="aspect-[4/5] w-full animate-pulse bg-surface-2" />
          <div className="flex flex-col gap-2 p-3">
            <div className="h-4 w-3/4 animate-pulse rounded bg-surface-2" />
            <div className="h-5 w-1/2 animate-pulse rounded bg-surface-2" />
            <div className="h-6 w-2/3 animate-pulse rounded-full bg-surface-2" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function PublicCenteredNotice({
  title,
  detail,
  actionLabel,
  onAction,
  testId,
}: {
  title: string;
  detail?: string;
  actionLabel?: string;
  onAction?: () => void;
  testId?: string;
}) {
  return (
    <div
      data-testid={testId}
      className="mx-auto my-12 flex max-w-md flex-col items-center gap-3 rounded-[var(--r-lg)] border border-border bg-surface p-6 text-center"
    >
      <p className="text-base font-semibold text-ink">{title}</p>
      {detail ? <p className="text-sm text-ink-muted">{detail}</p> : null}
      {actionLabel && onAction ? (
        <Button type="button" variant="primary" onClick={onAction} className="mt-1 h-11 px-5">
          {actionLabel}
        </Button>
      ) : null}
    </div>
  );
}
