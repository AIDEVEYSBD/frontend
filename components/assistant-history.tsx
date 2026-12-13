"use client";

import { useEffect, useRef } from "react";
import { useResource, type Resource } from "@/components/shell/resource";
import { DataState } from "@/components/shell/states";
import { HISTORY_PATH, historyOf, suggestionsFor, type PastExchange } from "@/lib/use-assistant";
import { stamp } from "@/lib/when";

/**
 * The assistant's memory of the person's own questions (O-69, REQ-375): the earlier exchanges to take up again, and
 * the questions offered while they type. The history is the service's record (`GET /api/assistant/history`, a person's
 * own only); it is read when the assistant is opened, never on a page's first load.
 */

/** How many earlier exchanges the list shows. */
const SHOWN = 6;

/**
 * The person's earlier exchanges: read when the assistant first opens, and again each time an exchange ends (`busy`
 * falls), because the service has recorded it by then. The panel stays mounted once opened, so a single read would
 * keep saying "You have asked nothing yet" after the person has asked (W3-shell-V1-11). `busy` has no default, so a call
 * site that leaves it out fails the type check instead of reading once (W3-shell-V2-02).
 */
export function useAssistantHistory(busy: boolean): Resource<PastExchange[]> {
  const history = useResource(HISTORY_PATH, historyOf);
  const { reload } = history;
  const was = useRef(busy);
  useEffect(() => {
    if (was.current && !busy) reload();
    was.current = busy;
  }, [busy, reload]);
  return history;
}

/** The earlier exchanges, newest first; one click takes an exchange up again. Unserved, it says so (DataState). */
export function HistoryList({ history, onResume, disabled }: { history: Resource<PastExchange[]>; onResume: (x: PastExchange) => void; disabled: boolean }) {
  return (
    <section aria-label="Your earlier questions" className="flex flex-col gap-1.5" data-history>
      <h3 className="text-[11.5px] font-medium text-faint">Your earlier questions</h3>
      <DataState resource={history} rows={2} what="Your earlier questions" empty="You have asked nothing yet." isEmpty={(rows) => rows.length === 0}>
        {(rows) => (
          <ul className="flex flex-col gap-1">
            {rows.slice(0, SHOWN).map((x) => (
              <li key={x.id || `${x.at}:${x.question}`}>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onResume(x)}
                  title="Take this up again: the next question follows its answer"
                  className="focusable flex w-full cursor-pointer flex-col items-start gap-0.5 rounded-lg bg-raise px-3 py-2 text-left hover:brightness-[0.97] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <span className="line-clamp-2 text-[12px] leading-[1.4] font-medium text-fg">{x.question}</span>
                  <span className="text-[10.5px] text-faint">
                    {stamp(x.at)}
                    {x.outcome !== "answered" ? ` · ${x.outcome === "declined" ? "declined" : "not answered"}` : ""}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </DataState>
    </section>
  );
}

/** The questions offered while typing: the person's own earlier ones that hold what is typed, then the page's suggested ones. */
export function InlineSuggestions({ draft, history, suggested, onPick }: { draft: string; history: Resource<PastExchange[]>; suggested: string[]; onPick: (q: string) => void }) {
  const offered = suggestionsFor(draft, (history.data ?? []).map((x) => x.question), suggested);
  if (offered.length === 0) return null;
  return (
    <div role="listbox" aria-label="Suggested questions" className="mb-2 flex flex-col gap-1" data-inline-suggestions>
      {offered.map((q) => (
        <button
          key={q}
          type="button"
          role="option"
          aria-selected={false}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(q)}
          className="focusable w-full cursor-pointer truncate rounded-md bg-raise px-2.5 py-1.5 text-left text-[12px] text-fg hover:brightness-[0.97]"
        >
          {q}
        </button>
      ))}
    </div>
  );
}
