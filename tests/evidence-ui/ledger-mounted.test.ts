import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(""), usePathname: () => "/evidence", useRouter: () => ({ push: () => {}, replace: () => {} }) }));
const { useLedgerCheck } = await import("@/components/chain");

/**
 * The verifier's F4, on the hook the page reads through, mounted (the way tests/onboarding-mounted.test.ts mounts one: a
 * stub of the few DOM parts a component that draws nothing touches): after a good check, one that fails leaves no verdict.
 */
class Target {
  addEventListener() {}
  removeEventListener() {}
}
class Doc extends Target {
  nodeType = 9;
  visibilityState = "visible";
  hidden = false;
}
class El extends Target {
  nodeType = 1;
  nodeName = "DIV";
  tagName = "DIV";
  constructor(public ownerDocument: Doc) {
    super();
  }
}

const good = { valid: true, verdict: "no_break", runs: 3, total: 3, not_checked: 0, counts: { ok: 3, broken: 0, incomplete: 0 }, breaks: [], walk: [], audit: { valid: true, rows: 4 } };
const g = globalThis as unknown as Record<string, unknown>;
let root: Root;
const box = {} as { seen: ReturnType<typeof useLedgerCheck> };
let reply: () => Promise<Response>;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
function Probe({ agent }: { agent: string }) {
  const seen = useLedgerCheck(agent, "", "");
  useEffect(() => {
    box.seen = seen;
  });
  return null;
}
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 30))));

beforeEach(() => {
  const doc = new Doc();
  vi.stubGlobal("document", doc);
  vi.stubGlobal("window", Object.assign(new Target(), { HTMLIFrameElement: class {}, document: doc, location: { href: "https://console.saros.test/evidence" }, setTimeout, clearTimeout }));
  g.IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("fetch", vi.fn(() => reply()));
  reply = async () => json(200, good);
  root = createRoot(new El(doc) as unknown as HTMLElement);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it("a check that fails after a good one leaves no answer behind", async () => {
  await act(async () => root.render(createElement(Probe, { agent: "" })));
  await settle();
  expect([box.seen.ledger?.verdict, box.seen.error]).toEqual(["no_break", ""]);
  reply = async () => json(503, { error: "the database could not be read" });
  await act(async () => box.seen.again());
  await settle();
  expect(box.seen.ledger).toBeNull();
  expect(box.seen.error).toContain("the database could not be read");
  expect(box.seen.busy).toBe(false);
});

it("other filters never show the last filters' answer, even when theirs is still being read", async () => {
  await act(async () => root.render(createElement(Probe, { agent: "" })));
  await settle();
  let answer: (r: Response) => void = () => {};
  reply = () => new Promise((r) => (answer = r));
  await act(async () => root.render(createElement(Probe, { agent: "sast" })));
  await settle();
  expect([box.seen.ledger, box.seen.busy]).toEqual([null, true]);
  answer(json(200, { ...good, runs: 1, total: 1 }));
  await settle();
  expect(box.seen.ledger?.runs).toBe(1);
});
