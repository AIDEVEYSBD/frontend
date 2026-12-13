"use client";

import { APPROVALS_PAGE, type SentForApproval } from "@/lib/api/security-ui";
import { DrillButton, DrillModal } from "../drill";
import { Mono } from "../ui";

/**
 * "Sent for approval": what a rule, model or control change, or a release of the lockdown or kill switch, shows when the
 * service answers 202 `{change}` because `second_person_admin` is on (contracts/16 §7). One line, and a drill modal on
 * the request with "Go to page" to the approvals inbox as its secondary action. Nothing has applied yet.
 */
export function SentForApprovalLine({ sent, what, who = "a second person" }: { sent: SentForApproval; what: string; /** Who approves it, as the control names them. */ who?: string }) {
  return (
    <span className="flex flex-wrap items-center gap-2 text-[11.5px] text-dim" role="status" data-sent-for-approval={sent.id}>
      <span className="font-medium text-warn">Sent for approval</span>
      <span>
        {what} waits for {who}{sent.waiting.length ? `: ${sent.waiting.join(", ")}` : ""}.
      </span>
      <DrillButton href={APPROVALS_PAGE} modal={(close) => <SentForApprovalModal sent={sent} what={what} onClose={close} />}>
        Open the request
      </DrillButton>
    </span>
  );
}

/** The request in a modal: the change's id, target and state; "Go to page" opens the approvals inbox. */
export function SentForApprovalModal({ sent, what, onClose }: { sent: SentForApproval; what: string; onClose: () => void }) {
  return (
    <DrillModal title={`Request ${sent.id}`} subtitle={`${what}: waiting for a second person`} href={APPROVALS_PAGE} size="md" onClose={onClose}>
      <SentForApprovalFacts sent={sent} />
    </DrillModal>
  );
}

/** The modal's body, apart so it renders on its own. */
export function SentForApprovalFacts({ sent }: { sent: SentForApproval }) {
  const rows: [string, string][] = [
    ["Request", sent.id],
    ["Target", sent.target || "not stated"],
    ["State", sent.state],
    ...(sent.waiting.length ? ([["Waiting", sent.waiting.join(", ")]] as [string, string][]) : []),
  ];
  return (
    <div className="flex flex-col">
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 px-4 py-3 text-[12px]">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-faint">{k}</dt>
            <dd className="min-w-0 break-words text-fg">
              <Mono className="text-[11.5px]">{v}</Mono>
            </dd>
          </div>
        ))}
      </dl>
      {sent.said && <p className="border-t border-line px-4 py-2 text-[11.5px] text-dim">{sent.said}</p>}
    </div>
  );
}
