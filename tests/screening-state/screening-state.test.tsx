import { describe, expect, it, vi } from "vitest";
import { createElement, useContext, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { childSafetyWords, screeningDownWords, screeningStateOf } from "@/lib/screening-state";

const held = vi.hoisted(() => ({ status: "ready", data: null as unknown }));
const asked = vi.hoisted(() => new Set<string>());
vi.mock("@/components/screener-health", async (original) => {
  const real = await original<typeof import("@/components/screener-health")>();
  return { ...real, useScreenerHealth: () => (asked.add(useContext(real.ScreenedWorkload)), held) };
});
import { ScreenerHealthLine } from "@/components/screener-health";
import { ScreeningCard } from "@/components/security/screening-modes";
import { WorkloadControlsList } from "@/components/security/workload-controls";
import { ModeChoice } from "@/components/apps/rule-mode";
import { ChildSafetyLine, ChildSafetyMissing } from "@/components/screening-state";
import { EvidencePackView } from "@/components/evidence";
import { evidencePackOf } from "@/lib/api/assurance";
import { clockOf } from "@/components/kit/format";
import { CHECKING, stillChecking } from "@/lib/use-again";

const text = (e: ReactElement) => renderToStaticMarkup(e).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const say = (status: string, data: unknown) => Object.assign(held, { status, data });
const UP = { ok: true, implementation: "model_armor", fail_closed: true, detail: { child_safety: true } };
const DOWN = { ok: false, implementation: "model_armor", fail_closed: true };
const OFF = { ...DOWN, detail: { not_set_up: true, detail: "Content screening is not configured in this environment." } };
const screens = () => [
  text(createElement(ScreeningCard, { w: { mode: "monitor", modes: {} } })),
  text(createElement(WorkloadControlsList, { controls: [{ key: "screening_mode", label: "Screening mode", value: "monitor", source: null }, { key: "screening_modes.child_safety", label: "Screening mode: Child safety", value: "enforce", source: null }] })),
  text(createElement(ModeChoice, { app: "", value: "", onChange: () => {} })),
];

/** The line above the watch, over the same answer; the module's own hook is replaced through the resource it reads. */
vi.mock("@/components/shell/resource", async (original) => ({ ...(await original<typeof import("@/components/shell/resource")>()), useResource: () => held }));

describe("screening is said as it is in this environment", () => {
  it("claims nothing before the check answers, or when it cannot be read", () => {
    for (const status of ["loading", "error", "unavailable"]) {
      say(status, null);
      for (const s of screens()) expect(s).not.toMatch(/always blocks|always enforce|Child safety Enforce/);
    }
    expect(childSafetyWords(screeningStateOf("error", null))).toContain("Not verified in this environment");
  });

  it("answering with a child-safety check: today's words", () => {
    say("ready", UP);
    const [card, controls, choice] = screens();
    expect(card).toContain("Child safety Enforce always enforce");
    expect(controls).toContain("Screening mode: Child safety Enforce");
    expect(choice).toContain("Child safety always blocks");
    for (const s of [card, controls, choice]) expect(s).not.toContain("not working");
  });

  it("not answering: not working, unscreened, child safety not checked", () => {
    say("ready", DOWN);
    for (const s of screens()) {
      expect(s).toContain("Screening: not working in this environment.");
      expect(s).toMatch(/[Cc]alls go through and aren(&#x27;|')t screened/);
      expect(s).toMatch(/Child safety: not checked in this environment|Child safety Not checked/);
      expect(s).not.toMatch(/always blocks|always enforce|Child safety Enforce/);
    }
  });

  it("none set up: the service's one neutral sentence, never 'not working', and child safety never shown as checked", () => {
    say("ready", OFF);
    for (const s of screens()) {
      expect(s).toContain("Content screening is not configured in this environment.");
      expect(s).not.toMatch(/not working|always blocks|always enforce|Child safety Enforce/);
      expect(s).toMatch(/Child safety: not checked in this environment|Child safety Not checked/);
    }
    const off = screeningStateOf("ready", OFF);
    expect(screeningDownWords(off, "monitor")).toBe("Content screening is not configured in this environment.");
    expect(screeningDownWords(off, "enforce")).toContain("are refused");
    const line = text(createElement(ScreenerHealthLine));
    expect(line).toContain("Content screening is not configured in this environment.");
    expect(line).not.toMatch(/Not answering|outage/);
    say("ready", DOWN);
    expect(text(createElement(ScreenerHealthLine))).toContain("Not working in this environment");
  });

  it("while texts are not sent after an outage: never 'Answering', and it says which half, since when and for which copy", () => {
    const since = "2026-12-23T18:02:11Z";
    const half = { ...UP, ok: false, detail: { child_safety: true, detail: "x", paused: [{ check: "replies", what: "replies and tool calls", since }] } };
    say("ready", half);
    const line = text(createElement(ScreenerHealthLine));
    expect(line).toContain("Checks paused after an outage");
    expect(line).toContain(`Not checked now: replies and tool calls (since ${clockOf(since)}).`);
    expect(line).toContain("from the copy of Saros that answered");
    expect(line).not.toMatch(/Answering|Not answering|prompts/);
    for (const s of screens()) {
      expect(s).toContain("paused after an outage for replies and tool calls");
      expect(s).not.toMatch(/not working|always blocks|always enforce/);
    }
    // Even over an answer that still says ok: what is not sent decides.
    say("ready", { ...half, ok: true, detail: { ...half.detail, paused: [{ what: "prompts and tool results", since }, { what: "replies and tool calls", since }] } });
    const both = text(createElement(ScreenerHealthLine));
    expect(both).not.toContain("Answering");
    expect(both).toMatch(/prompts and tool results .*replies and tool calls/);
    say("ready", UP);
    expect(text(createElement(ScreenerHealthLine))).toMatch(/Answering.*from the copy of Saros that answered/);
    say("ready", { ok: true, implementation: "platform", detail: {} });
    expect(text(createElement(ScreenerHealthLine))).not.toMatch(/copy of Saros|paused/);
  });

  it("an app on Enforce is refused, not let through, unless the deployment lets an outage pass", () => {
    const down = screeningStateOf("ready", DOWN);
    expect(screeningDownWords(down, "enforce")).toContain("are refused");
    expect(screeningDownWords(down, "enforce")).not.toContain("go through");
    expect(screeningDownWords(screeningStateOf("ready", { ...DOWN, fail_closed: false }), "enforce")).toContain("go through and aren't screened");
  });

  it("Saros's own screener has no child-safety check", () => {
    expect(childSafetyWords(screeningStateOf("ready", { ok: true, implementation: "platform" }))).toBe("Child safety: not checked in this environment.");
  });

  it("answering with a template that has no child-safety filter: not checked, on every screen", () => {
    say("ready", { ...UP, detail: { child_safety: false } });
    for (const s of screens()) {
      expect(s).toMatch(/Child safety: not checked in this environment|Child safety Not checked/);
      expect(s).not.toMatch(/always blocks|always enforce|Child safety Enforce|not working/);
    }
    expect(childSafetyWords(screeningStateOf("ready", { ok: true, implementation: "model_armor" }))).toContain("Not verified");
  });

  it("a screen about every app does not speak for an app with its own template, and the health line says when the filter is missing", () => {
    say("ready", UP);
    expect(text(createElement(ChildSafetyLine, { every: true }))).toContain("For an app with its own Model Armor template, see that app.");
    expect(text(createElement(ScreenerHealthLine))).not.toContain("not checked");
    say("ready", { ...UP, detail: { child_safety: false, child_safety_detail: "The Model Armor template has no child-safety filter, so child safety is not checked." } });
    expect(text(createElement(ScreenerHealthLine))).toContain("child safety is not checked");
    expect(text(createElement(ScreenerHealthLine))).toContain("Child safety is not in the template");
    expect(text(createElement(ScreenerHealthLine))).not.toContain("Answering");
    say("ready", { ...UP, detail: { child_safety: false, own_template: true } });
    expect(text(createElement(ScreeningCard, { w: { mode: "monitor", modes: {} } }))).toContain("Not checked for this app");
  });

  it("a service that does not say whether child safety is checked: not verified, never not checked", () => {
    say("ready", { ok: true, implementation: "model_armor" });
    for (const s of screens()) {
      expect(s).toMatch(/not verified/i);
      expect(s).not.toMatch(/not checked|always enforce|Child safety always blocks, in/i);
    }
  });

  it("a check that has not ended: checking, and nothing claimed", () => {
    say("ready", { ok: null, implementation: "model_armor", fail_closed: true, detail: { checking: true, detail: CHECKING } });
    for (const s of screens()) {
      expect(s).toContain("Screening: checking whether it works.");
      expect(s).not.toMatch(/always blocks|always enforce|not checked|not verified|not working/i);
    }
  });

  it("the last known answer stands with its time while it is checked again", () => {
    say("ready", { ...DOWN, detail: { checking: true, checked_at: "2026-12-23T10:04:00Z" } });
    for (const s of screens()) expect(s).toMatch(/Screening: not working in this environment\..* Checked at \d\d:\d\d:\d\d\./);
  });

  it("a good answer that is being checked again says so, with its time", () => {
    say("ready", { ...UP, detail: { child_safety: true, checking: true, checked_at: "2026-12-23T10:04:00Z" } });
    for (const s of screens()) expect(s).toMatch(/It is being checked again\. Checked at \d\d:\d\d:\d\d\./);
  });

  it("the choice of mode reads the screener of the app it is for, wherever it is drawn", () => {
    say("ready", UP);
    asked.clear();
    text(createElement(ModeChoice, { app: "app-9", value: "", onChange: () => {} }));
    expect([...asked]).toEqual(["app-9"]);
  });

  it("an app whose own template has no child-safety filter is warned about on its page", () => {
    const line = () => text(createElement(ChildSafetyMissing));
    say("ready", { ...UP, detail: { child_safety: false, own_template: true } });
    expect(line()).toContain("Child safety: not checked for this app. Its own Model Armor template has no child-safety filter.");
    say("ready", { ...UP, detail: { child_safety: true, own_template: true } });
    expect(line()).toBe("");
  });

  it("the evidence pack prints what the service says of child safety, and why a control is not fully enforced", () => {
    const said = "Child safety: not checked for app-9. The app's own Model Armor template has no child-safety filter.";
    const pack = evidencePackOf({ controls: [{ id: "AF-DP-04", title: "Content screening", statement: "Screened." }], policy: { platform: [{ control: "AF-DP-04", state: "partly", why: "carried out for some", child_safety: { checked: false, said } }] } });
    const drawn = renderToStaticMarkup(createElement(EvidencePackView, { pack })).replace(/&#x27;/g, "'");
    expect(drawn).toContain(said);
    expect(drawn).toContain("carried out for some");
  });

  it("an answer is read again while the check's words stand in it", () => {
    expect(stillChecking({ policy: { platform: [{ why: `x; ${CHECKING}` }] } })).toBe(true);
    expect(stillChecking({ why: "it answers (checked at 2026-12-23T10:04:00Z)" })).toBe(false);
    expect(stillChecking(null)).toBe(false);
  });
});
