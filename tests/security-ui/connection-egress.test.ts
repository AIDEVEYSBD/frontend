import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { answer, html, stubFetch, textOf } from "./harness";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ConnectionTermsLine, EgressSection, proposeWithEgress } from "@/components/model-connections";
import { connectionTermsById, connectionTermsOf, termsLine } from "@/lib/connections";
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
    // The only mention of the deployment's fields is the one line that says the deployment sets them.
    expect(textOf(out).replace("Base address, proxy and CA bundle are set by the deployment.", "")).not.toMatch(/base url|base address|proxy|ca file|ca bundle/i);
  });

  it("names the deployment-only fields as set by the deployment (W3-security-ui-A-03)", () => {
    const out = html(createElement(EgressSection, { draft: EMPTY_EGRESS, onChange: () => {}, error: "", disabled: false }));
    expect(textOf(out)).toContain("Base address, proxy and CA bundle are set by the deployment.");
    expect(out).toContain('data-deployment-only="base_url proxy ca_file"');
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

describe("a connection's attestation and a proposal's warning (W3-security-ui-26)", () => {
  // Three proposals recorded from the I2 service (fixtures/i2, record_i2.py): every term attested, one term, none.
  const fx = (name: string) => JSON.parse(readFileSync(join(__dirname, "fixtures", "i2", `${name}.json`), "utf8")) as { request: string; status: number; body: { connection: Record<string, unknown> } };
  const line = (name: string) => textOf(html(createElement(ConnectionTermsLine, { terms: connectionTermsOf(fx(name).body.connection) })));

  it("every attested term is shown with its value", () => {
    const f = fx("connection-attested");
    expect([f.request, f.status]).toEqual(["POST /api/models/connections", 201]);
    expect(line("connection-attested")).toBe("Attested data terms: DPA-2026-114 · retention: 30 days, then deleted · logging: prompts not logged · training opt-out: opted out");
  });

  it("not_attested renders, and the attested term keeps its value", () => {
    expect(line("connection-partial")).toBe("Attested retention: none kept; not attested: data terms, logging, training opt-out");
    expect(line("connection-bare")).toBe("not attested: data terms, retention, logging, training opt-out");
  });

  it("a term the answer leaves out reads not stated, never attested", () => {
    const t = connectionTermsOf({ id: "c", attestation: { retention: "none kept" } });
    expect(termsLine(t)).toBe("Attested retention: none kept; not stated: data terms, logging, training opt-out");
  });

  it("a proposal's warning renders beside its terms, and the list reads each row's terms by id", () => {
    // The recorded proposals carry warning null (the I2 deployment had a second approver); the field as api/catalogue.md names it.
    const warned = { ...fx("connection-bare").body.connection, warning: "nobody but you can approve this connection now" };
    const h = html(createElement(ConnectionTermsLine, { terms: connectionTermsOf(warned) }));
    expect(textOf(h)).toContain("nobody but you can approve this connection now");
    expect(h).toContain("data-warning");
    const byId = connectionTermsById(fx("connections").body);
    expect(Object.keys(byId).length).toBeGreaterThan(0);
  });
});
