"use client";

import Link from "next/link";
import { waitingHref, waitingWords, type AppLimits, type Waiting } from "@/lib/limits-page";
import { Chip } from "../kit/primitives";
import { ChangeLink } from "../policy";

/** What waits, linked to where it is answered. */
export function WaitingChip({ waiting, words }: { waiting: Waiting; words: string }) {
  const chip = <Chip tone="warn">{words}</Chip>;
  const title = waiting.by ? `Asked by ${waiting.by}` : undefined;
  return (
    <span title={title} data-waiting={waiting.change}>
      {waiting.request ? (
        <Link href={waitingHref(waiting)} className="focusable rounded-sm">
          {chip}
        </Link>
      ) : (
        <ChangeLink id={waiting.change} className="focusable rounded-sm">
          {chip}
        </ChangeLink>
      )}
    </span>
  );
}

/** On an app's own page, a line for each of its limits with a change that waits; the number above it is still the one in force. */
export function WaitingLimits({ app }: { app: AppLimits | null }) {
  const asked = app?.limits.filter((l) => l.waiting) ?? [];
  if (!asked.length) return null;
  return (
    <div className="flex flex-col gap-1.5 pt-2.5" data-waiting-limits="">
      {asked.map((l) => (
        <span key={l.key} className="flex flex-wrap items-center gap-2 text-[12.5px] text-dim">
          {l.name.split(",")[0]}
          <WaitingChip waiting={l.waiting!} words={waitingWords(l.waiting!, l.unit)} />
        </span>
      ))}
    </div>
  );
}
