"use client";

import type { CSSProperties, ReactNode } from "react";

export type Paged<T> = { rows: T[]; page: number; pages: number; total: number; from: number; to: number };

export function pageOf<T>(list: T[], page: number, per: number): Paged<T> {
  const total = list.length;
  const pages = Math.max(1, Math.ceil(total / Math.max(1, per)));
  const cur = Math.min(Math.max(1, page), pages);
  const from = total ? (cur - 1) * per + 1 : 0;
  const to = Math.min(total, cur * per);
  return { rows: list.slice((cur - 1) * per, cur * per), page: cur, pages, total, from, to };
}

function numbers(cur: number, pages: number): (number | "gap")[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const out: (number | "gap")[] = [1];
  if (cur > 3) out.push("gap");
  for (let i = Math.max(2, cur - 1); i <= Math.min(pages - 1, cur + 1); i++) out.push(i);
  if (cur < pages - 2) out.push("gap");
  out.push(pages);
  return out;
}

export function Pagination({ paged, onPage, style, label = "Pages", always = false, noun, children }: {
  paged: Pick<Paged<unknown>, "page" | "pages" | "total" | "from" | "to">; onPage: (n: number) => void; style?: CSSProperties; label?: string;
  always?: boolean; noun?: string; children?: ReactNode;
}) {
  const { page, pages, total, from, to } = paged;
  return (
    <nav aria-label={label} className="ar-pages" style={style}>
      <span className="ar-pages-info">{from}–{to} of {total}{noun ? ` ${noun}` : ""}</span>
      {children}
      {(pages > 1 || always) && (
        <>
          <button type="button" className="ar-pages-nav" disabled={page <= 1} onClick={() => onPage(page - 1)}>Prev</button>
          {numbers(page, pages).map((n, i) => n === "gap"
            ? <span key={`g${i}`} className="ar-pages-n" data-gap="" aria-hidden="true" style={{ display: "inline-flex", alignItems: "center" }}>…</span>
            : (
              <button key={n} type="button" className="ar-pages-n" aria-current={n === page ? "page" : undefined}
                onClick={() => onPage(n)}>{n}</button>
            ))}
          <button type="button" className="ar-pages-nav" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</button>
        </>
      )}
    </nav>
  );
}
