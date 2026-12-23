"use client";

import type { Added } from "@/lib/api/tools-add";
import { publicOrigin } from "@/lib/site";
import { Copy } from "../connect/parts";
import { DrillModal } from "../drill";
import { Button } from "../kit/primitives";

/** What happens after an Add that somebody else goes on with: its owner connects it, or an admin approves it. Saros emails neither. */

const TEXT = { margin: 0, fontSize: 13, lineHeight: 1.5 } as const;

const nameList = (names: readonly string[]): string => (names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}` : (names[0] ?? ""));

/** The message to send the owner: where to go and what to do there. */
export function handOver(r: Pick<Added, "ref" | "name" | "state" | "approvers">, to: { name: string; email: string }): string {
  const who = nameList(r.approvers.slice(0, 3).map((p) => p.name)) || "a platform admin";
  return [
    `Hi ${to.name}, ${r.name} is added to Saros for you.`,
    `1. Open ${publicOrigin()}/connect/${encodeURIComponent(r.ref)} and sign in${to.email ? ` as ${to.email}` : ""}.`,
    "2. Press Make the connection file and download it.",
    `3. Run the connect script from your guide.${r.state === "waiting" ? ` Wait until ${who} has approved it: Saros refuses its calls before that.` : ""}`,
    "4. Press Test on the same page.",
  ].join("\n");
}

/** Whether the people who approve know, and a link to send them. `request`: the request itself; without it, the inbox. */
export function TellApprovers({ request }: { request?: string }) {
  const link = `${publicOrigin()}${request ? `/workloads?request=${encodeURIComponent(request)}` : "/approvals"}`;
  return (
    <span data-tell="" style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: "4px 8px" }}>
      They see it under Approvals. Saros sends no email about it: tell them on Teams.
      <Copy text={link} label="The link for the approver" says="Copy the link" />
    </span>
  );
}

/** The end of an Add for somebody else: one message to send. Making the connection file is theirs, so nothing here leads there. */
export function HandOver({ added, to, onClose }: { added: Added; to: { name: string; email: string }; onClose: () => void }) {
  const text = handOver(added, to);
  const waits = added.state === "waiting";
  const who = nameList(added.approvers.slice(0, 3).map((p) => p.name));
  return (
    <DrillModal
      title={`${added.name} is added${waits ? ", not approved yet" : ""}`}
      size="md"
      onClose={onClose}
      foot={
        <>
          <Button h={32} onClick={onClose}>
            Done
          </Button>
          <Copy text={text} label="The message" says="Copy the message" variant="primary" />
        </>
      }
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 12, padding: "16px 22px 20px" }}>
        <p role="status" style={TEXT}>
          Send this to {to.name}. Saros sends them no email.
        </p>
        <p data-message="" style={{ ...TEXT, whiteSpace: "pre-wrap", overflowWrap: "anywhere", padding: "12px 14px", border: "1px solid var(--ar-line)", borderRadius: 8, background: "var(--ar-raised)" }}>
          {text}
        </p>
        {added.why && <p style={{ ...TEXT, color: "var(--ar-warn)" }}>{added.why}</p>}
        {waits && !added.why && (
          <div style={TEXT}>
            {who ? (
              <>
                {who} can approve it. <TellApprovers request={added.request} />
              </>
            ) : (
              "A platform admin has to approve it. Nobody else can right now."
            )}
          </div>
        )}
      </div>
    </DrillModal>
  );
}
