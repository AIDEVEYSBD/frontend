import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { html } from "./harness";
import { ComplianceView } from "@/components/compliance";
import { Opened, type MatrixProps } from "@/components/compliance-matrix";
import { CONTROLS } from "@/lib/guardrails";

/**
 * Compliance (W-security-ui-13, G-observability-15 console half): the auditor reads the ICL, its mapping and the matrix, and
 * gets no enabled control that loads a list or changes the mapping. Rendered with I1's catalogue and an ICL list of the shape
 * lib/api/pending.ts reads; no answer was recorded from a running service.
 */

const me = vi.hoisted(() => ({ permissions: ["view"] as string[] }));
vi.mock("@/lib/use-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/use-session")>()),
  useSession: () => ({ session: { appRoles: me.permissions.includes("configure") ? ["administrator"] : ["auditor"], permissions: me.permissions, email: "auditor@example.test", sub: "auditor" }, loaded: true, failure: null, can: (x: string) => me.permissions.includes(x), signOut: async () => {} }),
}));

const buttonsNamed = (h: string, name: string) => (h.match(/<button\b[^>]*>(?:(?!<\/button>)[\s\S])*<\/button>/g) ?? []).filter((b) => b.replace(/<[^>]+>/g, "").includes(name));
const disabled = (b: string) => b.includes('disabled=""');

const control = CONTROLS[0];
const opened = (p: MatrixProps) => html(createElement(Opened, { c: control, p, byId: new Map((p.list ?? []).map((x) => [x.id, x])) }));
const props = (over: Partial<MatrixProps>): MatrixProps => ({
  rows: [control],
  cols: [],
  counts: new Map(),
  applying: 1,
  list: [
    { id: "ICL-01", title: "Access is reviewed", domain: "Access" },
    { id: "ICL-02", title: "Changes are approved", domain: "Change" },
  ],
  iclSays: "1 of 1",
  mappingOf: (id) => (id === control.id ? ["ICL-01"] : []),
  customOf: () => null,
  savedCustomOf: () => null,
  changed: () => false,
  answeredBy: new Map([["ICL-01", [control.id]]]),
  firedOf: () => undefined,
  open: control.id,
  onOpen: () => {},
  editing: false,
  onEdit: () => {},
  whyNot: "",
  onMapping: () => {},
  onCustom: () => {},
  onUndo: () => {},
  ...over,
});

describe("the auditor on Compliance", () => {
  it("the ICL load opener is disabled with the permission it needs", () => {
    const out = html(createElement(ComplianceView));
    const load = buttonsNamed(out, "Load the");
    expect(load).toHaveLength(1);
    expect(disabled(load[0])).toBe(true);
    expect(load[0]).toContain("Needs the &quot;configure&quot; permission");
  });

  it("the mapping editor's opener is disabled, and so is each mapping Add and Remove", () => {
    const shown = opened(props({}));
    const edit = buttonsNamed(shown, "Edit the mapping and the changes");
    expect(edit).toHaveLength(1);
    expect(disabled(edit[0])).toBe(true);
    const editing = opened(props({ editing: true }));
    const acts = [...buttonsNamed(editing, "Remove"), ...buttonsNamed(editing, "Add")];
    expect(acts.length).toBeGreaterThanOrEqual(2);
    expect(acts.every(disabled)).toBe(true);
  });

  it("a person holding configure gets them enabled", () => {
    me.permissions = ["view", "configure"];
    const editing = opened(props({ editing: true }));
    expect([...buttonsNamed(editing, "Remove"), ...buttonsNamed(editing, "Add")].some(disabled)).toBe(false);
    me.permissions = ["view"];
  });
});
