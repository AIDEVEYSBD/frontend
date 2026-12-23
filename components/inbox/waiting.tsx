"use client";

import { useId } from "react";
import { createRoot } from "react-dom/client";
import { Dialog, DialogFoot, DialogHead } from "../kit/Dialog";
import { Button, ButtonLink } from "../kit/primitives";
import { WAITING_LINE, WAITING_TITLE, waitingOf, type Waiting } from "@/lib/waiting";

/** The one notice of a change that waits: what moves, that the old value stays, and the way to the approval. */
export function WaitingBody({ waiting }: { waiting: Waiting }) {
  return (
    <div className="flex flex-col gap-3 px-[22px] pt-3" data-waiting={waiting.id}>
      <p className="m-0 text-[12.5px] text-dim">{WAITING_LINE}</p>
      {waiting.rows.length > 0 && (
        <dl className="m-0 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 text-[12px]">
          {waiting.rows.map((r) => (
            <div key={r.label} className="contents">
              <dt className="text-faint">{r.label}</dt>
              <dd className="m-0 min-w-0 break-words text-fg">
                {r.from ? `${r.from} → ${r.to}` : r.to}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

function WaitingDialog({ waiting, onClose }: { waiting: Waiting; onClose: () => void }) {
  const title = useId();
  return (
    <Dialog onClose={onClose} labelledBy={title} width={480}>
      <DialogHead id={title} title={WAITING_TITLE} />
      <WaitingBody waiting={waiting} />
      <DialogFoot>
        <Button onClick={onClose}>Close</Button>
        <ButtonLink href="/approvals" h={36}>
          Open Approvals
        </ButtonLink>
      </DialogFoot>
    </Dialog>
  );
}

/**
 * For a save handler: shows the notice and answers true when `answer` (or a `Waiting` already read) says the change waits;
 * false when it was applied. Drawn over whatever page asked, so every address says the same thing the same way.
 */
export function waits(answer: unknown): boolean {
  const waiting = answer && typeof answer === "object" && "rows" in answer ? (answer as Waiting) : waitingOf(answer);
  if (!waiting) return false;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const close = () => {
    // After this event has finished: React does not unmount a root while it is rendering it.
    setTimeout(() => {
      root.unmount();
      host.remove();
    });
  };
  root.render(<WaitingDialog waiting={waiting} onClose={close} />);
  return true;
}
