import type { ReactNode } from "react";

/** Continuous sheet: overlaps the hero by 16px and leaves 28px of air on top. ONLY owner of the vertical overlap. */
export function Sheet({ children, className = "", cols }: { children: ReactNode; className?: string; cols?: 2 }) {
  return (
    <section
      className={
        "bleed-x relative -mt-4 flex flex-col gap-6 rounded-t-[28px] bg-bg pb-2 pt-7 shadow-[0_-8px_24px_rgba(0,0,0,.12)] " +
        (cols === 2 ? "md:grid md:grid-cols-2 md:items-start md:gap-x-6 " : "") +
        className
      }
    >
      {children}
    </section>
  );
}
