"use client";

import { catchError, type ErrorInfo } from "next/error";

/**
 * One drawn block (an answer block, a chart, a card) that fails to draw is
 * replaced by a line saying so, with the reason; the rest of the answer stays.
 * The blocks are checked before they are drawn (lib/answer-blocks.ts), so this
 * catches what those checks did not foresee.
 */
function BlockFailed({ what }: { what: string }, { error }: ErrorInfo) {
  const reason = (error instanceof Error ? error.message : String(error ?? "")).replace(/\.+$/, "");
  return (
    <p role="alert" data-block-failed="" className="ask-error my-1 rounded-md px-2.5 py-1.5 text-[11.5px] text-[color:var(--ask-err,var(--t-err))]">
      {what} could not be drawn: {reason || "no reason was given"}.
    </p>
  );
}

export const BlockBoundary = catchError(BlockFailed);
