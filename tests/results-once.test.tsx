import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { appEntry, summaryAnswer } from "./support/summary";

/**
 * The Results page counts what the service counts: a finding once however many runs reported it, a run under the app that
 * ran, "Not reported by the app" where the app never reported, test apps out unless asked for, times in the reader's zone.
 */
const at = vi.hoisted(() => ({ query: "", asked: [] as { id: string; query: Record<string, unknown> }[], answer: null as unknown }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/outcomes",
  useSearchParams: () => new URLSearchParams(at.query),
  useRouter: () => ({ prefetch() {}, push() {}, replace() {} }),
}));
vi.mock("@/components/pending", async (real) => ({
  ...(await real<Record<string, unknown>>()),
  useDoor: (id: string, o: { query: Record<string, unknown> }) => (at.asked.push({ id, query: o.query }), { answer: at.answer, reload() {} }),
}));
vi.mock("@/lib/workloads", async (real) => ({ ...(await real<Record<string, unknown>>()), useWorkloadOffers: () => ({ status: "ready", data: [{ id: "sast", name: "SAST/DAST", line: "", kind: "agent", inputs: [], gates: [] }, { id: "hunt", name: "Threat hunting", line: "", kind: "agent", inputs: [], gates: [] }, { id: "trial", name: "Trial", line: "", kind: "agent", inputs: [], gates: [] }], error: null, refreshing: false, reload() {} }) }));
vi.mock("@/components/finding-marks", async (real) => ({ ...(await real<Record<string, unknown>>()), FindingsDrillLink: ({ href, children }: { href: string; children: ReactNode }) => createElement("a", { href }, children) }));

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replace(/&#x27;|&rsquo;/g, "'");
const hrefs = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&"));

const scanner = appEntry("sast-ui", {
  name: "SAST and DAST",
  use_cases: [{ id: "sast", name: "SAST/DAST" }],
  runs: 4,
  findings: 2,
  by_severity: { high: 1, medium: 1 },
  by_status: { open: 1, false_positive: 1 },
  verdicts: { kept: 1, "": 1 },
  last_run: { id: "run-4", at: "2026-12-23T04:30:00Z", state: "done" },
});
const quiet = appEntry("quiet", { name: "Quiet app", runs: 3, reported: false });

async function drawn() {
  const { OutcomesBody } = await import("@/components/outcomes");
  return renderToStaticMarkup(createElement(OutcomesBody, { win: "7d" }));
}

beforeEach(() => {
  at.query = "";
  at.asked = [];
  at.answer = { state: "ok", data: { ...summaryAnswer([scanner, quiet]), test_apps: { shown: false, count: 1, ids: ["trial"] } } };
});

describe("Results", () => {
  it("draws the service's figures, and each opens its own app, window and cut", async () => {
    const html = await drawn();
    expect(text(html)).toContain("Use case: SAST/DAST");
    expect(text(html)).toMatch(/2 findings/);
    const links = hrefs(html);
    for (const more of ["", "&severity=high", "&status=open", "&verdict=kept", "&verdict=-"]) expect(links).toContain(`/findings?agent=sast-ui${more}&window=7d`);
    expect(links).toContain("/runs?app=sast-ui&shadows=without&window=7d");
  });

  it("an app that never reported a finding says so, and shows no zero in its place", async () => {
    const card = (await drawn()).split('data-workload="quiet"')[1].split("</section>")[0];
    expect(text(card)).toContain("Not reported by the app");
    expect(text(card)).not.toMatch(/\b0\b/);
    expect(text(card)).not.toContain("Findings by severity");
  });

  it("a use case an app ran for has no second, empty card; one nobody ran for says so; a hidden test app has none", async () => {
    const html = await drawn();
    expect(html).not.toContain('data-workload="sast"');
    expect(text(html.split('data-workload="hunt"')[1])).toContain("No runs or findings in the last 7 days.");
    expect(html).not.toContain('data-workload="trial"');
    expect(text(html)).toContain("Show test apps 1 hidden");
  });

  it("an app or use case whose runs the reader can't see is not named, only that there may be others", async () => {
    at.answer = { state: "ok", data: { ...summaryAnswer([]), runs_hidden: true, seen_whole: [] } };
    const none = await drawn();
    expect(text(none)).toContain("None you can see. There may be others.");
    expect(none).not.toContain("data-workload=");
    at.answer = { state: "ok", data: { ...summaryAnswer([]), runs_hidden: true, seen_whole: ["hunt"] } };
    const mine = await drawn();
    expect([...mine.matchAll(/data-workload="([^"]+)"/g)].map((m) => m[1])).toEqual(["hunt"]);
    at.answer = null as never;
    expect(await drawn()).not.toContain("data-workload=");
  });

  it("asks for test apps when the address does, and every link keeps the choice", async () => {
    at.query = "tests=true";
    const html = await drawn();
    expect(at.asked[0].query).toMatchObject({ window: "7d", tests: "true" });
    expect(hrefs(html).filter((h) => h.startsWith("/findings?agent")).every((h) => h.includes("tests=true"))).toBe(true);
  });

  it("an answer without its totals is said, never drawn as zeros", async () => {
    at.answer = { state: "ok", data: { window: "7d", workloads: [{ workload: "sast-ui", runs: 4 }] } };
    const html = text(await drawn());
    expect(html).toContain("Could not read the summary");
    expect(html).not.toMatch(/\b0\b/);
  });

  it("names the reader's own time zone", async () => {
    const { whenHere } = await import("@/lib/when");
    const { shortWhen } = await import("@/components/finding-marks");
    expect(whenHere("2026-12-23T04:30:00Z", "Asia/Kolkata")).toBe("23 December 2026, 10:00 IST");
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(shortWhen("2026-12-23T04:30:00Z")).toBe(whenHere("2026-12-23T04:30:00Z", zone).replace("December", "Dec"));
  });
});

describe("the lists a figure opens", () => {
  it("the Runs page takes its cut from the address and sends it to the service", async () => {
    const { filtersIn, runListPath } = await import("@/lib/run-list");
    const f = filtersIn(new URLSearchParams("app=sast-ui&state=failed&window=7d&shadows=without&tests=true"));
    expect(runListPath(f)).toBe("/api/runs?agent=sast-ui&state=failed&shadows=without&window=7d&tests=true&totals=true");
    expect(runListPath(filtersIn(new URLSearchParams("window=nonsense&state=nonsense")))).toBe("/api/runs?shadows=without&totals=true");
    // Opened with no cut it counts what Results and Overview count; shadow runs only when asked for.
    expect(runListPath(filtersIn(new URLSearchParams("")))).toBe("/api/runs?shadows=without&totals=true");
    expect(runListPath(filtersIn(new URLSearchParams("shadows=with")))).toBe("/api/runs?totals=true");
    expect(filtersIn(new URLSearchParams("of=sast-ui")), "the word the Control room and Access use for the same").toEqual({ ...filtersIn(new URLSearchParams("app=sast-ui")) });
  });

  it("the findings list asks the service for the severity, the window and the test apps, not the rows it holds", async () => {
    const { FindingsDrill } = await import("@/components/findings");
    at.answer = { state: "ok", data: { findings: [], total: 0 } };
    renderToStaticMarkup(createElement(FindingsDrill, { href: "/findings?agent=sast-ui&severity=high&verdict=kept&window=7d&tests=true" }));
    expect(at.asked.at(-1)).toMatchObject({ id: "findings", query: { agent: "sast-ui", severity: "high", verdict: "kept", window: "7d", tests: "true" } });
  });

  it("a finding says how many runs saw it, and that it came back after being fixed", async () => {
    const { SeenIn } = await import("@/components/finding-marks");
    const seen = { runs: 4, filings: 4, first: "", last: "", again: true };
    expect(text(renderToStaticMarkup(createElement(SeenIn, { finding: { seen } })))).toContain("Seen in 4 runs");
    expect(text(renderToStaticMarkup(createElement(SeenIn, { finding: { seen } })))).toContain("Back after being fixed");
  });
});

describe("the test app line", () => {
  it("says what the setting does and does not touch", async () => {
    const { TestAppLine } = await import("@/components/apps/test-app");
    expect(text(renderToStaticMarkup(createElement(TestAppLine, { id: "trial", name: "Trial", value: true, onChanged() {} })))).toContain("left out of the totals");
    const { readFileSync } = await import("node:fs");
    expect(readFileSync("components/apps/test-app.tsx", "utf8")).toContain("Its screening, limits and access stay as they are");
  });
});

describe("what needs a person, beside figures without the test apps", () => {
  const items = [
    { kind: "run", agent: "try-out" },
    { kind: "gate", agent: "try-out" },
    { kind: "alert", agent: "try-out" },
    { kind: "run", agent: "real" },
  ];
  it("leaves out only the hidden apps' failed runs", async () => {
    const { withoutTestRuns } = await import("@/lib/test-apps");
    expect(withoutTestRuns(items, { shown: false, count: 1, ids: ["try-out"] })).toEqual(items.slice(1));
    expect(withoutTestRuns(items, { shown: true, count: 1, ids: ["try-out"] })).toEqual(items);
    expect(withoutTestRuns(items, null)).toEqual(items);
    expect(withoutTestRuns(null, { shown: false, count: 1, ids: ["try-out"] })).toBeNull();
  });
});

describe("runs are counted alike, shadow runs apart", () => {
  it("on Costs and on the app's page", async () => {
    const { runsWords } = await import("@/components/finops");
    const { runsHeld } = await import("@/components/connect/records");
    expect(runsWords({ runs: 5, shadow_runs: 1 })).toBe(" · 5 runs and 1 shadow run");
    expect(runsWords({ runs: 1 })).toBe(" · 1 run");
    expect(runsWords({ runs: 0, shadow_runs: 0 })).toBe("");
    expect(runsHeld({ totals: { runs: 6, shadows: 1 } })).toBe("5 runs and 1 shadow run, newest first");
    expect(runsHeld({ totals: { runs: 0, shadows: 0 } })).toBe("0 runs, newest first");
    expect(runsHeld(null)).toBe("Newest first");
  });
  it("Dashboards names only the apps that ran", async () => {
    const { resultTotals } = await import("@/components/dashboards-data");
    const { summaryAnswer } = await import("./support/summary");
    const s = summaryAnswer([
      { ...scanner, runs: 3 },
      { ...scanner, workload: "only-findings", runs: 0 },
    ]);
    expect(resultTotals(s as never)?.apps).toBe(1);
  });
});

describe("a day of spend", () => {
  it("is named on the reader's clock", async () => {
    const { bucketName } = await import("@/lib/when");
    const was = process.env.TZ;
    process.env.TZ = "Asia/Kolkata";
    try {
      expect(bucketName("2026-12-22T18:30:00Z", false)).toBe("23 Dec");
      expect(bucketName("2026-12-22T18:30:00Z", true)).toBe("23 Dec, 00:00 IST");
    } finally {
      process.env.TZ = was;
      if (was === undefined) delete process.env.TZ;
    }
  });
});

describe("somebody who may see only their own runs", () => {
  const theirs = appEntry("bulk", { name: "Bulk", runs: null, runs_hidden: true, last_run_hidden: true, findings: 1205, by_severity: { low: 1205 }, by_status: { open: 1205 } });
  const own_only = { said: "You can see only the runs you started. The Auditor role sees every run.", who: { role: "Access admin", people: [] } };
  it("is told so, and never reads 0 runs for an app that ran", async () => {
    at.answer = { state: "ok", data: { ...summaryAnswer([theirs], { runs: null, runs_hidden: true, findings: 1205 }), own_only } };
    const html = await drawn();
    const card = text(html.split('data-workload="bulk"')[1].split("</section>")[0]);
    expect(text(html)).toContain("You can see only the runs you started");
    expect(card).toContain("You can't see its runs");
    expect(card).not.toMatch(/\b0 runs?\b|No run on record/);
    expect(card).toContain("1,205 findings");
    const { resultTotals } = await import("@/components/dashboards-data");
    expect(resultTotals((at.answer as { data: never }).data)?.runs).toBeNull();
  });
  it("counts their own beside the word that there are others", async () => {
    at.answer = { state: "ok", data: { ...summaryAnswer([{ ...theirs, runs: 2, last_run: { id: "r-2", at: "2026-12-23T04:30:00Z", state: "done" } }], { runs: 2 }), own_only } };
    const html = text(await drawn());
    expect(html).toContain("2 runs you can see in the last 7 days");
    expect(html).toContain("Last run you can see");
  });
  it("a missing count is not read as hidden", async () => {
    at.answer = { state: "ok", data: summaryAnswer([{ ...theirs, runs_hidden: undefined }]) };
    expect(text(await drawn())).toContain("Could not read the summary");
  });
});

describe("names", () => {
  it("a retired app says so, and two of one name show their ids", async () => {
    at.answer = { state: "ok", data: summaryAnswer([appEntry("desk", { name: "Case Desk", runs: 1, retired: "2026-12-18T04:30:00Z" }), appEntry("desk.2", { name: "Case Desk", runs: 2, retired: null })]) };
    const [, old, now] = (await drawn()).split("data-workload=");
    expect(text(old)).toMatch(/Case Desk Retired desk · Since 18 Dec 2026/);
    expect(text(now)).toContain("desk.2");
    expect(text(now)).not.toContain("Retired");
  });
  it("an app is named as on Results, with its id only where two share a name", async () => {
    const { appName, holdNames } = await import("@/lib/names");
    const row = (id: string, titleLabel: string) => ({ id, name: id, title: titleLabel, label: id, titleLabel, kind: "agent", state: "live" as const, burned: false, why: "", at: "", by: "", heldBy: null, cards: [] });
    holdNames([row("vr-scan", "Scan A"), row("a-1", "Twin"), row("a-2", "Twin")]);
    expect(appName("vr-scan")).toBe("Scan A");
    expect(appName("a-1")).toBe("Twin (a-1)");
    expect(appName("gone", "As the service said")).toBe("As the service said");
    const { rankAgents } = await import("@/components/overview-data");
    expect(rankAgents({ rank: { agents: [{ id: "vr-scan", name: "vr-scan", runs: 3, cost_usd: 0 }] } } as never, "runs")[0].label).toBe("Scan A");
    const { FindingsDrill } = await import("@/components/findings");
    at.answer = { state: "ok", data: { findings: [{ id: "fnd-1", run: "r-1", agent: "vr-scan", workload: "vr-scan", title: "T", severity: "low", status: "open", evidence: [], created_at: "2026-12-23T04:30:00Z" }], total: 1, next: null } };
    expect(text(renderToStaticMarkup(createElement(FindingsDrill, { href: "/findings?agent=vr-scan" })))).toContain("Scan A");
    holdNames([]);
  });
  it("an agent inside the app that was not named does not read as an unknown app", async () => {
    const { filedByWords } = await import("@/components/run-findings");
    expect(filedByWords({ run: "r-1", subagent: null })).toBe("Agent inside the app: not reported");
  });
});

describe("a long list of findings", () => {
  const row = (n: number) => ({ id: `fnd-${n}`, run: "r-1", agent: "bulk", workload: "bulk", title: `T${n}`, severity: "low", status: "open", evidence: [], created_at: "2026-12-23T04:30:00Z" });
  it("says the full number and offers the rest", async () => {
    const { FindingsDrill, FindingsView } = await import("@/components/findings");
    at.answer = { state: "ok", data: { findings: [row(1), row(2)], total: 1205, next: "CUR" } };
    for (const list of [createElement(FindingsDrill, { href: "/findings?agent=bulk" }), createElement(FindingsView)]) {
      const html = text(renderToStaticMarkup(list));
      expect(html).toContain("2 of 1,205 findings shown");
      expect(html).toContain("Load more");
    }
    at.answer = { state: "ok", data: { findings: [row(1), row(2)], total: 2, next: null } };
    expect(text(renderToStaticMarkup(createElement(FindingsDrill, { href: "/findings?agent=bulk" })))).not.toContain("Load more");
  });
  it("an app's own page reads every page of them", async () => {
    const { readAppFindings } = await import("@/lib/api/connect-records");
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      asked.push(String(url));
      return new Response(JSON.stringify(String(url).includes("cursor=CUR") ? { findings: [row(3)], total: 3, next: null } : { findings: [row(1), row(2)], total: 3, next: "CUR" }), { status: 200, headers: { "content-type": "application/json" } });
    });
    try {
      expect((await readAppFindings("bulk", { severity: "", status: "" })).findings.map((f) => f.id)).toEqual(["fnd-1", "fnd-2", "fnd-3"]);
      expect(asked).toHaveLength(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("a time on Costs and a day on Dashboards", () => {
  it("name the reader's zone, to the reader and to the service", async () => {
    const { readFileSync } = await import("node:fs");
    expect(readFileSync("components/finops.tsx", "utf8")).toContain("const when = (iso: string | null) => stamp(iso);");
    expect(readFileSync("components/overview-data.tsx", "utf8")).toContain("&tz=${encodeURIComponent(readersZone())}");
  });
});
