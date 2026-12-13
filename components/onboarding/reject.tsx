"use client";

import { Button } from "../ui";
import { Field, Textarea } from "../forms";
import { REASON_MOST, reasonProblem, type Rejection } from "@/lib/api/onboarding";
import type { Permission } from "@/lib/permissions";
import { utc } from "./logic";

/**
 * Rejecting a waiting tool server or peer with a reason (api/tools.md section 9.1b, W3-onboarding-13). The rejection is
 * final: the entry is refused (a tool server) or rejected (a peer), takes no call or task, and an approve or rescan
 * answers 409 naming who rejected it and why; the way back is to remove it and register it again.
 */

/** The rejection on a row in one short line: who, when, and why (the reason in full on hover). */
export function rejectionLine(r: Rejection): string {
  return `Rejected by ${r.by || "someone not named"}${r.at ? ` at ${utc(r.at)}` : ""}: ${r.reason}`;
}

/** What a rejected row says in place of Approve and Rescan. */
export const REJECTED_NEXT = "Remove it and register it again to have it reviewed anew.";

export function RejectedLine({ rejection }: { rejection: Rejection }) {
  return (
    <p className="line-clamp-2 text-[11.5px] leading-[1.5] text-err" title={rejection.reason} data-rejection>
      {rejectionLine(rejection)}. {REJECTED_NEXT}
    </p>
  );
}

/**
 * The reject dialog's body: the reason, its rule, the service's refusal (a 400 at the field, a 403 or 409 under it), and
 * one solid red action. Dismissing is the dialog's own Close.
 */
export function RejectBody({ what, reason, onReason, busy, error, permission, onReject }: { what: string; reason: string; onReason: (r: string) => void; busy: boolean; error: { text: string; field: string } | null; permission: Permission; onReject: () => void }) {
  const problem = reason ? reasonProblem(reason) : "";
  const atField = error && error.field === "reason" ? error.text : "";
  return (
    <div className="flex flex-col gap-3 p-4">
      <span className="text-[11.5px] leading-[1.5] text-dim">Rejecting {what} is final: nothing is sent to it, and approving or rescanning it is refused.</span>
      <Field label="Reason" hint={`1 to ${REASON_MOST} characters; kept with the rejection and shown on the row`} error={atField || problem || undefined}>
        <Textarea value={reason} onChange={onReason} rows={3} disabled={busy} />
      </Field>
      {error && error.field !== "reason" && (
        <p className="text-[12px] text-err" role="alert" data-refusal>
          {error.text}
        </p>
      )}
      <span className="flex justify-end">
        <Button size="sm" variant="solid" tone="err" permission={permission} loading={busy} disabled={Boolean(reasonProblem(reason))} title={reasonProblem(reason) || undefined} onClick={onReject}>
          Reject
        </Button>
      </span>
    </div>
  );
}
