import type { ReactNode } from "react";
import { hueFor } from "@/lib/hue";

/**
 * A card with a header, as the lifecycle and deliverables pages draw one.
 * The subject's hue goes on the header and nowhere else (lib/hue.ts).
 */
export function Section({ id, title, hue, meta, action, children }: { id?: string; title: string; /** What the hue follows, when the title alone would not say. */ hue?: string; meta?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="flex min-w-0 scroll-mt-4 flex-col overflow-hidden rounded-md border border-line bg-surface">
      <div data-hue={hueFor((hue ?? title).toLowerCase())} className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-line bg-raise/55 px-4 py-2">
        <span className="min-w-0 text-[12.5px] font-semibold break-words text-fg">{title}</span>
        {meta && <span className="min-w-0 text-[11px] text-faint">{meta}</span>}
        {action && (
          <>
            <span className="grow" />
            <span className="flex max-w-full min-w-0 flex-wrap items-center gap-2">{action}</span>
          </>
        )}
      </div>
      <div className="flex flex-col gap-3 p-4">{children}</div>
    </section>
  );
}

/* A figure's share of its row, for one to ten across (the 1px is the gap between figures). Literal, so Tailwind sees each class. */
const FIG_BASIS = ["", "basis-full", "basis-[calc(50%-1px)]", "basis-[calc(33.333%-1px)]", "basis-[calc(25%-1px)]"];
const FIG_BASIS_SM = ["", "sm:basis-full", "sm:basis-[calc(50%-1px)]", "sm:basis-[calc(33.333%-1px)]", "sm:basis-[calc(25%-1px)]", "sm:basis-[calc(20%-1px)]"];
const FIG_BASIS_LG = ["", "lg:basis-full", "lg:basis-[calc(50%-1px)]", "lg:basis-[calc(33.333%-1px)]", "lg:basis-[calc(25%-1px)]", "lg:basis-[calc(20%-1px)]", "lg:basis-[calc(16.666%-1px)]", "lg:basis-[calc(14.285%-1px)]"];
const FIG_BASIS_XL = ["", "xl:basis-full", "xl:basis-[calc(50%-1px)]", "xl:basis-[calc(33.333%-1px)]", "xl:basis-[calc(25%-1px)]", "xl:basis-[calc(20%-1px)]", "xl:basis-[calc(16.666%-1px)]", "xl:basis-[calc(14.285%-1px)]", "xl:basis-[calc(12.5%-1px)]", "xl:basis-[calc(11.111%-1px)]", "xl:basis-[calc(10%-1px)]"];

/** A row of counted facts. The figures stay in the ink: a number's meaning is in its label, not its colour. */
export function Figures({ items }: { items: { k: string; v: ReactNode }[] }) {
  // Rows balanced by count: as many rows as the width needs, the figures shared evenly among them (7 → 4 + 3, 8 → 4 + 4),
  // so no figure is left alone on a row.
  const n = items.length;
  const per = (fit: number) => Math.max(1, Math.ceil(n / Math.ceil(n / fit)));
  // A phone keeps figures two or three across (four only where 7 would otherwise leave one alone).
  const phone = n <= 3 ? Math.max(1, n) : [3, 2, 4].find((c) => n % c !== 1) ?? 3;
  const basis = `${FIG_BASIS[phone]} ${FIG_BASIS_SM[per(5)]} ${FIG_BASIS_LG[per(7)]} ${FIG_BASIS_XL[per(10)]}`;
  return (
    // A wrapping row, not an auto-fit grid: a short last row grows to fill it, so no empty grey slot is left at any width.
    <div className="flex flex-wrap gap-px overflow-hidden rounded-md border border-line bg-line">
      {items.map((x) => (
        <div key={x.k} className={`flex min-w-0 grow flex-col gap-0.5 bg-surface px-3 py-2 ${basis}`}>
          <span className="tnum text-[15px] leading-none font-semibold break-words text-fg">{x.v}</span>
          <span className="text-[10px] text-faint">{x.k}</span>
        </div>
      ))}
    </div>
  );
}

/** A page's title and, at most, one short line on what it is for. */
export function PageHeader({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end gap-x-3 gap-y-3">
      <div className="flex max-w-[86ch] min-w-0 flex-col gap-1.5">
        <h1 className="text-[21px] font-semibold tracking-[-0.02em] break-words sm:text-[24px]">{title}</h1>
        {children && <p className="text-[13px] leading-relaxed text-dim sm:text-[13.5px]">{children}</p>}
      </div>
      {action && (
        <>
          <span className="grow" />
          <span className="flex max-w-full min-w-0 flex-wrap items-center gap-2">{action}</span>
        </>
      )}
    </header>
  );
}

/** A collapsed block of JSON, for what a reader only sometimes needs. */
export function JsonDetails({ label, value }: { label: string; value: unknown }) {
  return (
    <details>
      <summary className="focusable cursor-pointer text-[10.5px] text-ghost max-sm:-my-2 max-sm:py-2">{label}</summary>
      <pre className="mt-1 max-h-56 overflow-auto rounded-sm border border-line bg-canvas px-2 py-1.5 font-mono text-[10px] leading-[1.5] whitespace-pre-wrap text-faint">{JSON.stringify(value, null, 2)}</pre>
    </details>
  );
}
