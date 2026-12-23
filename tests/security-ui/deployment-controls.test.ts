import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { DeploymentControlsView, controlsReadOf, saveControls } from "@/components/deployment-controls";
import { SentForApprovalFacts, SentForApprovalLine } from "@/components/security/sent-for-approval";
import { WAVE2_CONTROLS, sentForApprovalOf } from "@/lib/api/security-ui";
import { answer, html, stubFetch, textOf } from "./harness";

/** Configuration › Deployment › Controls: every control of contracts/16 §2 with its switch, deployment defaults, 202s and viewers. */

const me = vi.hoisted(() => ({ permissions: ["view", "configure"] as string[] }));
vi.mock("@/lib/use-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/use-session")>()),
  useSession: () => ({ session: { appRoles: me.permissions.includes("configure") ? ["administrator"] : ["auditor"], permissions: me.permissions }, loaded: true, failure: null, can: (x: string) => me.permissions.includes(x), signOut: async () => {} }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  me.permissions = ["view", "configure"];
});

const choice = (key: string, label: string, options: string[], value: string, source: "code" | "deployment" | "stored", deployment_default: string | null = null) => ({
  key,
  label,
  about: "",
  kind: "choice",
  options: options.map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) })),
  min: null,
  max: null,
  unit: "",
  default: options[0],
  deployment_default,
  source,
  value,
});

/** GET /api/controls/settings in the shape screening's controls.view() gives it (source and deployment_default per row). */
const RECORDED = {
  controls: [
    choice("write_tools", "Tools rated write", WAVE2_CONTROLS.write_tools, "refuse", "deployment", "refuse"),
    choice("gate_admin_override", "Admins answering gates", WAVE2_CONTROLS.gate_admin_override, "allowed", "code"),
    choice("guardian_judge", "Guardian judge", WAVE2_CONTROLS.guardian_judge, "off", "code"),
    choice("model_admission_probe", "Model admission probe", WAVE2_CONTROLS.model_admission_probe, "off", "code"),
    choice("application_approval", "Application approval", WAVE2_CONTROLS.application_approval, "enforce", "stored"),
    choice("second_person_admin", "Second person for admin changes", WAVE2_CONTROLS.second_person_admin, "on", "deployment", "on"),
    { key: "model_call_tries", label: "Model call tries", about: "", kind: "number", options: null, min: 1, max: 5, unit: "tries", default: 2, deployment_default: null, source: "code", value: 2 },
  ],
  updated_at: null,
  updated_by: "",
  second_person_admin: true,
};

const view = () => {
  const r = controlsReadOf(RECORDED, "GET");
  const noop = () => {};
  return html(
    createElement(DeploymentControlsView, {
      answer: r.answer,
      sources: r.sources,
      unread: "",
      draft: {},
      setDraft: noop,
      busy: false,
      setBusy: noop,
      error: "",
      setError: noop,
      refused: "",
      setRefused: noop,
      saved: false,
      setSaved: noop,
      sent: null,
      setSent: noop,
      setAnswer: noop,
      setSources: noop,
    }),
  );
};

describe("the changes that take two admins", () => {
  it("have their own panel, and neither they nor a setting they replaced is among the other controls", () => {
    const two = (key: string, label: string, value: string) => ({ ...choice(key, label, ["two", "one"], value, "code"), second_admin: true });
    const r = controlsReadOf({ controls: [two("two_go_live", "An agent or app goes live", "two"), two("two_lockdown", "A lockdown is lifted", "one"), { ...choice("second_person", "Second admin approves", ["on", "off"], "on", "code"), replaced: true }, choice("record_masking", "Redact run records", ["on", "off"], "on", "code")] }, "GET");
    const noop = () => {};
    const drawn = (rows: "two" | "rest") => textOf(html(createElement(DeploymentControlsView, { rows, answer: r.answer, sources: r.sources, unread: "", draft: {}, setDraft: noop, busy: false, setBusy: noop, error: "", setError: noop, refused: "", setRefused: noop, saved: false, setSaved: noop, sent: null, setSent: noop, setAnswer: noop, setSources: noop })));
    expect(drawn("two")).toMatch(/An agent or app goes live.*A lockdown is lifted/);
    expect(drawn("two")).not.toContain("Redact run records");
    expect(drawn("rest")).toContain("Redact run records");
    expect(drawn("rest")).not.toMatch(/goes live|lockdown is lifted|Second admin approves/);
  });
});

