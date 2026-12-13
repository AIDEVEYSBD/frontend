import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { WorkloadFiguresBody, WorkloadRows, agentPageHref, costText, roomWorkloadsOf, workloadDrillOptions, type RoomWorkload, type WorkloadFigure } from "@/components/security/room-workloads";
import { buttonsOf, html, textOf } from "./harness";

/**
 * The control room's register rows for attached agents and applications (W3-security-ui-02), drawn from the I2
 * service's own `GET /api/control` answer (fixtures/i2/control.json, recorded by record_i2.py): the "Claims desk"
 * application, approved and with an unpriced call, and the attached desk-agent.
 */

const ROOT = join(__dirname, "..", "..");
const control = JSON.parse(readFileSync(join(__dirname, "fixtures", "i2", "control.json"), "utf8")) as { status: number; body: unknown };

/** Every element in a rendered tree (function components with no hooks are called), depth first. */
function elementsOf(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  const out: ReactElement<Record<string, unknown>>[] = [];
  const walk = (n: ReactNode) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!isValidElement(n)) return;
    const el = n as ReactElement<Record<string, unknown>>;
    if (typeof el.type === "function") return walk((el.type as (p: unknown) => ReactNode)(el.props));
    out.push(el);
    walk(el.props.children as ReactNode);
  };
  walk(node);
  return out;
}

describe("the control room's attached agents and applications (W3-security-ui-02)", () => {
  const workloads = roomWorkloadsOf(control.body)!;

  it("reads both kinds from the recorded estate answer", () => {
    expect(control.status).toBe(200);
    expect(workloads.map((w) => [w.id, w.kind]).sort()).toEqual([
      ["app-a02b4435935a", "application"],
      ["desk-agent", "agent"],
    ]);
  });

  it("an answer without the list is not read as none", () => {
    expect(roomWorkloadsOf({ agents: [] })).toBeNull();
    expect(roomWorkloadsOf({ workloads: [] })).toEqual([]);
  });

  it("draws a row per workload, its kind and state, and an unpriced cost as unknown, never $0", () => {
    const h = html(createElement(WorkloadRows, { workloads, win: "7d", onOpen: () => {} }));
    const app = h.slice(h.indexOf('data-workload="app-a02b4435935a"'));
    const appRow = app.slice(0, app.indexOf("data-workload=", 20) > 0 ? app.indexOf("data-workload=", 20) : undefined);
    expect(textOf(appRow)).toContain("Claims desk");
    expect(textOf(appRow)).toContain("Application");
    expect(textOf(appRow)).toContain("Approved");
    expect(textOf(appRow)).toContain("unknown");
    expect(textOf(appRow)).not.toMatch(/\$0\.00/);
    expect(textOf(h)).toContain("Desk Agent");
    expect(textOf(h)).toContain("1 live");
    expect(costText(null)).toBe("unknown");
  });

  it("every name and figure is a button that opens a dialog, and pressing one opens that workload's figure", () => {
    const h = html(createElement(WorkloadRows, { workloads, win: "7d", onOpen: () => {} }));
    const buttons = buttonsOf(h);
    expect(buttons.length).toBe(workloads.length * 5);
    for (const b of buttons) expect(b.tag).toContain('aria-haspopup="dialog"');

    const opened: [string, WorkloadFigure][] = [];
    const tree = elementsOf(createElement(WorkloadRows, { workloads, win: "7d", onOpen: (w: RoomWorkload, f: WorkloadFigure) => opened.push([w.id, f]) }));
    const pressable = tree.filter((e) => e.type === "button");
    for (const b of pressable) (b.props.onClick as () => void)();
    expect(opened).toContainEqual(["app-a02b4435935a", "cost"]);
    expect(opened).toContainEqual(["desk-agent", "workload"]);
    expect(opened.length).toBe(pressable.length);
  });

  it("the modal says which workload and window, keeps the address, and its Go to page leads to the workload's page", () => {
    const app = workloads.find((w) => w.kind === "application")!;
    const o = workloadDrillOptions(app, "cost", "7d");
    expect(o.href).toBe("/workloads/app-a02b4435935a");
    expect(String(o.title)).toContain("Claims desk");
    const body = textOf(html(createElement(WorkloadFiguresBody, { w: app, win: "7d" })));
    expect(body).toContain("Cost unknown (1 call with no price)");
    expect(body).toContain("Model calls 1");
  });

  it("the page reads the rows from the estate answer and asks no attached list of its own", () => {
    const src = readFileSync(join(ROOT, "components", "control.tsx"), "utf8");
    expect(src).not.toMatch(/listAttached/);
    expect(src).toMatch(/roomWorkloadsOf\(raw\)/);
    expect(src).toMatch(/<WorkloadRows\b/);
  });
});

