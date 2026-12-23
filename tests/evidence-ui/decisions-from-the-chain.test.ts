import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readPack } from "@/lib/evidence-pack";
import { loadCard } from "@/lib/assistant-cards";
import type { SignedDecision } from "@/lib/api/l9";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(""), usePathname: () => "/evidence", useRouter: () => ({ push: () => {} }) }));
const { EvidencePackView } = await import("@/components/evidence");
const { DecisionsPanel } = await import("@/components/provenance");

/** verify-evidence-2.md F1 and F5 on screen: a decision reads as the chain has it, a copy that differs, is gone or stands alone says so, and what no chain covers says so. */

const AT = "2026-12-20T10:00:00.000Z";
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const decision = (o: object = {}) => ({
  run: "r1", agent: "sast", gate: "r1#2", node: "file", outcome: "refused", approved: false, aborted: false, by: "bob@example.test", at: AT, note: "no ticket", via: "",
  controls: ["gate"], control_ids: ["AF-HO-01"], digest: "sha256:aaa", digest_holds: true, chained: true, checked: true, entry: "r1#3", record: "same", disagrees: [], ...o,
});
const page = async (o: object) => {
  const body = {
    pack: { format: 2, control: "AF-HO-01", from: AT, to: AT, generated_at: AT, generated_by: "ada@example.test", keys: [] },
    controls: [], firings: [], decisions: [], policy: { versions: [], platform: [], changes: [], deployments: [] }, identities: [], runs: [],
    chain: { status: "ok", runs: 1, broken: [] }, counts: { decisions: 1, by_key: {} }, ...o,
  };
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })));
  return words(renderToStaticMarkup(createElement(EvidencePackView, await readPack({ control: "AF-HO-01" }))));
};
afterEach(() => vi.unstubAllGlobals());

