"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

/** B7 — bottom sheet dialog (traps nothing fancy: Esc closes, focus goes to the close button). */
export function ModalSheet({ title, onClose, children, testId }: { title: string; onClose: () => void; children: ReactNode; testId?: string }) {
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      opener?.focus?.();
    };
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center md:items-center">
      <button type="button" aria-label="Cerrar" className="absolute inset-0 bg-ink/40" onClick={onClose} tabIndex={-1} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid={testId}
        className="relative flex max-h-[90dvh] w-full max-w-lg flex-col gap-3 overflow-y-auto rounded-t-[28px] md:rounded-[28px] bg-bg p-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 id={titleId} className="text-lg font-semibold text-ink">
            {title}
          </h2>
          <button ref={closeRef} type="button" onClick={onClose} aria-label="Cerrar" className="-mr-2 inline-flex size-11 items-center justify-center rounded-full text-xl text-ink">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
