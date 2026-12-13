/**
 * Inbox items built field for field as the I2 service serves them (`approvals/inbox.py`: `_base`, the surfaces table and
 * `listing`), so the console's tests are fed the served shape rather than a shape of the console's own. The per-kind
 * permission, decisions and `keeps_note` follow `SURFACES` and `_NOTE_KEPT` there.
 */

type Raw = Record<string, unknown>;

/** `SURFACES`: each kind's permission and decisions (request_changes only where the surface takes it). */
export const SURFACE: Record<string, { permission: string; decisions: string[] }> = {
  run_gate: { permission: "approve", decisions: ["approve", "reject", "answer"] },
  budget_hold: { permission: "approve", decisions: ["continue", "stop"] },
  approval_request: { permission: "approve", decisions: ["approve", "reject", "answer"] },
  workload_budget_hold: { permission: "approve", decisions: ["raise", "keep", "stop"] },
  grant: { permission: "iam", decisions: ["approve", "reject"] },
  routing: { permission: "approve", decisions: ["approve", "reject"] },
  workload: { permission: "configure", decisions: ["approve", "request_changes"] },
  policy_change: { permission: "configure", decisions: ["approve", "reject", "request_changes"] },
  use_case: { permission: "approve", decisions: ["approve", "request_changes"] },
  tool_server: { permission: "configure", decisions: ["approve", "request_changes"] },
  peer: { permission: "approve", decisions: ["approve", "request_changes"] },
  model_connection: { permission: "configure", decisions: ["approve", "reject", "request_changes"] },
  dataset: { permission: "approve", decisions: ["approve"] },
  // RW-60 / contracts/16 section 14.10: not served at I2; built from the ruling (approve with the reviewed digest).
  tool_gateway: { permission: "configure", decisions: ["approve"] },
};

/** `_NOTE_KEPT`: the decisions whose dispatched record keeps the note; request_changes always keeps it. */
const NOTE_KEPT: Record<string, string[]> = {
  run_gate: ["approve", "reject", "answer"],
  approval_request: ["approve", "reject", "answer"],
  workload_budget_hold: ["raise", "keep", "stop"],
  grant: ["approve", "reject"],
  routing: ["approve", "reject"],
  budget_hold: ["continue", "stop"],
  policy_change: ["approve", "reject"],
  model_connection: ["reject"],
  dataset: ["approve"],
};

export const keepsNoteOf = (kind: string): string[] => (SURFACE[kind]?.decisions ?? ["approve"]).filter((d) => d === "request_changes" || (NOTE_KEPT[kind] ?? []).includes(d));

/** One item as `GET /api/inbox` lists it to a person who may answer it; `over` replaces any field. */
export function served(kind: string, id: string, over: Raw = {}): Raw {
  const s = SURFACE[kind] ?? { permission: "approve", decisions: ["approve"] };
  return {
    kind,
    id,
    subject: { type: kind, id, name: id },
    title: `${kind} ${id}`,
    asked_by: { sub: "s-asker", email: "asker@example.com", name: "Asker" },
    asked_at: "2026-12-10T05:00:00Z",
    deadline: null,
    state: "pending",
    source_path: "",
    detail: {},
    can_answer: true,
    why_not: null,
    answers_as: null,
    nobody_can_answer: false,
    nobody_why: null,
    permission: s.permission,
    decisions: s.decisions,
    keeps_note: keepsNoteOf(kind),
    answer_path: `/api/inbox/${kind}/${id}/answer`,
    changes_requested: [],
    ...over,
  };
}

/** A tool server whose pinned list changed since its last approval, as `_tool_servers` / `_tool_server_facts` serve it. */
export const TOOL_SERVER = served("tool_server", "desk", {
  title: "Tool server Service desk tools (changed)",
  subject: { type: "tool_server", id: "desk", name: "Service desk tools" },
  state: "changed",
  source_path: "/api/mcp",
  detail: {
    url_host: "tools.example.test:8621",
    pin_digest: "sha256:new",
    tools: [
      { name: "close_ticket", title: "Close one ticket, now with a reason.", risk: null, risk_from_hints: "destructive", hints: { destructiveHint: true }, outbound: false },
      { name: "lookup_ticket", title: "Read one ticket by id.", risk: null, risk_from_hints: "read", hints: { readOnlyHint: true, idempotentHint: true }, outbound: false },
    ],
    max_data_class: "confidential",
    last_approval: { by: "Second Admin <second.admin@example.com>", at: "2026-12-10T05:37:16.177Z", digest: "sha256:old", outbound: ["lookup_ticket"] },
  },
});

/**
 * A previously approved tool server whose headers changed: its credentials wait for a second platform admin again, and
 * it still carries the pin digest of the list approved before (W3-approvals-ui-36). The pin digest must not be bound.
 */
export const CREDENTIALS_WAITING = served("tool_server", "desk", {
  title: "Tool server Service desk tools (credentials waiting)",
  state: "credentials_waiting",
  source_path: "/api/mcp",
  detail: { ...(TOOL_SERVER.detail as Raw), pin_digest: "sha256:approved-before" },
});

/** `GET /api/mcp` as it lists the same server (admission.listing): the registration digest the approval binds to. */
export const MCP_LIST = { servers: [{ id: "desk", label: "Service desk tools", status: "changed", registration_digest: "sha256:reg", pin: { digest: "sha256:new", tools: [] } }], scoped: false };

/** The inbox's answer as `listing` builds it. */
export const listing = (items: Raw[], extra: Raw = {}): Raw => ({
  items,
  count: items.length,
  can_answer: items.filter((i) => i.can_answer).length,
  by_kind: {},
  kinds: ["run_gate", "budget_hold", "approval_request", "workload_budget_hold", "grant", "routing", "workload", "policy_change", "use_case", "tool_server", "peer", "model_connection", "dataset"],
  scoped: false,
  deadlines_paused: false,
  ...extra,
});