describe("deployment controls", () => {
  it("the six new controls render with their choices", () => {
    const out = view();
    for (const [key, options] of Object.entries(WAVE2_CONTROLS)) {
      const group = out.match(new RegExp(`<span role="radiogroup" aria-label="[^"]*"[^>]*>(?:(?!</span>)[\\s\\S])*`, "g"))?.find((g) => options.every((o) => g.includes(`>${o[0].toUpperCase() + o.slice(1)}<`)));
      expect(group, key).toBeTruthy();
    }
    expect(out.match(/role="radiogroup"/g)).toHaveLength(6);
  });

  it("a deployment default is marked", () => {
    const out = view();
    expect(out).toContain('data-deployment-default="write_tools"');
    expect(out).toContain('data-deployment-default="second_person_admin"');
    expect(out).not.toContain('data-deployment-default="application_approval"');
    expect(out.match(/data-deployment-default=/g)).toHaveLength(2);
  });

  it("a loosening 202 shows \"sent for approval\"", async () => {
    const asked = stubFetch(() =>
      answer(202, {
        ...RECORDED,
        change: { id: "pc-41", state: "proposed", target: { kind: "control", id: "deployment" }, proposed: { write_tools: "allow" } },
        waiting: ["write_tools"],
        said: "Sent for approval: a second person must approve loosening write_tools",
      }),
    );
    const out = await saveControls({ write_tools: "allow" });
    expect(asked).toEqual([{ url: "/api/controls/settings", method: "POST", body: { write_tools: "allow" } }]);
    expect(out.sent).toEqual({ id: "pc-41", target: "control deployment", state: "proposed", waiting: ["write_tools"], said: "Sent for approval: a second person must approve loosening write_tools" });
    const line = textOf(html(createElement(SentForApprovalLine, { sent: out.sent!, what: "Loosening a control" })));
    expect(line).toBe("Sent for approval Loosening a control waits for a second person: write_tools. Open the request");
  });

  it("a tightening that answers 200 is applied, never \"sent for approval\"", async () => {
    stubFetch(() => answer(200, RECORDED));
    const out = await saveControls({ write_tools: "refuse" });
    expect(out.sent).toBeNull();
    expect(out.applied.answer.controls).toHaveLength(7);
  });

  it("the viewer's fields are disabled", () => {
    me.permissions = ["view"];
    const out = view();
    const radios = out.match(/<button[^>]*role="radio"[^>]*>/g) ?? [];
    expect(radios.length).toBe(12);
    expect(radios.every((b) => b.includes('disabled=""') && b.includes("Needs the &quot;configure&quot; permission"))).toBe(true);
    const inputs = out.match(/<input[^>]*>/g) ?? [];
    expect(inputs.length).toBeGreaterThan(0);
    expect(inputs.every((i) => i.includes('disabled=""'))).toBe(true);
    me.permissions = ["view", "configure"];
    expect((view().match(/<button[^>]*role="radio"[^>]*>/g) ?? []).some((b) => b.includes('disabled=""'))).toBe(false);
  });
});

describe("sent for approval", () => {
  it("a 202 answer shows \"sent for approval\", and the drill modal opens the request", () => {
    const sent = sentForApprovalOf({ change: { id: "pc-9", state: "proposed", target: { kind: "catalogue_route", id: "r-4" } } })!;
    const line = html(createElement(SentForApprovalLine, { sent, what: "The routing rule" }));
    expect(textOf(line)).toContain("Sent for approval The routing rule waits for a second person.");
    // The opener is a link to the inbox that a plain click turns into the modal (DrillButton); the modal's body is the request.
    expect(line).toMatch(/<a[^>]*href="\/approvals"[^>]*>[\s\S]*Open the request/);
    expect(textOf(html(createElement(SentForApprovalFacts, { sent })))).toBe("Request pc-9 Target catalogue_route r-4 State proposed");
  });

  it("an answer without a change is not a request", () => {
    expect(sentForApprovalOf({ controls: [] })).toBeNull();
    expect(sentForApprovalOf({ change: "pc-3" })).toMatchObject({ id: "pc-3", target: "" });
  });
});
