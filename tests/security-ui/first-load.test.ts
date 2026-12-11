import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useUseCases } from "@/components/finops";
import { controlsCarryFirings } from "@/components/compliance";
import { useGuardianActions, useKnownAgents } from "@/components/guardian";
import { agentsWanted } from "@/components/policy";
import { ledgerWanted } from "@/components/control";
import { useResource } from "@/components/shell/resource";
import { PENDING_CHANGES_PATH } from "@/lib/api/security-ui";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { useFirings } from "@/components/compliance-parts";
import { controlsOf } from "@/lib/controls-status";
import { CONTROLS } from "@/lib/guardrails";
import { VERTEX_FAILURE_SHARED_MS, forgetVertex, useVertex } from "@/components/vertex-detected";
import { answer, page, stubFetch, type Asked } from "./harness";

/**
 * W-security-ui-55, first-load half: reads a page's first view does not need are asked when the part that needs them opens.
 * Each case mounts the hook as the page does and counts the requests (the harness's stub document, real react-dom). The
 * page-level counts, measured in a browser on a production build, are in the team report.
 */

// The agent list goes through the typed client, whose relative Request needs a browser's location; counted here at its function.
const listAgents = vi.hoisted(() => vi.fn(async () => [{ id: "sast-triage" }]));
vi.mock("@/lib/api/l2", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api/l2")>()), listAgents }));

let p: ReturnType<typeof page>;
let asked: Asked[];
beforeEach(() => {
  p = page();
});
afterEach(() => p.close());

describe("Costs: the use cases", () => {
  it("asks nothing until a budget dialog opens, then once, and keeps the answer after it closes", async () => {
    asked = stubFetch(() => answer(200, { use_cases: [{ name: "SAST", workload: "sast" }] }));
    let seen: ReturnType<typeof useUseCases> | null = null;
    let wanted = false;
    // One component, re-rendered with a new `wanted`, as Budgets is when a dialog opens and closes.
    const Probe = () => ((seen = useUseCases(wanted)), null);
    const root = p.mount();
    p.rerender(root, Probe);
    await p.wait(0);
    expect(asked).toHaveLength(0);
    expect(seen!.useCases).toBeNull();
    wanted = true;
    p.rerender(root, Probe);
    await p.wait(0);
    expect(asked.map((a) => a.url)).toEqual(["/api/use-cases"]);
    expect(seen!.useCases).toEqual([{ name: "SAST", workload: "sast" }]);
    wanted = false;
    p.rerender(root, Probe);
    wanted = true;
    p.rerender(root, Probe);
    await p.wait(0);
    expect(asked).toHaveLength(1);
  });

  it("an answer without the list is a failure with the reason, never an empty list", async () => {
    stubFetch(() => answer(200, {}));
    let seen: ReturnType<typeof useUseCases> | null = null;
    p.mount(() => ((seen = useUseCases(true)), null));
    await p.wait(0);
    expect(seen!.useCases).toBeNull();
    expect(seen!.error).toBe("GET /api/use-cases answered without the list of use cases");
  });
});

describe("Compliance: the firing record is the fallback", () => {
  const controls = (firings: number | null) => controlsOf({ controls: CONTROLS.map((c) => ({ id: c.id, family: c.family, title: c.title, journal: c.journal, firings: c.journal === "—" ? null : firings })) });

  it("GET /api/controls carrying the counts is enough; failing, not built or carrying none, the record is read", () => {
    expect(controlsCarryFirings(controls(3))).toBe(true);
    expect(controlsCarryFirings(controls(0))).toBe(true);
    expect(controlsCarryFirings(controls(null))).toBe(false);
    expect(controlsCarryFirings({ state: "error", message: "x", status: 500, body: null })).toBe(false);
    expect(controlsCarryFirings(null)).toBe(false);
  });

  it("the record asks nothing until wanted, then GET /api/guardrails once", async () => {
    asked = stubFetch(() => answer(200, { counts: {}, posture: {}, runs: 4 }));
    let wanted = false;
    let seen: ReturnType<typeof useFirings> | null = null;
    const Probe = () => ((seen = useFirings(wanted)), null);
    const root = p.mount();
    p.rerender(root, Probe);
    await p.wait(0);
    expect(asked).toHaveLength(0);
    wanted = true;
    p.rerender(root, Probe);
    await p.wait(0);
    expect(asked.map((a) => a.url)).toEqual(["/api/guardrails"]);
    expect(seen!.record?.runs).toBe(4);
  });
});

describe("Run limits: the record of actions and the agents", () => {
  it("What it did asks nothing while closed; open, it asks once and every 5 s while visible; closed again, nothing", async () => {
    asked = stubFetch(() => answer(200, { actions: [] }));
    let open = false;
    const Probe = () => (useGuardianActions(open), null);
    const root = p.mount();
    p.rerender(root, Probe);
    await p.wait(20_000);
    expect(asked).toHaveLength(0);
    open = true;
    p.rerender(root, Probe);
    await p.wait(0);
    expect(asked.map((a) => a.url)).toEqual(["/api/guardian/actions?limit=200"]);
    await p.wait(5000);
    expect(asked).toHaveLength(2);
    open = false;
    p.rerender(root, Probe);
    await p.wait(20_000);
    expect(asked).toHaveLength(2);
  });

  it("the agents are read once the watch list is edited agent by agent, and not again", async () => {
    listAgents.mockClear();
    let wanted = false;
    let seen: ReturnType<typeof useKnownAgents> | null = null;
    const Probe = () => ((seen = useKnownAgents(wanted)), null);
    const root = p.mount();
    p.rerender(root, Probe);
    await p.wait(0);
    expect(listAgents).not.toHaveBeenCalled();
    wanted = true;
    p.rerender(root, Probe);
    await p.wait(0);
    expect(listAgents).toHaveBeenCalledOnce();
    expect(seen!.known).toEqual(["sast-triage"]);
    wanted = false;
    p.rerender(root, Probe);
    wanted = true;
    p.rerender(root, Probe);
    await p.wait(0);
    expect(listAgents).toHaveBeenCalledOnce();
  });
});

describe("Models and routing: one read of pending changes, recommendations on request", () => {
  const src = readFileSync(join(__dirname, "..", "..", "components", "security", "catalogue.tsx"), "utf8");

  it("both sections ask the same address, so the page asks it once", async () => {
    expect(src.match(/useResource\(PENDING_CHANGES_PATH, readPending\)/g)).toHaveLength(2);
    asked = stubFetch(() => answer(200, { changes: [], count: 0, states: {} }));
    const read = (b: unknown) => b;
    p.mount(
      () => (useResource(PENDING_CHANGES_PATH, read), null),
      () => (useResource(PENDING_CHANGES_PATH, read), null),
    );
    await p.wait(0);
    expect(asked.map((a) => a.url)).toEqual([PENDING_CHANGES_PATH]);
  });

  it("the recommendations are asked only once shown", () => {
    expect(src).toContain('useResource(shown ? "/api/catalogue/recommendations" : null, readRecommendations)');
    expect(src).toMatch(/const \[shown, setShown\] = useState\(false\);/);
  });
});

describe("Policy: the agents, the simulator and a linked change", () => {
  const src = readFileSync(join(__dirname, "..", "..", "components", "policy.tsx"), "utf8");
  const page = src.slice(src.indexOf("function PolicyPage()"), src.indexOf("export function PolicyView()"));

  it("the agents are read only for the simulator's or the proposal dialog's pickers", () => {
    expect(agentsWanted(false, false)).toBe(false);
    expect(agentsWanted(true, false)).toBe(true);
    expect(agentsWanted(false, true)).toBe(true);
    expect(page).toMatch(/if \(agentsAsked\.current \|\| !agentsWanted\(simOpen, Boolean\(proposing\)\)\) return;\s+agentsAsked\.current = true;\s+listAgents\(\)/);
    expect(page.match(/listAgents\(/g)).toHaveLength(1);
  });

  it("the simulator, which reads an agent's document, is mounted only once opened, or when the address asks for it", () => {
    expect(page).toContain("const [simOpen, setSimOpen] = useState(Boolean(preset));");
    expect(page).toMatch(/\{simOpen \? <SimulatePanel /);
  });

  it("arriving with ?change=, the list of every change waits until that change is closed", () => {
    expect(page).toMatch(/if \(!selected\)\s+listPolicyChanges\(/);
    expect(page).toContain("}, [state, target, selected]);");
  });
});

describe("each page passes its open state to the read (source)", () => {
  const read = (f: string) => readFileSync(join(__dirname, "..", "..", f), "utf8");

  it("Compliance reads the firing record only when the controls answer lacks the counts", () => {
    expect(read("components/compliance.tsx")).toContain("const firings = useFirings(controlsRead !== null && !controlsFired);");
  });

  it("Run limits opens What it did closed, and reads the agents only for the agent-by-agent watch list", () => {
    const g = read("components/guardian.tsx");
    expect(g).toContain("const [showActions, setShowActions] = useState(false);");
    expect(g).toContain("useGuardianActions(showActions)");
    expect(g).toContain("useKnownAgents(editable && Boolean(form) && form?.every === false)");
    expect(g).toContain("{(dirty || proposals > 0) && <OpenChanges");
  });

  it("Control asks the trigger queue only while its panel is open, and the agent list only after the estate read came back empty-handed", () => {
    const c = read("components/control.tsx");
    expect(c).toContain("const [queueShown, setQueueShown] = useState(false);");
    expect(c).toContain("if (queueOpen.current) await readQueue();");
    expect(c).toContain("useAgentList(estateAnswer !== null && !data)");
    expect(c).toContain("useFleetAndLockdown()");
    expect(c).not.toMatch(/useLockdown\(|getLockdown\(/);
  });

  it("Control reads the agents' spines only once the lifecycle board is opened, and the run ledger only when something runs or waits", () => {
    const c = read("components/control.tsx");
    expect(c).toContain("const [spinesShown, setSpinesShown] = useState(false);");
    expect(c).toContain("if (!agentIds || !spinesShown) return;");
    expect(c).toContain("}, [agentIds, spineTick, spinesShown]);");
    expect(c).toMatch(/if \(!ledgerWanted\(a\.state === "ok" && !shapeError \? a\.data : null\)\) \{\s*\/\/[^\n]*\n\s*setLiveRows\(null\);/);
  });

  it("Costs asks the use cases only when a budget dialog opens", () => {
    expect(read("components/finops.tsx")).toContain("useUseCases(adding || openKey !== null)");
  });
});

describe("one data layer (W-security-ui-V2-03)", () => {
  it("this team's pages read and write through shell's layer: no raw fetch( is left but the export's blob download", () => {
    const root = join(__dirname, "..", "..");
    const files = [
      "components/control.tsx", "components/finops.tsx", "components/model-connections.tsx", "components/guardian.tsx", "components/model-clearance.tsx",
      "components/providers.tsx", "components/vertex-detected.tsx", "components/run-limits.tsx", "components/operate.tsx", "components/compliance.tsx",
      "components/compliance-parts.tsx", "components/policy.tsx", "components/security/catalogue.tsx", "components/security/limits.tsx",
    ];
    for (const f of files) expect(readFileSync(join(root, f), "utf8"), f).not.toMatch(/(^|[^.\w])fetch\(/m);
    // The one left: a file download needs the body as a blob, which I1's lib/api/shell.ts does not offer (shell's wave 2 getBlob does).
    expect(readFileSync(join(root, "components/security/registers-export.tsx"), "utf8")).toContain("globalThis.fetch(path");
  });
});

describe("Configuration's Providers tab: what Vertex can see", () => {
  afterEach(() => {
    forgetVertex();
  });

  it("the panel and the list it draws ask once between them, when the read fails as when it answers", async () => {
    asked = stubFetch(() => answer(501, { error: "not served" }));
    let panel: ReturnType<typeof useVertex> | null = null;
    let list: ReturnType<typeof useVertex> | null = null;
    // The panel's hook reads first; the list mounts once the panel has something to show, as VertexPanel draws VertexDetected.
    const Panel = () => ((panel = useVertex()), null);
    const List = () => ((list = useVertex()), null);
    const root = p.mount();
    p.rerender(root, Panel);
    await p.wait(0);
    expect(asked.map((a) => a.url)).toEqual(["/api/providers/vertex"]);
    expect(panel!.error).not.toBe("");
    p.mount(List);
    await p.wait(0);
    expect(asked).toHaveLength(1);
    expect(list!.error).toBe(panel!.error);
  });

  it("a failure stands only seconds: a mount after that asks again, and so does Try again", async () => {
    asked = stubFetch(() => answer(501, { error: "not served" }));
    p.mount(() => (useVertex(), null));
    await p.wait(0);
    expect(asked).toHaveLength(1);
    // The harness's clock is fake: waiting moves Date.now on.
    await p.wait(VERTEX_FAILURE_SHARED_MS + 1);
    let again: ReturnType<typeof useVertex> | null = null;
    p.mount(() => ((again = useVertex()), null));
    await p.wait(0);
    expect(asked).toHaveLength(2);
    again!.reload();
    await p.wait(0);
    expect(asked.map((a) => a.url)).toEqual(["/api/providers/vertex", "/api/providers/vertex", "/api/providers/vertex?fresh=1"]);
  });
});

describe("Control: when the run ledger is read", () => {
  it("not while the estate says nothing runs and nothing waits; whenever it says otherwise, or is not known", () => {
    const quiet = { live: [], totals: { active: 0, pending: 0 } };
    expect(ledgerWanted(quiet)).toBe(false);
    expect(ledgerWanted({ ...quiet, live: [{ id: "r1" }] })).toBe(true);
    expect(ledgerWanted({ ...quiet, totals: { active: 1, pending: 0 } })).toBe(true);
    // An SDK run held open at a gate is live in the ledger: a waiting gate reads it.
    expect(ledgerWanted({ ...quiet, totals: { active: 0, pending: 2 } })).toBe(true);
    expect(ledgerWanted(null)).toBe(true);
  });
});
