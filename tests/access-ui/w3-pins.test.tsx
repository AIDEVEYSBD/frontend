import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import path from "node:path";
import { ownedSources, ROOT } from "./owned";
import { readAgentDocument } from "@/lib/api/access-ui";
import { actsAsHint, useMintPickers } from "@/components/api-keys";
import { launcherFailure } from "@/components/runs";

/* Wave 3 (wave3/work/access-ui.md): source pins over every file access-ui owns, and the reads the API keys panel sends. */

const src = (f: string) => readFileSync(path.join(ROOT, f), "utf8");
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const noAddress = (p: string) => json(404, { error: `this service has no address GET ${p}` });

describe("W3-access-ui-14: no workload id is written in any access-ui file", () => {
  // The ids the register seeds (tests/no-workload-literals.test.ts, W-shell-46), over every file access-ui owns.
  const IDS = /["'`](sast|pentest|firewall|threat_hunt)["'`]/;
  it("the owned-file list is the team's files (roles page and client included)", () => {
    const files = ownedSources();
    expect(files).toContain("components/access/roles-page.tsx");
    expect(files).toContain("lib/api/access-ui.ts");
    expect(files.length).toBeGreaterThan(80);
  });
  it("none names one", () => {
    expect(ownedSources().filter((f) => IDS.test(src(f)))).toEqual([]);
  });
  it("the pin catches a planted id (mutation)", () => {
    // The roles page replaced the apps page (console re-cut); a planted id in one of its labels is caught.
    expect(IDS.test(src("components/access/roles-page.tsx").replace('aria-label="Role name"', 'aria-label="sast"'))).toBe(true);
  });
});

describe("W3-access-ui-22: no access-ui file calls a native agents, templates or canary door except through readDoor", () => {
  const NATIVE = /\b(listAgents|agentDocument|retireAgent|deployAgent|listVersions|diffVersions|getCanary|putCanary|endCanary|listTemplates|getTemplate|makeTemplate|certifyTemplate|cutAgent)\(/;
  it("every owned file is clean", () => {
    expect(ownedSources().filter((f) => NATIVE.test(src(f)))).toEqual([]);
  });
  it("the pin fails on a planted listAgents( in api-keys.tsx and agentDocument( in runs.tsx (mutation)", () => {
    expect(NATIVE.test(`${src("components/api-keys.tsx")}\nvoid listAgents();`)).toBe(true);
    expect(NATIVE.test(`${src("components/runs.tsx")}\nvoid agentDocument("a");`)).toBe(true);
  });

  afterEach(() => vi.unstubAllGlobals());
  it("the run launcher: the router's 404 reads not available (Run never offered); another failure reads as the failure", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => noAddress("/api/agents")));
    const na = await readAgentDocument("triage");
    expect(na).toEqual({ state: "unavailable", method: "GET", path: "/api/agents?id={agent}", status: 404 });
    expect(launcherFailure(na)).toEqual({ tone: "neutral", title: "Running a saved agent is not available on this service", text: "Not available on this service yet: GET /api/agents?id={agent} answered 404." });
    vi.stubGlobal("fetch", vi.fn(async () => json(404, { error: "there is no agent 'gone'" })));
    expect(launcherFailure(await readAgentDocument("gone"))).toMatchObject({ tone: "err", title: "Could not load the workflow", text: expect.stringContaining("there is no agent 'gone'") });
    vi.stubGlobal("fetch", vi.fn(async () => json(200, { id: "triage", nodes: [] })));
    expect(launcherFailure(await readAgentDocument("triage"))).toBeNull();
    // The launcher draws the failure in place of the form: no Run button exists without the document.
    expect(src("components/runs.tsx")).toContain("const failed = loadFailure ?? (loadError ?");
  });
  it("Mint: on the router's 404 the Acts as pick is off and says a key can still be minted for any agent", () => {
    const na = { state: "unavailable" as const, method: "GET" as const, path: "/api/agents", status: 404 };
    expect(actsAsHint(na)).toBe("Not available on this service yet: GET /api/agents answered 404. A key can still be minted for any agent its permissions allow.");
    expect(src("components/api-keys.tsx")).toContain('disabled={pickers.agents?.state === "unavailable"}');
    expect(actsAsHint({ state: "error", status: 500, message: "boom" })).toBe("The saved agents could not be read: boom");
  });
});

/* A component mounted with a stand-in document, the way tests/shell-frame.test.tsx mounts a hook: the probe renders nothing. */
const g = globalThis as unknown as Record<string, unknown>;
let root: Root | null = null;
describe("W3-access-ui-16: the mint dialog reads its pickers when it opens, never on mount", () => {
  beforeEach(() => {
    g.IS_REACT_ACT_ENVIRONMENT = true;
    g.document = { nodeType: 9, documentElement: { dataset: {} }, addEventListener() {}, removeEventListener() {} };
    g.window = globalThis;
    g.HTMLIFrameElement = class {};
  });
  afterEach(() => {
    if (root) act(() => root!.unmount());
    root = null;
    vi.unstubAllGlobals();
    for (const k of ["document", "window", "HTMLIFrameElement"]) delete g[k];
  });

  it("closed: no read; opened: GET /api/agents and GET /api/iam/users once; a 403 is only met after opening", async () => {
    const sent: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string) => {
      sent.push(String(u));
      return json(403, { error: "needs the identity permission" });
    }));
    const seen: ReturnType<typeof useMintPickers>[] = [];
    function Probe({ open }: { open: boolean }) {
      seen.push(useMintPickers(open));
      return null;
    }
    const el = { nodeType: 1, nodeName: "DIV", tagName: "DIV", ownerDocument: g.document, addEventListener() {}, removeEventListener() {} };
    root = createRoot(el as unknown as HTMLElement);
    act(() => root!.render(createElement(Probe, { open: false })));
    await act(async () => {});
    expect(sent).toEqual([]);
    expect(seen.at(-1)).toEqual({ agents: null, permissions: null });
    act(() => root!.render(createElement(Probe, { open: true })));
    await act(async () => {});
    expect(sent.sort()).toEqual(["/api/agents", "/api/iam/users"]);
    expect(seen.at(-1)?.permissions).toMatchObject({ state: "error", status: 403 });
  });

  it("the panel mounts with the keys read only, and hands the dialog's open state to the hook", () => {
    const s = src("components/api-keys.tsx");
    expect(s).toMatch(/useEffect\(\(\) => \{\s+load\(\);\s+\}, \[load\]\);/);
    expect(s).toContain("const pickers = useMintPickers(minting);");
    expect(s).not.toMatch(/readUsers\(|listAgents\(/);
  });
});
