import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { html } from "./harness";
import { ClearanceView, type Model } from "@/components/model-clearance";
import { ConnectionActions, ModelConnections } from "@/components/model-connections";
import type { Connection } from "@/lib/api/connections";

/**
 * Configuration › Models (W-security-ui-44, QJ-F7): this team's components on the tab offer a viewer no enabled write
 * field. The clearance checkboxes, fallback picks and buttons, the connections' header actions and each connection's
 * actions are disabled for a person without configure, and enabled for one with it.
 */

const me = vi.hoisted(() => ({ permissions: ["view"] as string[] }));
vi.mock("@/lib/use-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/use-session")>()),
  useSession: () => ({ session: { appRoles: me.permissions.includes("configure") ? ["administrator"] : ["auditor"], permissions: me.permissions, email: "viewer@example.test", sub: "viewer" }, loaded: true, failure: null, can: (x: string) => me.permissions.includes(x), signOut: async () => {} }),
}));

afterEach(() => {
  me.permissions = ["view"];
});

const models: Model[] = [
  { id: "model-a", label: "Model A", cleared_for: ["public", "internal"], fallbacks: ["model-b", "model-c"] },
  { id: "model-b", label: "Model B", cleared_for: ["public"], fallbacks: [] },
  { id: "model-c", label: "Model C", cleared_for: ["public", "internal", "confidential"], fallbacks: [] },
];

const clearance = () => html(createElement(ClearanceView, { draft: models, dirty: true, busy: false, said: null, onDiscard: () => {}, onSave: () => {}, edit: () => {} }));

/** Each checkbox tag (a `<button role="checkbox">`), `<button>` tag and its text, in render order. */
const checkboxes = (h: string) => [...h.matchAll(/<button[^>]*role="checkbox"[^>]*>/g)].map((m) => m[0]);
const buttons = (h: string) => [...h.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].map((m) => ({ tag: m[1], text: m[2].replace(/<[^>]+>/g, "").trim() }));

const conn = (over: Partial<Connection>): Connection => ({
  id: "conn-1",
  kind: "openai",
  label: "Gateway one",
  source: "console",
  state: "active",
  project: null,
  location: null,
  publishers: [],
  base_url: "https://gateway.example.test/v1",
  auth: "bearer",
  secret: "gateway-one-key",
  model_names: [],
  proposed_by: "someone-else@example.test",
  proposed_at: null,
  approved_by: null,
  approved_at: null,
  removal_proposed_by: null,
  removal_proposed_at: null,
  rejected_by: null,
  reason: null,
  ...over,
});

const actions = (c: Connection) => html(createElement(ConnectionActions, { c, mine: false, busy: false, onOpen: () => {}, onApprove: () => {} }));

describe("Models tab for a viewer", () => {
  it("disables every clearance checkbox, fallback pick and button, and says which permission they need", () => {
    const h = clearance();
    const boxes = checkboxes(h);
    expect(boxes.length).toBeGreaterThanOrEqual(models.length * 2);
    for (const b of boxes) expect(b).toMatch(/\bdisabled=""/);
    const picks = buttons(h).filter((b) => /add a fallback/.test(b.text));
    expect(picks.length).toBeGreaterThan(0);
    for (const p of picks) expect(p.tag).toMatch(/\bdisabled=""/);
    const writes = buttons(h).filter((b) => ["Save clearances and fallbacks", "Earlier", "Remove"].includes(b.text));
    expect(writes.map((b) => b.text).sort()).toEqual(["Earlier", "Remove", "Remove", "Save clearances and fallbacks"]);
    for (const w of writes) {
      expect(w.tag).toMatch(/\bdisabled=""/);
      expect(w.tag).toContain("Needs the &quot;configure&quot; permission.");
    }
  });

  it("leaves the clearance fields open for a person with configure", () => {
    me.permissions = ["view", "configure"];
    const h = clearance();
    // A model's last ticked class stays locked for everyone; the others open.
    const open = checkboxes(h).filter((b) => !/\bdisabled=""/.test(b));
    expect(open.length).toBeGreaterThan(0);
    const picks = buttons(h).filter((b) => /add a fallback/.test(b.text));
    for (const p of picks) expect(p.tag).not.toMatch(/\bdisabled=""/);
    for (const w of buttons(h).filter((b) => ["Save clearances and fallbacks", "Earlier", "Remove"].includes(b.text))) expect(w.tag).not.toMatch(/\bdisabled=""/);
  });

  it("disables the connections' header actions for a viewer", () => {
    const h = html(createElement(ModelConnections, {}));
    const head = buttons(h).filter((b) => ["Add connection", "Add a model by name", "Check access"].includes(b.text));
    expect(head.map((b) => b.text)).toEqual(["Add connection", "Add a model by name", "Check access"]);
    for (const b of head) {
      expect(b.tag).toMatch(/\bdisabled=""/);
      expect(b.tag).toContain("Needs the &quot;configure&quot; permission.");
    }
  });

  it("disables each connection's actions for a viewer, whatever its state", () => {
    const shown = [conn({ state: "active" }), conn({ state: "proposed" }), conn({ state: "removal_proposed", removal_proposed_by: "someone-else@example.test" })].flatMap((c) => buttons(actions(c)));
    expect(shown.map((b) => b.text)).toEqual(["Check", "Remove", "Check", "Approve", "Reject", "Check", "Approve removal", "Reject"]);
    for (const b of shown) {
      expect(b.tag).toMatch(/\bdisabled=""/);
      expect(b.tag).toContain("Needs the &quot;configure&quot; permission.");
    }
  });

  it("opens each connection's actions for a person with configure", () => {
    me.permissions = ["view", "configure"];
    const shown = [conn({ state: "active" }), conn({ state: "proposed" })].flatMap((c) => buttons(actions(c)));
    expect(shown.map((b) => b.text)).toEqual(["Check", "Remove", "Check", "Approve", "Reject"]);
    for (const b of shown) expect(b.tag).not.toMatch(/\bdisabled=""/);
  });
});