describe("signed decisions in a pack", () => {
  it("an untouched one: the answer, its digest, on the chain, and no alarm", async () => {
    const text = await page({ decisions: [decision()] });
    expect(text).toMatch(/Refused by bob@example\.test .*: no ticket AF-HO-01.*On the chain Digest matches.*Read from the hash chain/);
    expect(text).not.toMatch(/differs|missing|Not on the chain/);
  });
  it("a copy that says otherwise: the chain's answer, and on what the copy differs; the forged digest is no comfort", async () => {
    const text = await page({ decisions: [decision({ record: "differs", disagrees: [{ field: "approved", record: "True", chain: "False" }, { field: "note", record: "fine to send", chain: "no ticket" }] })] });
    expect(text).toContain("Refused by bob@example.test");
    expect(text).toMatch(/Copy differs .*Read from the chain; the run&#x27;s own copy differs on the answer, the note/);
    expect(text).not.toMatch(/Digest matches|fine to send|Approved/);
  });
  it("a copy that is gone, a break, and an answer only the run's record holds each say so", async () => {
    expect(await page({ decisions: [decision({ record: "missing", digest: "", digest_holds: false })] })).toMatch(/On the chain Copy missing .*own copy is missing/);
    expect(await page({ decisions: [decision({ checked: false })] })).toMatch(/Chain broken .*breaks at or before this entry/);
    const alone = await page({ decisions: [decision({ record: "only", chained: false, checked: false, entry: "", outcome: "approved", approved: true })], counts: { decisions: 0, by_key: {} } });
    expect(alone).toMatch(/The run&#x27;s record alone says: Approved by bob@example\.test/);
    expect(alone).toMatch(/Not on the chain .*The chain holds no such answer/);
    expect(alone).toContain("0 gate decisions · 1 answer not on the chain");
    expect(alone).not.toContain("Digest matches");
  });
  it("an answer to a form reads as answered, not as refused", async () => {
    expect(await page({ decisions: [decision({ outcome: "answered" })] })).toContain("Answered by bob@example.test");
  });
  it("chain.status incomplete is an incomplete pack, never a broken or a whole one", async () => {
    const text = await page({ chain: { status: "incomplete", runs: 1, broken: [], incomplete: ["r1"] } });
    expect(text).toContain("A cited run is incomplete");
    expect(text).not.toMatch(/No break found|is broken/);
  });
});

describe("what no chain covers says so", () => {
  it("in every section read from ordinary rows, and on a firing outside a run", async () => {
    const text = await page({
      firings: [{ run: null, agent: "sast", entry: null, detection: "d1", at: AT, key: "gate", control_ids: [], kind: "detection", title: "t", detail: "" }],
      requests: { rows: [{ id: "ar1", workload: "letters", state: "answered", approved: true, by: "bob@example.test", at: AT }], count: 1, truncated: false },
    });
    expect(text).toMatch(/outside a run not on the chain/);
    for (const title of ["Gates outside a run", "Agent and app approvals", "What the runs ran", "Policy changes", "Deployments"])
      expect(text).toMatch(new RegExp(`${title} [^.]{0,80}not on the chain`));
    expect(text).toMatch(/Runs cited state and start time are not on the chain/);
  });
});

describe("a run page's decisions, against the run's own entries", () => {
  const copy = (o: object = {}) => ({ ...decision(), record: undefined, outcome: undefined, withheld: null, shape: "decision", run: "r1", control_ids: ["r1#2"], ...o }) as unknown as SignedDecision;
  const answer = { id: "r1#3", t: 1, kind: "gate.answer", node: "file", at: AT, data: { by: "bob@example.test", approved: false, note: "no ticket", controls: ["gate"], opened: "r1#2" } };
  const panel = (decisions: SignedDecision[], entries: object[]) => words(renderToStaticMarkup(createElement(DecisionsPanel, { decisions, entries: entries as never })));

  it("agreeing raises no alarm", () => expect(panel([copy()], [answer])).toMatch(/refused Refused by bob@example\.test .*Read from the hash chain/));
  it("a forged approval shows the entry's refusal", () => {
    const text = panel([copy({ approved: true })], [answer]);
    expect(text).toMatch(/refused Refused by bob@example\.test .*own copy differs on the answer/);
    expect(text).not.toMatch(/approved|Approved/);
  });
  it.each([
    ["note", { note: "Looked at it, fine to send" }, "the note", "fine to send"],
    ["person", { by: "eve@example.test" }, "who answered", "eve@"],
    ["time", { at: "2025-01-01T00:00:00.000Z" }, "the time", "2025-01-01"],
    ["step", { node: "send" }, "the step", ""],
    ["controls", { controls: ["egress"] }, "the controls", "egress"],
    ["gate", { control_ids: ["r1#9"] }, "the gate", "r1#9"],
    ["way in", { via: "deadline" }, "how it was answered", "(deadline)"],
  ])("a copy with another %s says so, and only the entry's is shown", (_, forged, named, never) => {
    const text = panel([copy(forged)], [answer]);
    expect(text).toMatch(/Refused by bob@example\.test 2026-12-20 .*: no ticket/);
    expect(text).toContain(`own copy differs on ${named}`);
    if (never) expect(text).not.toContain(never);
  });
  it("a way in the chain does not hold is not shown as the chain's, and a redacted note is no difference", () => {
    expect(panel([copy({ via: "iap" })], [answer])).not.toMatch(/iap|differs/);
    const hidden = { ...answer, data: { ...answer.data, note: "call [redacted:phone] first" } };
    expect(panel([copy({ note: "call 555 0100 first" })], [hidden])).toMatch(/Read from the hash chain/);
    expect(panel([copy({ note: "call nobody" })], [hidden])).toMatch(/differs on the note/);
  });
  it("an answer whose copy is gone is still listed, and a copy with no entry is not the chain's", () => {
    expect(panel([], [answer])).toMatch(/Refused by bob@example\.test .*own copy is missing/);
    expect(panel([copy({ approved: true })], [{ ...answer, kind: "note" }])).toMatch(/not on the chain The run&#x27;s record alone says: Approved/);
  });
  it("entries that are withheld or not read claim nothing about the chain", () => {
    const hidden = { ...answer, data: { withheld: "needs replay.read" }, detail: { withheld: "needs replay.read" } };
    for (const [entries, why] of [[[hidden], "its chain entry is not shown to you"], [[], "the chain entries are not read"]] as const) {
      const text = panel([copy({ approved: true })], [...entries]);
      expect(text).toMatch(/not compared The run&#x27;s record says: Approved by/);
      expect(text).toContain(`Not compared: ${why}`);
      expect(text).not.toMatch(/ approved |Read from the/);
    }
    expect(panel([], [])).toBe("");
  });
  it.each([
    ["a form", { shape: "form", approved: false }, { approved: undefined, merged: { ticket: "CHG-1" }, answer: "{}" }, "Answered"],
    ["a form with a field called approved", { shape: "form", approved: true }, { approved: undefined, merged: { approved: true }, answer: "{}" }, "Answered"],
    ["verdicts", { shape: "verdicts", approved: false }, { approved: undefined, verdicts: { a: "keep" } }, "Answered"],
    ["a gate closed at its deadline", { aborted: true, by: "deadline check", note: "", via: "deadline" }, { by: "deadline check", note: "", aborted: true, reason: "nobody answered", timed_out: true }, "Closed at the gate"],
    ["an answer by link", { via: "link" }, { via: "link" }, "Refused"],
    ["a gate with no opening entry", { control_ids: [""] }, { opened: "" }, "Refused"],
  ])("honest: %s raises no alarm", (_, held, said, word) => {
    const text = panel([copy(held)], [{ ...answer, data: { ...answer.data, ...said } }]);
    expect(text).toContain(`${word} by `);
    expect(text).toMatch(/Read from the hash chain/);
  });
  it("a service that compared is taken at its word, whatever of the entries this reader may see", () => {
    const told = copy({ record: "differs", outcome: "refused", disagrees: [{ field: "approved", record: "True", chain: "False" }] });
    for (const entries of [[{ ...answer, data: { withheld: "needs replay.read" } }], []]) {
      const text = panel([told], entries);
      expect(text).toMatch(/refused Refused by .*own copy differs on the answer/);
      expect(text).not.toContain("not compared");
    }
    expect(panel([copy({ record: "differs", checked: false, outcome: "not proven" })], [answer])).toMatch(/not proven Not proven, said to be answered by .*Its chain entry was changed/);
    expect(panel([copy({ record: "only", chained: false, approved: true })], [answer])).toMatch(/not on the chain The run&#x27;s record alone says: Approved/);
  });
  it("a form's answer is neither approved nor refused, and is no disagreement", () => {
    expect(panel([copy()], [{ ...answer, data: { by: "bob@example.test", answer: "{}" } }])).toMatch(/answered Answered by bob@example\.test .*Read from the hash chain/);
  });
});

describe("an answered gate on the assistant's approvals card", () => {
  const at = async (closed: object) => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ pending: [], closed: [{ ...decision(), ...closed }], count: 0, pending_changes: [] }), { status: 200, headers: { "content-type": "application/json" } })));
    const got = await loadCard({ kind: "approvals" } as never, "r1");
    return got.state === "ok" && got.data.kind === "approvals" ? got.data.approvals.answered : null;
  };
  it("green or red only for the chain's answer", async () => {
    expect(await at({})).toMatchObject({ tone: "err", said: "", line: expect.stringMatching(/^Refused by bob/) });
    expect(await at({ approved: true, outcome: "approved" })).toMatchObject({ tone: "ok", said: "" });
    expect(await at({ record: "differs" })).toMatchObject({ tone: "err", said: "The run's own copy differs" });
    expect(await at({ record: "only", chained: false, approved: true, outcome: "" })).toMatchObject({ tone: "neutral", said: "The chain holds no such answer", line: expect.stringMatching(/record alone says: Approved/) });
    expect(await at({ checked: false, approved: true, outcome: "approved" })).toMatchObject({ tone: "neutral", said: "Its chain entry was changed" });
    expect(await at({ record: undefined, approved: true })).toMatchObject({ tone: "neutral", said: "Not compared with the chain" });
  });
  it("an invented copy is not counted as answered, and never hides the chain's answer on its run", async () => {
    const invented = { ...decision(), record: "only", chained: false, approved: true, outcome: "" };
    const changed = { ...decision(), checked: false, outcome: "not proven" };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ pending: [], closed: [invented, changed, decision()], count: 0, pending_changes: [] }), { status: 200, headers: { "content-type": "application/json" } })));
    const got = await loadCard({ kind: "approvals" } as never, "r1");
    const card = got.state === "ok" && got.data.kind === "approvals" ? got.data.approvals : null;
    expect(card?.closed).toBe(1);
    expect(card?.answered).toMatchObject({ tone: "err", said: "", line: expect.stringMatching(/^Refused by bob/) });
  });
});

describe("a pack's audit trail", () => {
  it.each([["broken", "chain is broken"], ["incomplete", "are missing"]])("%s is said beside the cited runs", async (verdict, said) => {
    expect(await page({ audit: { rows: [], count: 0, chain: { verdict } } })).toContain(said);
  });
  it("whole raises no alarm", async () => expect(await page({ audit: { rows: [], count: 0, chain: { verdict: "no_break" } } })).not.toMatch(/audit trail/i));
});
