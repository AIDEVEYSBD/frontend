import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/components/drill", async (real) => ({ ...(await real<object>()), DrillModal: (p: { title: ReactNode; subtitle?: ReactNode; children: ReactNode; foot?: ReactNode; actions?: ReactNode }) => <div>{p.title}{p.subtitle}{p.actions}{p.children}<footer>{p.foot}</footer></div> }));

import { RequestView, coversLine, ownApproval, requestRows, modelWords, limitsWords, nextLine } from "@/components/add/request-view";
import { RequestsView, waitingFor } from "@/components/add/entry";
import { NO_RIGHT_LINE, addLabel, mayAdd } from "@/lib/may-add";
import { batchCheck, kindLabel, serviceItems } from "@/components/inbox/model";
import type { AddRequest } from "@/lib/api/add-requests";
import type { SessionInfo } from "@/lib/use-session";
import { ME, request, webWire, wire } from "./world";

const none = () => {};
const view = (r: AddRequest) => renderToStaticMarkup(<RequestView r={r} onClose={none} onEdit={none} onAgain={none} onNow={none} />);
const approver = { can_edit: false, can_send: false, can_withdraw: false, can_approve: true, why_not: "" };
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);

describe("the approver's screen", () => {
  it("shows an agent's owner, team, models, limits, mode and tools before one Approve", () => {
    const html = view(request({ you: approver }));
    for (const t of ["Asha Rao", "Sam Lee", "Model One", "$100 a day, filled in by default", "Monitor and alert", "finding.record (write)", "A person approves every change first", "One approval covers the agent, its use case and its team."]) expect(html).toContain(t);
    expect(buttons(html).filter((b) => b.startsWith("Approve"))).toEqual(["Approve"]);
  });
  it("waits for the mode, and says so", () => {
    expect(view(request({ you: approver, shows: { ...(wire().shows as object), screening_mode: "enforce" } }))).toContain("Choose Monitor and alert or Enforce first.");
  });
  it("starts a security testing tool in Monitor and alert, with no other choice", () => {
    const html = view(request({ you: approver }));
    expect(html).toContain("so it starts in Monitor and alert");
    expect(html).not.toContain("data-mode-choice");
    expect(html).not.toContain("Choose Monitor and alert or Enforce first.");
  });
  it("shows a web app's people, their role and where, and asks no mode", () => {
    const html = view(request(webWire({ you: approver })));
    expect(html).toContain("Sam Lee (sam@example.com): Viewer, Germany");
    expect(html).not.toContain("Enforce");
    expect(html).toMatch(/<button(?![^>]*disabled)[^>]*data-approve/);
  });
  it("can't be approved while something is in the way", () => {
    const html = view(request(webWire({ you: approver, in_the_way: ["The name was taken meanwhile."] })));
    expect(html).toContain("The name was taken meanwhile.");
    expect(html).toMatch(/<button(?=[^>]*disabled)[^>]*data-approve/);
  });
  it("shows no approve button to someone who can't, and says who can", () => {
    const html = view(request());
    expect(buttons(html)).toEqual(["Edit", "Withdraw"]);
    expect(html).toContain("You asked for this, so someone else approves it.");
    expect(html).toContain("Pat Admin can approve it.");
  });
});

describe("what the approval covers", () => {
  it("leaves out a use case approved already", () => {
    const r = request();
    expect(coversLine({ ...r, shows: { ...r.shows, approves_use_case: "" } })).toBe("One approval covers the agent and its team. Its use case is approved already.");
  });
  it("names the default model first and what stands in", () => {
    const r = request();
    expect(modelWords({ ...r, shows: { ...r.shows, models: ["a", "b"], default_model: "b", fallbacks: ["a"] } })).toBe("b, a. If the first fails: a");
    expect(modelWords({ ...r, shows: { ...r.shows, models: [] } })).toBe("Any model offered");
  });
  it("says what an agent can't do for want of a tool", () => {
    const line = "It can't file findings until you add that tool.";
    const html = view(request({ you: approver, shows: { ...(wire().shows as object), tools: [], cannot: line } }));
    expect(html).toContain("It can&#x27;t file findings until you add that tool.");
  });
  it("says what a web app's owner gets", () => {
    const with_ = (owner_gets: unknown) => view(request(webWire({ you: approver, shows: { ...(webWire().shows as object), owner_gets } })));
    expect(with_({ role: "Viewer", where: ["Everywhere"] })).toContain("Viewer, everywhere");
    expect(with_({ role: null, where: [] })).toContain("The owner won&#x27;t be able to open this app.");
  });
  it("tells an owner that approving it themselves gives them no access, by the service's own owner", () => {
    const r = (over: object = {}) => request(webWire({ you: approver, shows: { ...(webWire().shows as object), owner_gets: { role: "Viewer", where: ["Everywhere"], owner: ME } }, ...over }));
    const asha = { userId: ME.user_id, email: "other@example.com" };
    expect(ownApproval(r(), asha)).toBe(true);
    expect(ownApproval(r(), { email: "ASHA@example.com" })).toBe(true);
    expect(ownApproval(r(), { userId: "u-pat", email: "pat@example.com" })).toBe(false);
    expect(ownApproval(r({ you: { ...approver, can_approve: false } }), asha)).toBe(false);
    const row = (own: boolean) => JSON.stringify(requestRows(r(), own).find(([k]) => k === "Owner's access"));
    expect(row(true)).toContain("so this gives you no access to the app");
    expect(row(true)).not.toContain("Viewer");
    expect(row(false)).toContain("Viewer, everywhere");
    const after = (by: object) => JSON.stringify(requestRows(r({ state: "approved", decided_by: by })).find(([k]) => k === "Owner's access"));
    expect(after(ME)).toContain("The owner approved it, so that gave them no access to the app.");
    expect(after({ name: "Pat Admin", email: "pat@example.com" })).toContain("Viewer, everywhere");
  });
  it("opens the request from the listed use case's row and from its agent's", () => {
    const r = request({ app_id: "scan", connect_ref: "scan-agent", listed: { id: "scan.2", name: "Code scan" } });
    expect(["scan", "scan-agent", "scan.2", "x"].map((id) => waitingFor([r], id)?.id)).toEqual(["r-1", "r-1", "r-1", undefined]);
  });
});

