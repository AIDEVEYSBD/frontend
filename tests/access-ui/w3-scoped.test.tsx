import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";

/*
 * W3-access-ui-05 and 06: every access-ui list whose answer carries `scoped` says "None you can see." when it is empty and cut
 * to the reader's scopes (contracts/16 §6), and its own "none" sentence otherwise. Over fixtures/scoped-lists.json, recorded by
 * fixtures/record_scoped_lists.py from the whole I2 application: a person granted only at a scope value no record carries, and
 * a platform administrator.
 */

const root = path.join(__dirname, "..", "..");
const L = JSON.parse(readFileSync(path.join(root, "tests/access-ui/fixtures/scoped-lists.json"), "utf8"));
const NONE = "None you can see.";
const answers = vi.hoisted(() => ({ byDoor: {} as Record<string, unknown> }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(""), useRouter: () => ({ replace() {}, push() {}, prefetch() {} }), usePathname: () => "/" }));
vi.mock("@/components/pending", async (real) => ({
  ...(await real<typeof import("@/components/pending")>()),
  useDoor: (id: string) => ({ answer: id in answers.byDoor ? { state: "ok", data: answers.byDoor[id] } : null, reload() {} }),
}));

const { RunFindings } = await import("@/components/run-findings");
const { DatasetsView } = await import("@/components/datasets");
const { RetrievalAccessView } = await import("@/components/retrieval-access");
const { EvidencePackView } = await import("@/components/evidence");
const { afterMissingStore, readShownEvidence, readVisibleStores, scopedOf } = await import("@/lib/api/access-ui");
const text = (node: React.ReactElement) => renderToStaticMarkup(node).replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("W3-access-ui-05: scoped lists say None you can see", () => {
  afterEach(() => {
    answers.byDoor = {};
    vi.unstubAllGlobals();
  });

  it("the recorded answers: every list empty, cut for the scoped person and not for the administrator", () => {
    for (const n of ["datasets", "stores", "retrieval", "findings", "evidence"]) {
      expect(L[`${n}_scoped`].scoped, n).toBe(true);
      expect(L[`${n}_admin`].scoped, n).toBe(false);
    }
    expect(scopedOf(L.findings_scoped)).toBe(true);
    expect(scopedOf({ findings: [] })).toBe(false);
  });

  it("findings on the run view", () => {
    answers.byDoor.findings = L.findings_scoped;
    expect(text(<RunFindings run="run-none" />)).toContain(NONE);
    answers.byDoor.findings = L.findings_admin;
    const own = text(<RunFindings run="run-none" />);
    expect(own).toContain("No finding is recorded for this run.");
    expect(own).not.toContain(NONE);
  });

  it("retrieval access: the knowledge stores", () => {
    answers.byDoor.retrievalAccess = L.retrieval_scoped;
    expect(text(<RetrievalAccessView />)).toContain(NONE);
    answers.byDoor.retrievalAccess = L.retrieval_admin;
    const own = text(<RetrievalAccessView />);
    expect(own).toContain("No stores");
    expect(own).not.toContain(NONE);
  });

  it("the knowledge page: a store this person may not see answers 404; an empty cut list reads None you can see", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(200, L.stores_scoped)));
    const scoped = await readVisibleStores();
    expect(scoped).toEqual({ state: "ok", data: { namespaces: [], scoped: true } });
    expect(afterMissingStore((scoped as { data: { namespaces: string[]; scoped: boolean } }).data, "default")).toEqual({ state: "none" });
    vi.stubGlobal("fetch", vi.fn(async () => json(200, L.stores_admin)));
    const all = (await readVisibleStores()) as { data: { namespaces: string[]; scoped: boolean } };
    expect(afterMissingStore(all.data, "elsewhere")).toEqual({ state: "switch", to: all.data.namespaces[0] });
    expect(afterMissingStore(all.data, all.data.namespaces[0])).toEqual({ state: "missing" });
    expect(afterMissingStore({ namespaces: [], scoped: false }, "default")).toEqual({ state: "missing" });
    const page = readFileSync(path.join(root, "components/knowledge.tsx"), "utf8");
    expect(page).toContain("if (next.state === \"none\") return setNoneVisible(true);");
    expect(page).toContain("{noneVisible && <p className=\"text-[12px] text-faint\" data-none-visible>{NONE_YOU_CAN_SEE}</p>}");
  });

  it("evidence: firings and signed decisions", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(200, L.evidence_scoped)));
    const cut = await readShownEvidence({ control: "AF-AC-01" });
    expect(cut.scoped).toBe(true);
    const page = text(<EvidencePackView pack={cut.pack} withheld={cut.withheld} scoped={cut.scoped} />);
    expect(page.split(NONE).length - 1).toBe(2);
    vi.stubGlobal("fetch", vi.fn(async () => json(200, L.evidence_admin)));
    const all = await readShownEvidence({ control: "AF-AC-01" });
    const own = text(<EvidencePackView pack={all.pack} withheld={all.withheld} scoped={all.scoped} />);
    expect(own).not.toContain(NONE);
    expect(own).toContain("No gate of these controls was answered in the period.");
  });
});

describe("W3-access-ui-06: datasets read scoped", () => {
  afterEach(() => (answers.byDoor = {}));
  it("empty and cut: None you can see; empty and whole: the existing none sentence", () => {
    answers.byDoor.datasets = L.datasets_scoped;
    const cut = text(<DatasetsView />);
    expect(cut).toContain(NONE);
    expect(cut).not.toContain("No datasets yet");
    answers.byDoor.datasets = L.datasets_admin;
    const own = text(<DatasetsView />);
    expect(own).toContain("No datasets yet");
    expect(own).not.toContain(NONE);
  });
});
