import { afterEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * W-shell-23 (the gateAccess clause) and W-shell-V2-03 (verify-2 N3): the in-chat gate card takes who may answer a gate
 * from the service (`GET /api/inbox?kind=run_gate`: `can_answer`, `why_not`, `nobody_can_answer`), never from the
 * console's own reading of roles. A platform admin under RW-02 `gate_admin_override=refused` gets the buttons off with
 * the service's sentence, not an Approve the service then refuses.
 */

const who = vi.hoisted(() => ({ roles: ["admin"], permissions: ["view", "approve", "configure", "run"] }));
vi.mock("@/lib/use-session", () => ({
  useSession: () => ({ session: { roles: who.roles, appRoles: who.roles, groups: [], permissions: who.permissions }, loaded: true, failure: null, can: () => true, signOut: async () => {} }),
}));

const { GateAnswer } = await import("@/components/assistant-cards");
const { gateAnswerAccess, gateReadingsOf, loadCard, readGateReadings } = await import("@/lib/assistant-cards");
const { inboxOf } = await import("@/lib/api/l5");

const ROOT = join(__dirname, "..");
const GATE = inboxOf({ pending: [{ run: "run-1", agent: "triage", node: "review", shape: "decision", approvers: ["triage:reviewer"] }] }).pending[0];
const REFUSED = "a platform admin may not answer a gate whose approvers name a workload role (gate_admin_override is refused)";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "x-request-id": "rq" } });

afterEach(() => vi.unstubAllGlobals());

/** Each <button>'s text and whether it is off (disabled, or aria-disabled with its reason). */
function buttons(html: string): { text: string; off: boolean }[] {
  return [...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].map((m) => ({
    text: m[2].replace(/<[^>]+>/g, "").trim(),
    off: /\sdisabled=""/.test(m[1]) || /aria-disabled="true"/.test(m[1]),
  }));
}

