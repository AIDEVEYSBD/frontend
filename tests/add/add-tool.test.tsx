import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ToastProvider } from "@/components/kit/Toast";
import type { WizardModal as RealModal } from "@/components/pick/wizard";

type Shown = Parameters<typeof RealModal>[0];
const drawn: { wizard: Shown | null; drill: Record<string, unknown> | null } = { wizard: null, drill: null };
const went: string[] = [];
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: (h: string) => went.push(h), replace: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/workloads" }));
vi.mock("@/components/pick/wizard", async (real) => ({ ...(await real<object>()), WizardModal: (p: Shown) => ((drawn.wizard = p), null) }));
vi.mock("@/components/drill", async (real) => ({ ...(await real<object>()), DrillModal: (p: Record<string, unknown>) => ((drawn.drill = p), null) }));

import { AddTool, addSays, addedSays, addsATool, changesOf, ownerSays } from "@/components/onboarding/add-tool";
import { TellApprovers, handOver } from "@/components/onboarding/hand-over";
import { PeopleSearch } from "@/components/add/people";
import { ReviewLine } from "@/components/add/parts";
import { PickOne } from "@/components/pick/pick";
import { RadioCards } from "@/components/pick/wizard";
import { offerOf } from "@/lib/api/tools-add";
import { stage, teardown, type Stage } from "../onboarding/stub-dom";
import { ME, SAM, elements, json } from "./world";

const PAT = { name: "Pat Admin", email: "pat@example.com" };
const settings = { models: ["m-1"], default_model: "m-1", mode: "monitor", tools: ["finding.record"], day_limit_usd: 250 };
const entry = (over: Record<string, unknown> = {}) => ({ id: "scan", short_name: "scan", name: "Code scan", line: "Finds bugs", settings, read: "d-1", owner: SAM, owned_by: SAM.name, added: null, may_add: true, why_not: null, problem: null, ...over });
const wire = (over: Record<string, unknown> = {}) => ({
  tools: [entry(), entry({ id: "hunt", short_name: "hunt", name: "Hunting", may_add: false, why_not: "x", added: { ref: "hunt-agent", name: "Hunting", state: "waiting", by: PAT, at: "2026-12-22T10:00:00Z" } })],
  something_else: true, you: ME, admins: [PAT], adds_people: true, approves: true, approvers: [PAT], two_person: false,
  models: [{ id: "m-1", label: "Model One" }, { id: "m-2", label: "Model Two" }], grantable: [{ name: "finding.record", description: "Records a finding.", risk: "write" }], ...over,
});

let s: Stage;
let sent: Record<string, unknown>[];
let answer: { status: number; body: unknown };
beforeEach(() => {
  s = stage();
  Object.assign(document, { documentElement: { getAttribute: () => "https://saros.example.com" } });
  sent = [];
  went.length = 0;
  drawn.wizard = drawn.drill = null;
  answer = { status: 201, body: { ref: "scan-agent", name: "Code scan", state: "live", approvers: [], why: null } };
  vi.stubGlobal("fetch", vi.fn(async (_: unknown, init?: RequestInit) => (sent.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>), json(answer.status, answer.body))));
});
afterEach(teardown);

const other = vi.fn();
const open = (over: Record<string, unknown> = {}, tool?: string) => s.mount(createElement(AddTool, { offer: offerOf(wire(over)), tool, onClose: () => {}, onOther: other }));
const w = () => drawn.wizard!;
const all = () => elements(w().children as ReactNode);
const props = (type: unknown, label?: string) => all().find((e) => e.type === type && (!label || e.props.label === label))?.props as never as Record<string, (...a: unknown[]) => void> & Record<string, unknown>;
const said = () => (w().note as { props: { children: string } }).props.children;
const press = async () => {
  act(() => w().primary.onClick());
  await s.wait(20);
};

