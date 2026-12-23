import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { startOf, requestOf, type AddRequest } from "@/lib/api/add-requests";

/** The answers of the service the adding tests share, in the contract's shapes. */

export const ME = { user_id: "u-me", name: "Asha Rao", email: "asha@example.com" };
export const SAM = { user_id: "u-sam", name: "Sam Lee", email: "sam@example.com" };
export const START = {
  you: ME,
  kinds: ["agent", "webapp"],
  defaults: { agent: { framework: "custom", language: "python", mode: "sdk", policy: { data_class: "internal", grants: [], models: [] }, use_case: { autonomy: "L2" } }, webapp: {} },
  daily_limit_usd: 100,
  models: [{ id: "m-1", label: "Model One" }],
  tools: [{ name: "finding.record", label: "Record a finding", description: "Records it", risk: "write" }, { name: "document.write", label: "Write a document", description: "Writes it", risk: "write" }],
  default_tools: { listed: ["finding.record"], security_testing: ["finding.record"], by_listed: { firewall: ["finding.record", "document.write"] } },
  places: [{ ref: "country:de", type: "country", label: "Germany" }],
  can_approve: { agent: [{ name: "Pat Admin", email: "pat@example.com" }], webapp: [{ name: "Pat Admin", email: "pat@example.com" }] },
  two_person: false,
};
export const start = startOf(START);

export const MODELS = [{ id: "m-1", label: "Model One", cleared_for: ["public", "internal"] }];

export const wire = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: "r-1", kind: "agent", state: "waiting", name: "Invoice triage", app_id: "invoice-triage", digest: "d-1", version: 1,
  owner: ME, team: [ME, SAM], note: "", asked_by: ME, asked_at: "2026-12-23T00:00:00Z",
  sent: {
    agent: { language: "python", mode: "sdk", policy: { model: "m-1", models: ["m-1"], grants: ["finding.record"], data_class: "internal", screening_mode: "monitor" }, use_case: { name: "Invoices", autonomy: "L2", gates: [] } },
  },
  shows: { models: ["Model One"], default_model: null, fallbacks: [], approves_use_case: "Invoices", daily_limit: { amount_usd: 100, default: true }, limits: {}, screening_mode: "monitor", gates: [{ at_or_above: "write", approvers: [] }], gate_at: null, tools: [{ name: "finding.record", risk: "write" }], subagents: [], data_class: "internal", use_case: { name: "Invoices", autonomy: "L2", gates: [] }, roles: [], sign_in: null, access: [] },
  in_the_way: [], can_approve: [{ name: "Pat Admin", email: "pat@example.com" }],
  you: { can_edit: true, can_send: false, can_withdraw: true, can_approve: false, why_not: "You asked for this, so someone else approves it." },
  decided_by: null, decided_at: "", reason: "", connect_ref: "invoice-triage",
  ...over,
});
export const request = (over: Record<string, unknown> = {}): AddRequest => requestOf(wire(over));

export const webWire = (over: Record<string, unknown> = {}) =>
  wire({
    id: "r-2", kind: "webapp", name: "Case Desk", app_id: "case-desk", connect_ref: null,
    sent: { webapp: { actions: [{ name: "case.read", means: "See cases" }], roles: [{ name: "viewer", label: "Viewer", actions: ["case.read"] }], client: { kind: "confidential", redirect_uris: ["https://desk.example.com/cb"] }, access: [{ user_id: SAM.user_id, role: "viewer", scopes: ["country:de"] }] } },
    shows: { models: [], daily_limit: null, limits: {}, screening_mode: null, tools: [], subagents: [], data_class: "", use_case: null, roles: [{ name: "viewer", label: "Viewer" }], sign_in: { redirect_uris: ["https://desk.example.com/cb"] }, access: [{ ...SAM, role: "viewer", where: ["Germany"] }] },
    ...over,
  });

/** Every element of a drawn tree, children first level by level, without rendering its components. */
export function elements(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  const out: ReactElement<Record<string, unknown>>[] = [];
  Children.forEach(node, (c) => {
    if (!isValidElement<Record<string, unknown>>(c)) return;
    out.push(c, ...elements(c.props.children as ReactNode));
  });
  return out;
}

export const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
