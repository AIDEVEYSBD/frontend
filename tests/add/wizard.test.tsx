import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactNode } from "react";
import type { WizardModal as RealModal } from "@/components/pick/wizard";

type Shown = Parameters<typeof RealModal>[0];
const drawn: { wizard: Shown | null; drill: Record<string, unknown> | null } = { wizard: null, drill: null };
vi.mock("@/components/pick/wizard", async (real) => ({ ...(await real<object>()), WizardModal: (p: Shown) => ((drawn.wizard = p), null) }));
vi.mock("@/components/drill", async (real) => ({ ...(await real<object>()), DrillModal: (p: Record<string, unknown>) => ((drawn.drill = p), null) }));

import { AddWizard } from "@/components/add/wizard";
import { ReviewLine, SecurityQuestion } from "@/components/add/parts";
import { TeamStep } from "@/components/add/people";
import { RadioCards } from "@/components/pick/wizard";
import { Button, TextField } from "@/components/kit/primitives";
import { stage, teardown, type Stage } from "../onboarding/stub-dom";
import { MODELS, SAM, elements, json, request, start, wire } from "./world";

let s: Stage;
let sent: { method: string; url: string; body: Record<string, unknown> }[];
let taken: string;
let refuse: { status: number; error: string; field?: string } | null;
let models: unknown[];
let cases: unknown[];
let nameDown: boolean;
let named: object | null;

beforeEach(() => {
  s = stage();
  sent = [];
  taken = "";
  refuse = null;
  models = MODELS;
  cases = [];
  nameDown = false;
  named = null;
  drawn.wizard = drawn.drill = null;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.includes("/api/config")) return json(200, { models });
      if (url.includes("/api/add-requests") && method !== "GET") {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        if (body.dry_run) {
          if (nameDown) return json(503, { error: "The service is starting." });
          const problems = body.name === taken ? [{ field: "name", error: `'${taken}' is taken.`, ...(named ? { code: "listed", listed: named } : {}) }] : [];
          return json(200, { valid: !problems.length, problems });
        }
        sent.push({ method, url, body });
        if (refuse) return json(refuse.status, { error: refuse.error, field: refuse.field });
        return json(200, { request: wire({ name: body.name ?? "Invoice triage" }) });
      }
      return json(200, { workloads: cases });
    }),
  );
});
afterEach(teardown);

const done = vi.fn();
const open = async (over: Partial<Parameters<typeof AddWizard>[0]> = {}) => {
  s.mount(createElement(AddWizard, { start, what: "agent", configures: false, approvesOwn: { agent: false, webapp: false }, onChatbot: () => {}, onClose: () => {}, onDone: done, onReview: () => {}, ...over }));
  await s.wait(10);
};
const w = () => drawn.wizard!;
const all = () => elements(w().children as ReactNode);
const one = (type: unknown) => all().find((e) => e.type === type)?.props as never as Record<string, (...a: unknown[]) => void> & Record<string, unknown>;
const line = (id: string) => all().find((e) => e.type === ReviewLine && e.props.id === id)?.props as { value: string; need: string; open: boolean; onToggle: () => void; children: ReactNode };
const type = async (name: string) => {
  act(() => (all().find((e) => e.type === TextField)!.props.onChange as (e: unknown) => void)({ target: { value: name } }));
  await s.wait(500);
};
const press = async () => {
  act(() => w().primary.onClick());
  await s.wait(500);
};
const nameLine = () => all().find((e) => "data-name-check" in e.props)?.props as { "data-name-check": string; children: string } | undefined;
const toReview = async (name = "Invoice triage") => {
  await type(name);
  await press();
  await press();
};

describe("three steps", () => {
  it("goes name, team, review and back, keeping what was typed", async () => {
    await open();
    expect(w().steps).toEqual(["Name", "Team", "Review"]);
    expect(w().at).toBe(0);
    await toReview();
    expect(w().at).toBe(2);
    expect(line("name").value).toBe("Invoice triage");
    act(() => w().onBack!());
    expect(w().at).toBe(1);
    act(() => w().onBack!());
    expect(all().find((e) => e.type === TextField)!.props.value).toBe("Invoice triage");
  });
  it("does not pass step 1 without a name", async () => {
    await open({ name: " " });
    await press();
    expect([w().at, w().problems]).toEqual([0, ["Give it a name."]]);
  });
  it("shows the team with the person adding on it, and people added stay", async () => {
    await open();
    await type("Invoice triage");
    await press();
    const team = one(TeamStep);
    expect((team.team as unknown as { user_id: string }[]).map((p) => p.user_id)).toEqual(["u-me"]);
    act(() => team.onChange([...(team.team as unknown as object[]), SAM]));
    await press();
    expect(line("team").value).toBe("Asha Rao (you), Sam Lee");
  });
});