describe("one screen, one button", () => {
  it("asks which, who and where, and adds it for its owner as it was read", async () => {
    // The person pressing owns it here: they go straight to its Connect page.
    open({ you: SAM });
    expect([w().steps.length, w().primary.label, w().primary.disabled]).toEqual([1, "Add", true]);
    act(() => props(PickOne).onChange("scan"));
    expect(w().primary.title).toBe("Say where it runs.");
    expect(props(RadioCards, "Where does it run?").value).toBe("");
    act(() => props(RadioCards, "Where does it run?").onPick("elsewhere"));
    expect(w().primary.disabled).toBe(false);
    await press();
    expect(sent).toEqual([{ tool: "scan", read: "d-1", placement: "elsewhere", owner_email: SAM.email, owner_id: SAM.user_id }]);
    expect(went).toEqual(["/connect/scan-agent"]);
  });
  it("shows what is filled in, one line each, and sends only what was changed", async () => {
    open({}, "scan");
    const lines = all().filter((e) => e.type === ReviewLine).map((e) => [e.props.label, e.props.value]);
    expect(lines).toEqual([["Models", "Model One"], ["Security testing", "Yes. Saros flags and alerts. It never stops a call for its content."], ["Tools", "Records a finding"], ["Daily limit", "$250 a day"]]);
    expect(changesOf(settings as never, settings as never)).toBeUndefined();
    expect(changesOf(settings as never, { ...settings, models: ["m-2"], day_limit_usd: 9 } as never)).toEqual({ models: ["m-2"], day_limit_usd: 9 });
  });
  it("adds a new person in the same press, for an admin", async () => {
    open({ tools: [entry({ owner: null })] }, "scan");
    expect(w().primary.title).toBe("Pick who it is for.");
    act(() => (all().find((e) => e.props.children === "Someone new to Saros")!.props.onClick as () => void)());
    const type = (label: string, value: string) => act(() => (all().find((e) => e.props["aria-label"] === label)!.props.onChange as (e: unknown) => void)({ target: { value } }));
    type("Their name", "Lee Wu");
    type("Their email", "lee@example.com");
    act(() => props(RadioCards, "Where does it run?").onPick("cluster"));
    await press();
    expect(sent[0]).toMatchObject({ new_person: { name: "Lee Wu", email: "lee@example.com" }, placement: "cluster" });
    expect(sent[0]).not.toHaveProperty("owner_email");
  });
  it("says who becomes the owner, and in whose place, before the press", () => {
    const t = offerOf(wire()).tools[0];
    expect(ownerSays({ adds_people: true }, t, ME)).toBe(`${ME.name} becomes the owner of Code scan, in place of ${SAM.name}.`);
    expect(ownerSays({ adds_people: true }, { ...t, owner: null, owned_by: "" }, { name: "Lee Wu" })).toBe("Lee Wu becomes the owner of Code scan.");
    expect(ownerSays({ adds_people: true }, { ...t, owner: null }, ME)).toContain(`in place of ${SAM.name}`);
    expect([ownerSays({ adds_people: true }, t, SAM), ownerSays({ adds_people: false }, t, ME), ownerSays({ adds_people: true }, t, null)]).toEqual(["", "", ""]);
  });
  it("goes on to the longer form for something else", async () => {
    open();
    act(() => props(PickOne).onChange("other"));
    expect(w().primary.label).toBe("Next");
    await press();
    expect(other).toHaveBeenCalled();
    expect(sent).toEqual([]);
  });
});

describe("an owner who is no admin", () => {
  it("starts on their tool, for themselves, and is told who approves and who adds people", () => {
    open({ tools: [entry({ owner: null })], something_else: false, adds_people: false, approves: false });
    expect(w().primary.title).toBe("Say where it runs.");
    expect(all().some((e) => e.props.children === "Someone new to Saros")).toBe(false);
    expect(said()).toBe("Then Pat Admin approves it, with one click. Saros sends no email: tell them.");
    act(() => (all().find((e) => e.props.children === "Change")!.props.onClick as () => void)());
    expect(props(PeopleSearch).nobody).toBe("Nobody matches. Ask Pat Admin to add them to Saros.");
  });
});

