import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { StopAnswerView, runsWith, stopAnswerOf } from "@/components/security/stop-outcomes";
import { fleetResultOf, killSwitchOutcome, killSwitchPartial } from "@/components/stop-form";
import { buttonsOf, textOf } from "./harness";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/** The kill-all confirmation on /control: the shell's DrillModal, with a solid red confirm. */

// DrillModal renders client-side only (a portal); stand it in with its title and body so the server render shows them.
vi.mock("@/components/drill", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/drill")>()),
  DrillModal: ({ title, children }: { title: ReactNode; children: ReactNode }) => createElement("section", { "data-drill-modal": "" }, createElement("h2", null, title), children),
}));
vi.mock("@/lib/use-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/use-session")>()),
  useSession: () => ({ session: { appRoles: ["administrator"], permissions: ["view", "run", "configure"] }, loaded: true, failure: null, can: () => true, signOut: async () => {} }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), usePathname: () => "/control", useSearchParams: () => new URLSearchParams() }));

describe("kill all runs", () => {
  it("the kill-all confirmation is a DrillModal whose confirm button is solid red", async () => {
    const { StopForm, StopFooter } = await import("@/components/stop-form");
    const form = renderToStaticMarkup(createElement(StopForm, { initial: "all", agents: [], names: (id: string) => id, lockdown: null, onClose: () => {}, onDone: () => {} }));
    expect(form).toMatch(/^<section data-drill-modal="">/);
    expect(form).toContain("Stop, pause or resume");
    expect(form).not.toContain('className="fixed inset-0');

    const review = renderToStaticMarkup(
      createElement(StopFooter, { step: "review", confirmLabel: "Stop every run", releases: false, permission: "run", busy: false, blocked: false, onClose: () => {}, onBack: () => {}, onReview: () => {}, onConfirm: () => {} }),
    );
    const confirm = review.match(/<button[^>]*>(?:(?!<\/button>)[\s\S])*Stop every run(?:(?!<\/button>)[\s\S])*<\/button>/)?.[0] ?? "";
    expect(confirm).toBeTruthy();
    // Button tone "err", variant "solid": the solid red fill (components/ui.tsx), never an outline or a transparent one.
    expect(confirm).toMatch(/bg-err\b/);
    const cancel = review.match(/<button[^>]*>(?:(?!<\/button>)[\s\S])*Cancel(?:(?!<\/button>)[\s\S])*<\/button>/)?.[0] ?? "";
    // Cancel is secondary, never red (the design system's rule, components/ui.tsx).
    expect(cancel).toBeTruthy();
    expect(cancel).not.toMatch(/bg-err\b/);
  });
});