describe("the name, for an agent and a web app alike", () => {
  it.each(["agent", "signin"] as const)("is refused at step 1 when it is taken (%s)", async (what) => {
    taken = "Case Desk";
    await open({ what, name: "" });
    await type("Case Desk");
    expect(nameLine()).toMatchObject({ "data-name-check": "taken", children: "'Case Desk' is taken." });
    expect(w().primary.disabled).toBe(true);
    await press();
    expect(w().at).toBe(0);
    await type("Case Desk 2");
    expect(nameLine()?.["data-name-check"]).toBe("free");
    await press();
    expect(w().at).toBe(1);
  });
  it("waits for the answer when Next is pressed at once", async () => {
    taken = "Case Desk";
    await open();
    act(() => (all().find((e) => e.type === TextField)!.props.onChange as (e: unknown) => void)({ target: { value: "Case Desk" } }));
    await press();
    expect(w().at).toBe(0);
  });
  it("says it could not be checked, never that it is free", async () => {
    nameDown = true;
    await open();
    await type("Unchecked one");
    expect(nameLine()?.["data-name-check"]).toBe("unread");
  });
});

describe("the name of a use case listed already", () => {
  const offer = () => all().find((e) => "data-listed-offer" in e.props);
  const click = (e: { props: Record<string, unknown> }) => act(() => (elements([e as never]).find((x) => x.type === Button)!.props.onClick as () => void)());
  beforeEach(() => {
    cases = [{ kind: "declared", id: "firewall", name: "Firewall rule review", security_testing: true }, { kind: "declared", id: "busy", name: "Busy one", runner: "x" }];
    taken = "Firewall rule review";
  });
  it("is offered as one click, and Next waits for it", async () => {
    await open();
    await type("firewall Rule review");
    expect(offer()?.props["data-listed-offer"]).toBe("firewall");
    expect(w().primary.disabled).toBe(true);
    await press();
    expect(w().at).toBe(0);
    taken = "";
    click(offer()!);
    await s.wait(500);
    expect(offer()).toBeUndefined();
    await press();
    await press();
    expect(line("usecase").value).toContain("Firewall rule review, listed already");
    expect(one(SecurityQuestion).value).toBe("yes");
    await s.wait(500);
    await press();
    expect((sent[0].body.agent as { id: string }).id).toBe("firewall");
  });
  it("is offered from the service's own refusal when the list could not be read", async () => {
    cases = [];
    named = { id: "firewall.2", name: "Firewall rule review", short_name: "firewall" };
    await open();
    await type("Firewall rule review");
    expect(offer()?.props["data-listed-offer"]).toBe("firewall");
  });
  it("is chosen already when the form opens from its card", async () => {
    taken = "";
    await open({ name: "firewall" });
    expect(offer()).toBeUndefined();
    expect(all().find((e) => "data-listed-taken" in e.props)?.props["data-listed-taken"]).toBe("firewall");
    expect(all().find((e) => e.type === TextField)!.props.value).toBe("Firewall rule review");
  });
  it("is not offered for one an agent runs already", async () => {
    await open();
    await type("Busy one");
    expect(offer()).toBeUndefined();
  });
  it("is asked again when the name is changed on the review", async () => {
    await open();
    await toReview("Something else");
    act(() => line("name").onToggle());
    act(() => (elements(line("name").children).find((e) => e.type === TextField)!.props.onChange as (e: unknown) => void)({ target: { value: "Firewall rule review" } }));
    expect(line("name").need).toContain("is listed already");
    expect(w().primary.disabled).toBe(true);
  });
});