describe("agent links point at the workload register (W3-security-ui-34)", () => {
  const workloads = roomWorkloadsOf(control.body)!;
  const native = (id: string) => `/agent?id=${encodeURIComponent(id)}`;

  it("an attached agent or an application in the register opens /workloads/{id}; a native agent keeps its own page", () => {
    expect(agentPageHref("desk-agent", workloads, native)).toBe("/workloads/desk-agent");
    expect(agentPageHref("app-a02b4435935a", workloads, native)).toBe("/workloads/app-a02b4435935a");
    expect(agentPageHref("native-triage", workloads, native)).toBe("/agent?id=native-triage");
    expect(agentPageHref("desk-agent", null, native)).toBe("/agent?id=desk-agent");
  });

  it("no security-ui file links to /agents, and /agent?id= or /lifecycle appear only on native-agent pieces (lifecycle stages, canary, deployments), which follow I-05", () => {
    const files = [
      ...["guardrails", "guardrails-watch", "controls-in-force", "screening-profile", "screener-health", "policy", "policy-baseline", "run-flags", "control",
        "control-ref", "operate", "steer", "run-limits", "kill-dialog", "stop-form", "guardian", "finops", "compliance", "model-connections",
        "deployment-controls", "observability-controls"].map((n) => `components/${n}.tsx`),
      ...walk(join(ROOT, "components", "security")),
      "lib/api/security-ui.ts",
    ];
    const hits: string[] = [];
    for (const f of files) {
      readFileSync(join(ROOT, f), "utf8").split("\n").forEach((line, i) => {
        if (/["'`]\/agents(?:["'`?#/])/.test(line)) hits.push(`${f}:${i + 1} /agents`);
        if (/\/agent\?id=|\/lifecycle\?|agentHref\(/.test(line)) hits.push(`${f}:${i + 1}`);
      });
    }
    // The native-only links: an AgentRow's lifecycle stage and the native fallback of agentPageHref (control); a run's canary
    // and deployments (run-flags); the per-agent controls page's "Kept in the agent's spec", whose picker lists the native
    // registry (GET /api/agents, observability-controls). Each count is pinned below, so a new link fails here.
    const allowed = [/^components\/control\.tsx:\d+$/, /^components\/run-flags\.tsx:\d+$/, /^components\/controls-in-force\.tsx:\d+$/];
    const unexpected = hits.filter((h) => !allowed.some((re) => re.test(h)));
    expect(unexpected).toEqual([]);
    const control = readFileSync(join(ROOT, "components", "control.tsx"), "utf8");
    expect(control).toMatch(/agentPageHref\(drill\.id, data\.workloads, agentHref\)/);
    expect(control.match(/agentHref\(/g)?.length).toBe(1); // the stage link on a native AgentRow; the fallback above passes agentHref uncalled
    expect(hits.filter((h) => h.startsWith("components/run-flags.tsx")).length).toBe(2);
    expect(hits.filter((h) => h.startsWith("components/controls-in-force.tsx")).length).toBe(3);
    expect(hits.filter((h) => h.endsWith("/agents"))).toEqual([]);
  });
});

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(n) ? [relative(ROOT, p)] : [];
  });
}

describe("a figure the estate answer leaves out reads unknown, never 0 (W3-security-ui-V1-03)", () => {
  // The recorded answer with every count of the application taken out, as an older or partial answer would give it.
  const strip = (w: Record<string, unknown>) => {
    const { active: _a, pending: _p, askedWaiting: _q, ...rest } = w;
    const byWindow = Object.fromEntries(Object.entries((rest.byWindow ?? {}) as Record<string, Record<string, unknown>>).map(([k, f]) => {
      const { runs: _r, calls: _c, denials: _d, kills: _k, gatesAsked: _g, findings: _f, ...keep } = f;
      return [k, keep];
    }));
    return { ...rest, byWindow };
  };
  const body = control.body as { workloads: Record<string, unknown>[] };
  const partial = { ...body, workloads: body.workloads.map((w) => (w.kind === "application" ? strip(w) : w)) };
  const app = roomWorkloadsOf(partial)!.find((w) => w.kind === "application")!;

  it("the reader keeps a missing count as null", () => {
    expect([app.active, app.pending, app.askedWaiting]).toEqual([null, null, null]);
    const f = app.byWindow["7d"]!;
    expect([f.runs, f.calls, f.denials, f.kills, f.gatesAsked, f.findings.total]).toEqual([null, null, null, null, null, null]);
    expect(roomWorkloadsOf({ workloads: [{ id: "w", runs: "3", active: Number.NaN }] })![0].active).toBeNull();
  });

  it("the row and the modal say unknown where the answer gave no number", () => {
    const row = textOf(html(createElement(WorkloadRows, { workloads: [app], win: "7d", onOpen: () => {} })));
    expect(row).toContain("runs unknown");
    expect(row).toContain("calls unknown");
    expect(row).toContain("findings unknown");
    expect(row).toContain("live runs unknown");
    expect(row).not.toMatch(/\b0 (runs|calls|findings)\b/);
    const modal = textOf(html(createElement(WorkloadFiguresBody, { w: app, win: "7d" })));
    for (const label of ["Runs in flight", "Waiting at a gate", "Approvals it asked for, waiting", "Runs", "Model calls", "Refusals", "Runs killed", "Screening findings", "Gates asked"]) {
      expect(modal).toContain(`${label} unknown`);
    }
  });

  it("the recorded answer's own figures still read as numbers", () => {
    const desk = roomWorkloadsOf(control.body)!.find((w) => w.id === "desk-agent")!;
    expect(desk.active).toBe(1);
    expect(textOf(html(createElement(WorkloadFiguresBody, { w: desk, win: "7d" })))).toContain("Runs in flight 1");
  });

  it("a cost uses the Costs page's one dollar formatter: a sub-cent amount keeps its digits", () => {
    expect(costText(0.0155)).toBe("$0.0155");
    expect(costText(12.5)).toBe("$12.50");
    expect(costText(null)).toBe("unknown");
    const src = readFileSync(join(ROOT, "components", "security", "room-workloads.tsx"), "utf8");
    expect(src).toMatch(/costText = \(c: number \| null\): string => \(c === null \? "unknown" : fmtUsd\(c\)\)/);
  });
});