describe("after a web app is approved", () => {
  const done = request(webWire({ state: "approved", connect_ref: "app:case-desk", you: { ...approver, can_approve: false } }));
  it("the next step is the team's Connect page, where the secret is seen once", () => {
    expect(nextLine(request())).toBe("Its team can get its key and test the connection now. Calls start when it's approved.");
    expect(nextLine(done)).toBe("Next: its team opens its Connect page and sees its secret there, once.");
    expect(view(done)).toContain("Open its Connect page");
  });
  it("a browser-only app has no secret to see", () => {
    expect(nextLine({ ...done, sent: { webapp: { client: { kind: "public" } } } })).toBe("Next: its team connects it.");
  });
});

it("words the limits with the daily one first", () => {
  expect(limitsWords({ ...request(), shows: { ...request().shows, daily_limit: null, limits: { requests_per_minute: 60 } } })).toBe("No daily limit, 60 requests a minute");
});

describe("who sees the button", () => {
  const as = (...permissions: string[]) => ({ permissions }) as unknown as SessionInfo;
  it("Onboard for admins, Add your app for the right to ask, one line for the rest", () => {
    expect([mayAdd(as("configure")), addLabel(as("configure"))]).toEqual([true, "Add an app or agent"]);
    expect([mayAdd(as("view", "request")), addLabel(as("view", "request"))]).toEqual([true, "Add your app"]);
    expect([mayAdd(as("view", "run", "approve")), mayAdd(null)]).toEqual([false, false]);
    expect(NO_RIGHT_LINE).toContain("ask a platform admin");
  });
  it("the page draws the button only for those, never greyed", () => {
    const page = readFileSync("components/apps/page.tsx", "utf8");
    expect(page).toMatch(/may \? \(\s*<Button variant="primary"/);
    expect(page).toContain("{NO_RIGHT_LINE}");
  });
});

describe("the lists", () => {
  it("shows a waiting web app and a refused request, not an agent listed below already", () => {
    const list = [request(), request(webWire()), request({ id: "r-3", app_id: "other", name: "Other agent", state: "refused" }), request({ id: "r-4", name: "Gone", state: "withdrawn" })];
    const html = renderToStaticMarkup(<RequestsView list={list} error="" shown={new Set(["invoice-triage"])} onOpen={none} />);
    expect(html).toContain("Case Desk");
    expect(html).toContain("Other agent");
    expect(html).not.toContain("Invoice triage");
    expect(html).not.toContain("Gone");
    expect(waitingFor(list, "invoice-triage")?.id).toBe("r-1");
    expect(waitingFor(list, "other")).toBeNull();
  });
  it("says when they could not be read", () => {
    expect(renderToStaticMarkup(<RequestsView list={[]} error="Down." shown={new Set()} onOpen={none} />)).toContain("could not be read. Down.");
  });
  it("the inbox names it and never approves it in a batch, where no mode is chosen", () => {
    const [a, b] = serviceItems([{ kind: "add_request", id: "r-1", can_answer: true, detail: {} }, { kind: "add_request", id: "r-2", can_answer: true, detail: {} }]);
    expect(kindLabel(a.kind)).toBe("New app or agent");
    expect(a.decisions).toEqual(["approve", "reject"]);
    expect(batchCheck([a, b], new Set(["add_request:r-1"])).ok).toBe(false);
  });
});