describe("the review", () => {
  it("keeps Send off until the security question is answered, with nothing picked", async () => {
    await open();
    await toReview();
    expect(one(SecurityQuestion).value).toBe("");
    expect(w().primary).toMatchObject({ label: "Send for approval", disabled: true });
    act(() => one(SecurityQuestion).onPick("yes"));
    await s.wait(500);
    expect(w().primary.disabled).toBe(false);
    await press();
    expect((sent[0].body.agent as { policy: { screening_mode: string } }).policy.screening_mode).toBe("monitor");
    expect(sent[0].body.team).toEqual(["u-me"]);
  });
  it("answers Yes itself for a marked use case, and No can't be sent", async () => {
    cases = [{ kind: "declared", id: "scan", name: "Code scan", security_testing: true }];
    await open({ name: "scan" });
    await press();
    await press();
    expect(one(SecurityQuestion)).toMatchObject({ value: "yes", marked: "Code scan" });
    act(() => one(SecurityQuestion).onPick("no"));
    await s.wait(500);
    await press();
    expect((sent[0].body.agent as { policy: { screening_mode: string } }).policy.screening_mode).toBe("monitor");
  });
  it("opens one part with Change and keeps what was changed when it closes", async () => {
    await open();
    await toReview();
    expect(line("note").open).toBe(false);
    act(() => line("note").onToggle());
    expect(line("note").open).toBe(true);
    const field = elements(line("note").children).find((e) => e.type === TextField)!;
    act(() => (field.props.onChange as (e: unknown) => void)({ target: { value: "For the audit" } }));
    act(() => line("note").onToggle());
    expect(line("note")).toMatchObject({ open: false, value: "For the audit" });
    act(() => w().onBack!());
    await press();
    expect(line("note").value).toBe("For the audit");
  });
  it("keeps everything and shows the service's words at its part when the request is refused", async () => {
    refuse = { status: 400, error: "Sam Lee is disabled, so they can't be on the team.", field: "team" };
    await open();
    await toReview();
    act(() => one(SecurityQuestion).onPick("no"));
    await s.wait(500);
    await press();
    expect(sent.length).toBe(1);
    expect(w().at).toBe(2);
    expect(line("team").need).toBe(refuse.error);
    expect(line("name").value).toBe("Invoice triage");
    refuse = null;
    await press();
    expect(sent.length).toBe(2);
    expect(drawn.drill?.title).toBe("Sent for approval");
  });
  it("says no model is offered, and whom to ask, from the first step", async () => {
    models = [];
    await open();
    const said = () => all().find((e) => "data-no-model" in e.props)?.props.children;
    expect(said()).toContain("Ask Pat Admin");
    await toReview();
    expect(line("models").need).toContain("offers no model yet");
    expect(w().primary.disabled).toBe(true);
  });
  it("opens the address part of a web app at once: nothing can be filled in there", async () => {
    await open({ what: "signin", name: "Case Desk" });
    await s.wait(500);
    await press();
    await press();
    expect(line("addresses").open).toBe(true);
    expect(one(SecurityQuestion)).toBeUndefined();
  });
});

describe("editing", () => {
  it("opens a waiting request at its review and saves it with the version it read", async () => {
    await open({ edit: request() });
    await s.wait(500);
    expect([w().steps, w().primary.label]).toEqual([["Review"], "Save changes"]);
    await press();
    expect(sent.map((x) => x.method)).toEqual(["PATCH"]);
    expect(sent[0].body).toMatchObject({ version: 1, team: ["u-me", "u-sam"] });
  });
  it("sends a refused one again", async () => {
    await open({ edit: request({ state: "refused" }) });
    await s.wait(500);
    await press();
    expect(sent.map((x) => x.url.split("/api")[1])).toEqual(["/add-requests/r-1", "/add-requests/r-1/send"]);
  });
});

it("keeps an unsent draft for the same person only", async () => {
  await open();
  await type("Half typed");
  s.unmount();
  await open();
  expect(all().find((e) => e.type === TextField)!.props.value).toBe("Half typed");
  s.unmount();
  await open({ start: { ...start, you: SAM } });
  expect(all().find((e) => e.type === TextField)!.props.value).toBe("");
});

it("offers only the kinds the service takes", async () => {
  await open({ what: undefined, start: { ...start, you: { ...SAM, user_id: "u-x" }, kinds: ["webapp"] } });
  expect((one(RadioCards).options as unknown as { id: string }[]).map((o) => o.id)).toEqual(["signin"]);
});
