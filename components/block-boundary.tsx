"use client";

import type { ReactNode } from "react";
import { catchError, type ErrorInfo } from "next/error";

/**
 * One drawn block (a chart, an answer block, a stretch of model text) that
 * fails to draw is replaced by a line saying so, with the reason; the rest of
 * the page stays. The blocks are checked before they are drawn
 * (lib/answer-blocks.ts, components/assistant-charts.tsx), so this catches
 * what those checks did not foresee.
 */
function BlockFailed({ what }: { what: string }, { error }: ErrorInfo) {
  const reason = (error instanceof Error ? error.message : String(error ?? "")).replace(/\.+$/, "");
  return (
    <p role="alert" data-block-failed="" className="my-1 rounded-sm border border-line px-2 py-1 text-[11px] text-err">
      {what} could not be drawn: {reason || "no reason was given"}.
    </p>
  );
}

export const BlockBoundary = catchError(BlockFailed);

/**
 * A card, a window or a row of a page: one bad or incomplete record costs that part only. It says so in its place, with a way to
 * draw it again; the reason stands on hover, since it is about the code and not the record.
 */
function PartFailed({ what = "This part", table = false }: { what?: string; /** Stands among the rows of a table. */ table?: boolean }, { error, retry }: ErrorInfo) {
  const said = (
    <span role="alert" data-part-failed="" title={error instanceof Error ? error.message : undefined} className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-[12px] text-err">
      {what} could not be read.
      <button type="button" onClick={retry} className="focusable cursor-pointer rounded-sm font-medium underline underline-offset-2">Try again</button>
    </span>
  );
  return table ? <tr><td colSpan={99}>{said}</td></tr> : said;
}
export const PartBoundary = catchError(PartFailed);

/** One row of a list, drawn inside its own boundary: `draw` runs there, so a field it cannot take fails this row and no other. */
export function RowOf({ what, table = false, draw }: { what: string; table?: boolean; draw: () => ReactNode }) {
  return (
    <PartBoundary what={what} table={table}>
      <Drawn draw={draw} />
    </PartBoundary>
  );
}
const Drawn = ({ draw }: { draw: () => ReactNode }) => <>{draw()}</>;

/** A table cell's content, or that its value could not be read: a boundary would not fit inside a row of cells already drawn. */
export function cellOf<T>(cell: (row: T) => ReactNode, row: T): ReactNode {
  try {
    return cell(row);
  } catch (e) {
    return <span className="text-err" title={e instanceof Error ? e.message : undefined}>could not be read</span>;
  }
}
