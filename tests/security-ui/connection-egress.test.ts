import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { answer, html, stubFetch, textOf } from "./harness";
import { EgressSection, proposeWithEgress } from "@/components/model-connections";
import { EMPTY_EGRESS, egressFrom, egressProblem, egressRefusal } from "@/lib/api/security-ui";

/**
 * W-security-ui-C-01: the connection form's egress section. Catalogue stores a console connection's `egress` in
 * model_connections.egress (migration 0152, W-catalogue-52) and checks it at save with settings.connection_egress_rule:
 * only `headers` and `firewall` {status, pattern}; base_url, proxy and ca_file are the deployment's alone; a 2xx status is
 * refused; the pattern is plain text. The answers below are shaped as providers/connections.py view() and the route's 400.
 */

vi.mock("@/lib/use-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/use-session")>()),
  useSession: () => ({ session: { appRoles: ["administrator"], permissions: ["view", "configure"], email: "admin@example.test", sub: "admin" }, loaded: true, failure: null, can: () => true, signOut: async () => {} }),
}));

afterEach(() => vi.unstubAllGlobals());

const RULE_400 = {
  error: "egress.firewall lists 200; a model connection may not treat a 2xx answer as the firewall's refusal (a 200 refusal page is set in the deployment's MODEL_EGRESS or LLM_FIREWALL_STATUS)",
  field: "egress",
};
const VIEW = {
  connection: {
    id: "conn-9",
    kind: "openai",
    label: "Internal gateway",
    source: "console",
    state: "proposed",
    proposed_by: "admin@example.test",
    proposed_at: "2026-12-10T09:00:00Z",
    approved_by: null,
    approved_at: null,
    reason: null,
    base_url: "https://gateway.example.test/v1",
    auth: "bearer",
    secret: "conn-9-key",
    model_names: [],
    egress: { headers: { "x-team": "security" }, firewall: { status: [403], pattern: "blocked by policy" } },
    attestation: null,
    not_attested: ["data_terms_ref", "retention", "logging", "training_opt_out"],
  },
};

const draft = { headers: [{ name: "x-team", value: "security" }], statuses: "403", pattern: "blocked by policy" };

describe("the connection form's egress section", () => {
  it("offers only header rows and the firewall rule: no base URL, proxy or CA file input", () => {
    const out = html(createElement(EgressSection, { draft, onChange: () => {}, error: "", disabled: false }));
    const labels = [...out.matchAll(/aria-label="([^"]+)"/g)].map((m) => m[1]);
    expect(labels).toEqual(["Header 1 name", "Header 1 value", "Firewall refusal statuses", "Firewall refusal text"]);
    expect(textOf(out)).not.toMatch(/base url|proxy|ca file|ca bundle/i);
  });

  it("says the pattern is plain text and that 2xx statuses are refused", () => {
    const text = textOf(html(createElement(EgressSection, { draft: EMPTY_EGRESS, onChange: () => {}, error: "", disabled: false })));
    expect(text).toContain("Plain text, matched as written; not a regular expression.");
    expect(text).toContain("2xx statuses are refused.");
  });

  it("a 2xx status or a status that is not one is stopped before sending; nothing set sends no egress", () => {
    expect(egressProblem({ ...draft, statuses: "403, 200" })).toBe("200 is 2xx: a connection may not treat a successful answer as the firewall's refusal.");
    expect(egressProblem({ ...draft, statuses: "forbidden" })).toBe('"forbidden" is not an HTTP status.');
    expect(egressProblem({ ...draft, headers: [{ name: "bad header", value: "x" }] })).toBe('"bad header" is not an HTTP header name.');
    expect(egressProblem(draft)).toBe("");
    expect(egressFrom(EMPTY_EGRESS)).toBeNull();
    expect(egressFrom(draft)).toEqual({ headers: { "x-team": "security" }, firewall: { status: [403], pattern: "blocked by policy" } });
  });

  it("sends the egress with the proposal and reads the connection back", async () => {
    const asked = stubFetch(() => answer(201, VIEW));
    const c = await proposeWithEgress({ kind: "openai", label: "Internal gateway", base_url: "https://gateway.example.test/v1", auth: "bearer", secret_value: "k", model_names: [] }, egressFrom(draft));
    expect(asked[0].url).toBe("/api/models/connections");
    expect((asked[0].body as { egress: unknown }).egress).toEqual({ headers: { "x-team": "security" }, firewall: { status: [403], pattern: "blocked by policy" } });
    expect(c.id).toBe("conn-9");
  });

  it("a recorded 400 from the save check shows its sentence beside the egress fields, without the client's tail", async () => {
    stubFetch(() => answer(400, RULE_400));
    const e = await proposeWithEgress({ kind: "openai", label: "g", base_url: "https://g.example.test/v1", auth: "none", model_names: [] }, { firewall: { status: [200], pattern: "x" } }).catch((x: unknown) => x);
    const said = egressRefusal(e);
    expect(said).toBe(RULE_400.error);
    const text = textOf(html(createElement(EgressSection, { draft, onChange: () => {}, error: said!, disabled: false })));
    expect(text).toContain(RULE_400.error);
    expect(text).not.toContain("(400 from");
  });
});