describe("added already", () => {
  it("says who and when, links to it, and can't be picked", () => {
    open();
    const o = offerOf(wire());
    expect(addedSays(o.tools[1])).toMatch(/^Added by Pat Admin, .*22 Dec.*\. It waits for approval\.$/);
    expect((props(PickOne).options as unknown as { key: string }[]).map((x) => x.key)).toEqual(["scan", "other"]);
    expect(all().some((e) => e.props.href === "/connect/hunt-agent")).toBe(true);
    expect(addsATool(offerOf(wire({ tools: [wire().tools[1]] })))).toBe(false);
  });
});

describe("what the service says", () => {
  it("shows a refusal and stays", async () => {
    answer = { status: 409, body: { error: "Code scan was added by Pat Admin on 22 Dec.", code: "added" } };
    open({}, "scan");
    act(() => props(RadioCards, "Where does it run?").onPick("cluster"));
    await press();
    expect([said(), went]).toEqual(["Code scan was added by Pat Admin on 22 Dec.", []]);
  });
  it("never says live when the approval was held back", async () => {
    answer = { status: 201, body: { ref: "scan-agent", name: "Code scan", state: "waiting", approvers: [PAT], why: "Its acceptance comes first." } };
    open({ you: SAM }, "scan");
    act(() => props(RadioCards, "Where does it run?").onPick("cluster"));
    await press();
    expect(drawn.drill!.title).toBe("Code scan is added, not approved yet");
    expect(went).toEqual([]);
  });
  it("says what the press does", () => {
    expect(addSays({ approves: true, approvers: [] })).toBe("Adding it also approves it, with the settings above. It is live at once.");
    expect(addSays({ approves: false, approvers: [] })).toBe("Then a platform admin approves it. Nobody else can right now.");
  });
});

describe("added for somebody else", () => {
  const LEE = { name: "Lee Wu", email: "lee@example.com" };
  const added = { ref: "scan-agent", name: "Code scan", state: "live" as const, request: "", approvers: [], why: "" };
  beforeEach(() => vi.stubEnv("PUBLIC_ORIGIN", "https://saros.example.com"));
  afterEach(() => vi.unstubAllEnvs());

  it("ends with a message to send, and does not lead to its Connect page", async () => {
    const onAdded = vi.fn();
    s.mount(createElement(AddTool, { offer: offerOf(wire()), tool: "scan", onClose: () => {}, onOther: other, onAdded }));
    act(() => props(RadioCards, "Where does it run?").onPick("cluster"));
    await press();
    expect(went).toEqual([]);
    expect(drawn.drill!.title).toBe("Code scan is added");
    expect(onAdded).not.toHaveBeenCalled();
    act(() => (drawn.drill!.onClose as () => void)());
    expect([onAdded.mock.calls.length, went]).toEqual([1, []]);
  });
  it("names the person, the tool, their Connect page and the steps", () => {
    vi.stubGlobal("document", undefined);
    const text = handOver(added, LEE);
    expect(text).toContain("Hi Lee Wu, Code scan is added to Saros for you.");
    expect(text).toContain("https://saros.example.com/connect/scan-agent and sign in as lee@example.com.");
    for (const step of ["Make the connection file", "Run the connect script", "Press Test"]) expect(text).toContain(step);
    expect(text).not.toContain("approved");
    expect(handOver({ ...added, state: "waiting", approvers: [PAT] }, LEE)).toContain("Wait until Pat Admin has approved it");
  });
  it("links the approver straight to the request, or to the inbox", () => {
    vi.stubGlobal("document", undefined);
    const html = (request?: string) => renderToStaticMarkup(createElement(ToastProvider, null, createElement(TellApprovers, { request })));
    expect(html("r-1")).toContain("They see it under Approvals. Saros sends no email about it: tell them on Teams.");
    const link = (request?: string) => (TellApprovers({ request }).props.children as { props?: { text?: string } }[]).find((c) => c?.props?.text)!.props!.text;
    expect([link("r-1"), link()]).toEqual(["https://saros.example.com/workloads?request=r-1", "https://saros.example.com/approvals"]);
  });
});