describe("fleet, kill-all and kill-switch answers, run by run (W3-security-ui-22)", () => {
  // Answers recorded from the I2 service (fixtures/i2, record_i2.py): partial 503s, then the 200s of sending again.
  const fx = (name: string) => JSON.parse(readFileSync(join(__dirname, "fixtures", "i2", `${name}.json`), "utf8")) as { request: string; status: number; body: Record<string, unknown> };
  const runHref = (id: string) => `/runs?id=${id}`;

  for (const [name, request] of [["kill-all-0", "POST /api/runs/kill-all"], ["fleet-pause-0", "POST /api/fleet"], ["kill-switch-0", "POST /api/lockdown"]] as const) {
    it(`a partial 503 of ${request} shows each run's outcome, the audit id and Send again`, () => {
      const f = fx(name);
      expect([f.request, f.status]).toEqual([request, 503]);
      const a = stopAnswerOf(f.status, f.body)!;
      expect(a.partial).toBe(true);
      expect(a.auditId).toBe(f.body.audit_id);
      expect(Object.keys(a.outcomes).sort()).toEqual(Object.keys(f.body.outcomes as object).sort());
      const h = renderToStaticMarkup(createElement(StopAnswerView, { answer: a, runHref, onSendAgain: () => {} }));
      const text = textOf(h);
      expect(text).toContain(`audit event #${f.body.audit_id}`);
      expect(text).toContain("Not every run was stopped");
      expect(text).toContain(String(f.body.error));
      for (const [run, outcome] of Object.entries(f.body.outcomes as Record<string, string>)) expect(h).toMatch(new RegExp(`data-outcome="${outcome}"[^]*?${run}`));
      expect((h.match(/data-outcome="left"/g) ?? []).length).toBe(runsWith(a, "left").length);
      expect(buttonsOf(h).map((b) => b.text)).toContain("Send again");
    });
  }

  it("sending again answers 200 with every run's outcome and no Send again", () => {
    for (const name of ["kill-all-3", "fleet-pause-1", "kill-switch-1"]) {
      const f = fx(name);
      expect(f.status, name).toBe(200);
      const a = stopAnswerOf(f.status, f.body)!;
      expect(a.partial).toBe(false);
      expect(runsWith(a, "left")).toEqual([]);
      const h = renderToStaticMarkup(createElement(StopAnswerView, { answer: a, runHref, onSendAgain: () => {} }));
      expect(buttonsOf(h).map((b) => b.text)).not.toContain("Send again");
      expect(textOf(h)).toContain(`audit event #${f.body.audit_id}`);
    }
  });

  it("the kill switch sent over a standing lockdown answers 200, and nothing in the console expects a 409 there; a plain lockdown over one is the 409", () => {
    const over = fx("kill-switch-over-lockdown");
    expect([over.request, over.status, over.body.on]).toEqual(["POST /api/lockdown", 200, true]);
    expect(stopAnswerOf(over.status, over.body)!.partial).toBe(false);
    expect(fx("lockdown-plain-over-lockdown").status).toBe(409);
    const src = readFileSync(join(__dirname, "..", "..", "components", "stop-form.tsx"), "utf8");
    expect(src).toMatch(/sendJson\("POST", "\/api\/lockdown", \{ on: true, kill: true, reason: text \}/);
    expect(src).toMatch(/killswitch: lockOff,/); // offered over a standing lockdown
    expect(src).not.toMatch(/status === 409/);
  });

  it("a fleet answer, 200 or partial 503, keeps its runs, pauses and audit id (the form reads POST /api/fleet through shell's sendJson)", () => {
    const ok = fx("fleet-pause-1");
    const r = fleetResultOf("pause", ["stop-agent"], "drill", ok.body);
    expect(r.audit_id).toBe(ok.body.audit_id);
    expect(Object.keys(r.paused).length).toBeGreaterThan(0);
    const part = fleetResultOf("pause", ["stop-agent"], "drill", fx("fleet-pause-0").body);
    expect(part.killed).toEqual(fx("fleet-pause-0").body.killed);
    const src = readFileSync(join(__dirname, "..", "..", "components", "stop-form.tsx"), "utf8");
    expect(src).toMatch(/sendJson\("POST", "\/api\/fleet", \{ action, agents, reason: text \}/);
  });

  it("the form reads the service's outcomes instead of inferring who was not reached from the review list", () => {
    const src = readFileSync(join(__dirname, "..", "..", "components", "stop-form.tsx"), "utf8");
    expect(src).toMatch(/outcome\.scope !== "lockdown" && !outcome\.answer \? listed\.filter/);
    expect(src).toMatch(/<StopAnswerView answer=\{outcome\.answer\}[^>]*onSendAgain=/);
    expect(stopAnswerOf(200, { message: "no lists" })).toBeNull();
  });
});

describe("a kill switch 503 that locked nothing down is a refusal (W3-security-ui-V1-01)", () => {
  const fx = (name: string) => JSON.parse(readFileSync(join(__dirname, "fixtures", "i2", `${name}.json`), "utf8")) as { request: string; status: number; body: Record<string, unknown> };
  // The service's own busy answer (agentfactory/api/app.py _busy_answer, non-gateway door): a bounded wait ran out, possibly
  // before the lockdown was written. A front proxy or a draining replica answers 503 with no Saros body at all.
  const busy = { error: "the database is busy; try again in 2 s", code: "service_busy", control: "database_capacity", retry_after_s: 2 };

  it("a 503 with neither outcomes nor the lockdown's state is not taken as a partial stop", () => {
    expect(killSwitchPartial(busy)).toBe(false);
    expect(killSwitchPartial("<html>503 Service Unavailable</html>")).toBe(false);
    expect(killSwitchPartial(null)).toBe(false);
    expect(killSwitchPartial({ error: "upstream connect error" })).toBe(false);
  });

  it("the recorded partial 503 is a partial stop, and reads locked down with each run's outcome", () => {
    const f = fx("kill-switch-0");
    expect([f.request, f.status]).toEqual(["POST /api/lockdown", 503]);
    expect(killSwitchPartial(f.body)).toBe(true);
    const o = killSwitchOutcome(503, f.body, null, "drill");
    expect(o.scope).toBe("lockdown");
    if (o.scope !== "lockdown") return;
    expect(o.state.on).toBe(true);
    expect(o.state.audit_id).toBe(f.body.audit_id);
    expect(o.answer?.partial).toBe(true);
  });

  it("only the service's partial shape is a partial stop: outcomes AND the lockdown on (W3-security-ui-V2-06)", () => {
    // I2 api/routes/lockdown.py: the 503 is the stop's outcome with the lockdown state added (`partial.more = dict(state)`, on: true).
    const f = fx("kill-switch-0");
    const { outcomes: _o, killed: _k, already: _a, ended: _e, busy: _b, failed: _f, left: _l, ...state } = f.body;
    const { on: _on, reason: _r, by: _by, at: _at, controls: _c, audit_id: _id, ...outcome } = f.body;
    expect(f.body.on).toBe(true);
    expect(killSwitchPartial(state)).toBe(false); // the lockdown's state alone: no stop outcome, never sent by the service
    expect(killSwitchPartial(outcome)).toBe(false); // the stop's outcome alone: nothing says the lockdown is on
    expect(killSwitchPartial({ outcomes: {} })).toBe(false); // verify-2 N1: read "locked down" before
    expect(killSwitchPartial({ ...f.body, on: false })).toBe(false); // verify-2 N1: read "the lockdown is lifted" before
    expect(killSwitchPartial({ ...f.body, on: "true" })).toBe(false);
  });

  it("the form throws any other 503 as the refusal it is", () => {
    const src = readFileSync(join(__dirname, "..", "..", "components", "stop-form.tsx"), "utf8");
    expect(src).toMatch(/if \(!\(e instanceof ApiError\) \|\| e\.status !== 503 \|\| !killSwitchPartial\(e\.body\)\) throw e;/);
    expect(src).toMatch(/o = killSwitchOutcome\(status, body, lockdown, text\);/);
  });
});