describe("the in-chat gate card asks the service who may answer (W-shell-23, W-shell-V2-03)", () => {
  it("a platform admin the service refuses (gate_admin_override=refused) sees Approve and Refuse off, with the service's sentence", () => {
    const readings = { state: "ok" as const, byRun: { "run-1": { can_answer: false, why_not: REFUSED, nobody_can_answer: false, nobody_why: null, answers_as: null } } };
    const html = renderToStaticMarkup(createElement(GateAnswer, { gate: GATE, readings, acted: () => {}, onCancel: () => {} }));
    const b = buttons(html);
    expect(b.find((x) => x.text === "Approve")?.off).toBe(true);
    expect(b.find((x) => x.text === "Refuse")?.off).toBe(true);
    expect(b.find((x) => x.text === "Cancel")?.off).toBe(false);
    expect(html).toContain(REFUSED.replace(/'/g, "&#x27;"));
  });

  it("a person the service lets answer gets the buttons on; an override answer says it is marked", () => {
    const readings = { state: "ok" as const, byRun: { "run-1": { can_answer: true, why_not: null, nobody_can_answer: false, nobody_why: null, answers_as: "platform_admin_override" } } };
    const html = renderToStaticMarkup(createElement(GateAnswer, { gate: GATE, readings, acted: () => {}, onCancel: () => {} }));
    expect(buttons(html).filter((x) => x.text === "Approve" || x.text === "Refuse").every((x) => !x.off)).toBe(true);
    expect(html).toContain("You answer as a platform admin override; the answer is marked so.");
  });

  it("each reading, in one short line: unreadable and unlisted leave the buttons on (the service checks); nobody and not-you turn them off", () => {
    const one = (r: Partial<{ can_answer: boolean | null; why_not: string | null; nobody_can_answer: boolean | null; nobody_why: string | null }>) =>
      gateAnswerAccess("run-1", { state: "ok", byRun: { "run-1": { can_answer: null, why_not: null, nobody_can_answer: null, nobody_why: null, answers_as: null, ...r } } });
    expect(gateAnswerAccess("run-1", { state: "failed", message: "Busy (503 from GET /api/inbox)." })).toEqual({ ok: true, tone: "neutral", line: "Whether you may answer could not be read (Busy (503 from GET /api/inbox)); the service checks when you answer." });
    expect(gateAnswerAccess("run-2", { state: "ok", byRun: {} })).toEqual({ ok: true, tone: "neutral", line: "The inbox does not list this gate now; the service checks when you answer." });
    expect(one({ can_answer: false, why_not: "you started this run", nobody_can_answer: true, nobody_why: "no one holds triage:reviewer" })).toEqual({ ok: false, tone: "err", line: "Nobody can answer this gate: no one holds triage:reviewer" });
    expect(one({ can_answer: false, why_not: "you started this run" })).toEqual({ ok: false, tone: "err", line: "you started this run" });
    expect(one({ can_answer: false })).toEqual({ ok: false, tone: "err", line: "Not yours to answer." });
    expect(one({})).toEqual({ ok: true, tone: "neutral", line: "The service did not say whether you may answer; it checks when you do." });
    expect(one({ can_answer: true })).toEqual({ ok: true, tone: "neutral", line: "" });
  });

  it("reads GET /api/inbox?kind=run_gate, keyed by run; a failed read keeps its sentence", async () => {
    expect(gateReadingsOf({ items: [{ kind: "run_gate", id: "run-1", can_answer: false, why_not: "x" }, { kind: "workload", id: "a1", can_answer: true }] })).toEqual({
      "run-1": { can_answer: false, why_not: "x", nobody_can_answer: null, nobody_why: null, answers_as: null },
    });
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string) => (calls.push(String(u)), json({ items: [{ kind: "run_gate", id: "run-1", can_answer: true }] }))));
    expect(await readGateReadings()).toEqual({ state: "ok", byRun: { "run-1": { can_answer: true, why_not: null, nobody_can_answer: null, nobody_why: null, answers_as: null } } });
    expect(calls).toEqual(["/api/inbox?kind=run_gate"]);
    vi.stubGlobal("fetch", vi.fn(async () => json({ error: "the inbox could not be read" }, 500)));
    expect(await readGateReadings()).toEqual({ state: "failed", message: "the inbox could not be read" });
  });

  it("the reading outlives a page change, as the drawer does: a navigation while it is in flight does not abort it", async () => {
    const { startNavigation } = await import("@/lib/api/shell");
    let release: (r: Response) => void = () => {};
    vi.stubGlobal("fetch", vi.fn((_u: string, init?: RequestInit) => new Promise<Response>((resolve, reject) => {
      release = resolve;
      init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
    })));
    startNavigation("/overview");
    const pending = readGateReadings();
    startNavigation("/runs");
    release(json({ items: [{ kind: "run_gate", id: "run-1", can_answer: true }] }));
    expect(await pending).toMatchObject({ state: "ok", byRun: { "run-1": { can_answer: true } } });
  });

  it("the approvals card reads the gates and the readings together, in one round trip each", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string | Request) => {
      const url = typeof u === "string" ? u : new URL(u.url).pathname + new URL(u.url).search;
      calls.push(url);
      if (url.startsWith("/api/inbox")) return json({ items: [{ kind: "run_gate", id: "run-1", can_answer: false, why_not: REFUSED }] });
      return json({ pending: [{ run: "run-1", agent: "triage", node: "review", shape: "decision", approvers: ["triage:reviewer"] }], closed: [], count: 1 });
    }));
    const load = await loadCard({ kind: "approvals", id: "", href: "/approvals", path: "/approvals" });
    expect(load.state).toBe("ok");
    const data = load.state === "ok" && load.data.kind === "approvals" ? load.data.approvals : null;
    expect(data?.readings).toEqual({ state: "ok", byRun: { "run-1": { can_answer: false, why_not: REFUSED, nobody_can_answer: null, nobody_why: null, answers_as: null } } });
    expect(calls.sort()).toEqual(["/api/approvals", "/api/inbox?kind=run_gate"]);
  });

  it("no shell file decides gate eligibility in the browser: every file naming gateAccess is approvals-ui's", () => {
    const named: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(name) && /\bgateAccess\b/.test(readFileSync(p, "utf8"))) named.push(relative(ROOT, p));
      }
    };
    for (const d of ["app", "components", "lib"]) walk(join(ROOT, d));
    // lib/gates.ts defines it (its batch check still uses it); components/approve.tsx is approvals-ui's dialog, which their
    // wave 2 copy moves off it (W-approvals-ui-43). Neither is shell's.
    expect(named.filter((f) => !["lib/gates.ts", "components/approve.tsx"].includes(f))).toEqual([]);
  });
});
