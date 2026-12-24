import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * What each place says of an app's approval, from the service's real answers (tests/onboarding/answers/approval.json:
 * two runs on a local stack, two-person approval on and off). The form is mounted with its window open, because the
 * window has a title and a closing line of its own: a test of the page inside it once passed while the window said
 * something else.
 */
const me = vi.hoisted(() => ({ email: "admin@example.com", may: true }));
vi.mock("@/lib/use-session", async (real) => ({
  ...(await real<object>()),
  useSession: () => ({ session: { name: "Admin", email: me.email, sub: "p", sso: true, roles: [], groups: [], appRoles: ["platform_admin"], permissions: me.may ? ["view", "operate", "configure", "approve"] : [] }, loaded: true, failure: null, can: () => me.may, signOut: async () => {} }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push() {}, replace() {}, prefetch() {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/workloads" }));

import { OnboardingWizard } from "@/components/onboarding/wizard";
import { Sent } from "@/components/add/wizard";
import type { AddRequest } from "@/lib/api/add-requests";
import { OnboardingStatus } from "@/components/onboarding/status";
import { RecordRows } from "@/components/onboarding/register";
import { headline } from "@/components/connect/connect";
import { rowsFor, unapprovedWord, waitingApproval, type AppRow } from "@/components/apps/rows";
import { DRAFT_STORE, emptyDraft, stepsOf, type Kind } from "@/components/onboarding/logic";
import type { ConnectPage } from "@/lib/api/connect";
import { pageOf } from "@/lib/api/onboarding";
import { open, type Screen } from "./onboarding/screen";

type Obj = Record<string, unknown>;
const REAL = JSON.parse(readFileSync(join(__dirname, "onboarding/answers/approval.json"), "utf8")) as {
  added: Record<"on_new" | "on_joined" | "off_open" | "off_enforce" | "off_joined", Obj & { use_case_id: string }>;
  changed: Record<"on" | "off" | "same", Obj>;
  rejected: { record: Obj & { id: string }; bundle: Obj; connect: Obj; edit: Obj; case: Obj };
  sent_back: { record: Obj & { id: string }; bundle: Obj; inbox: Obj; case: Obj };
  refused: { record: Obj & { id: string }; request: Obj; connect: Obj; case: Obj };
  asked: Record<"on" | "off", Obj>;
  approved: { record: Obj & { id: string }; bundle: Obj; case: Obj };
};

/** Answer each address with the first match; an address nobody listed answers 404, as a service without it. */
function serve(answers: Record<string, unknown>) {
  vi.stubGlobal("fetch", async (input: unknown, init?: { method?: string; body?: string }) => {
    const path = String(input).split("?")[0];
    const method = (init?.method ?? "GET").toUpperCase();
    const dry = method === "POST" && Boolean(init?.body?.includes('"dry_run":true'));
    const body = dry ? { valid: true, problems: [], steps: [] } : answers[`${method} ${path}`];
    return new Response(JSON.stringify(body ?? { detail: "Not Found" }), { status: body ? 200 : 404, headers: { "content-type": "application/json" } });
  });
}

let screen: Screen | null = null;
afterEach(() => {
  screen?.close();
  screen = null;
  vi.unstubAllGlobals();
  Object.assign(me, { email: "admin@example.com", may: true });
});

/** Send the form with the service answering `answer`: the window it opens, and the line left on the page once it is closed. */
async function add(answer: Obj, joins = "") {
  serve({ "POST /api/onboarding": answer, "GET /api/use-cases": { use_cases: joins ? [{ id: joins, name: "desk", state: "approved", workload: "other" }] : [] } });
  let left = "";
  const draft = { ...emptyDraft("application", me.email), name: "desk", models: ["stand-chat"], ...(joins ? { useCase: joins } : {}) };
  screen = await open(createElement(OnboardingWizard, { start: "application", modal: { what: "chatbot", onBack() {}, onClose() {}, onDone: (t: string) => void (left = t) } }), {
    [DRAFT_STORE]: JSON.stringify({ draft, at: stepsOf("application").indexOf("review"), clientKey: "wizard-1234" }),
  });
  await screen.press("Send for approval");
  const [title, body] = [screen.title(), screen.dialog()];
  const button = ["Follow the approvals", "See its approval"].filter((b) => screen!.link(b));
  await screen.press("Close");
  return { title, body, button, left };
}

const STILL = "Its use case still waits for approval.";
const PLACE = "Its place in the use case still waits for approval.";

describe("the window after adding an app", () => {
  it.each([
    ["two people, a new use case", "on_new", false],
    ["two people, joining an approved use case", "on_joined", true],
    ["one admin, how its rules apply left open", "off_open", false],
  ] as const)("%s: sent for approval", async (_, which, joins) => {
    const a = REAL.added[which];
    const w = await add(a, joins ? a.use_case_id : "");
    expect(w.title).toBe("Sent for approval");
    expect(w.left).toBe("desk was sent for approval.");
    expect(w.button).toEqual(["Follow the approvals"]);
    expect(w.body).toContain("Application (awaiting approval)");
    expect(w.body).not.toMatch(/It works now|approved\b/);
  });

  it.each([
    ["a new use case", "off_enforce", false, STILL],
    ["joining an approved use case", "off_joined", true, PLACE],
  ] as const)("one admin, approved as it is added, %s: says so, and what still waits", async (_, which, joins, still) => {
    const a = REAL.added[which];
    const w = await add(a, joins ? a.use_case_id : "");
    expect(w.title).toBe("Added and approved");
    expect(w.left).toBe(`desk was added and approved. ${still}`);
    expect(w.body).toContain(still);
    expect(w.body).toContain("It works now.");
    expect(w.body).not.toMatch(/[Ss]ent for approval|Application \(awaiting/);
    expect(w.button).toEqual(["Follow the approvals"]);
  });
});

describe("the window after adding an agent", () => {
  it.each([
    ["two people", "on", "agent-one waits for approval. Second Admin or Third Admin can approve it.", false],
    ["one admin", "off", "agent-solo waits for approval. You can approve it, or Second Admin or Third Admin can.", true],
  ] as const)("%s: it waits, and says who can approve it", async (_, two, says, own) => {
    screen = await open(createElement(Sent, { r: REAL.asked[two] as unknown as AddRequest, me: me.email, changed: false, onReview() {}, onDone() {} }));
    expect(screen.title()).toBe("Sent for approval");
    expect(screen.dialog()).toContain(says);
    expect(screen.dialog().includes("Review and approve")).toBe(own);
  });
});

/** Open the edit of a record, send it unchanged on screen, with the service answering `answer`. */
async function change(answer: Obj, uc: Obj | null, register?: Obj) {
  const app = { ...REAL.rejected.edit, id: "app-1", name: "desk" };
  serve({ "GET /api/workloads/register/app-1": register, "POST /api/onboarding": {}, "GET /api/applications": { applications: [app] }, "PATCH /api/applications": answer, "GET /api/use-cases": { use_cases: uc ? [{ ...uc, workload: "app-1", state: "awaiting_approval" }] : [] } });
  let left = "";
  screen = await open(createElement(OnboardingWizard, { start: "application", edit: "app-1", modal: { what: "chatbot", onBack() {}, onClose() {}, onDone: (t: string) => void (left = t) } }));
  await screen.press("Resubmit for approval");
  const [title, body] = [screen.title(), screen.dialog()];
  await screen.press("Close");
  return { title, body, left };
}

describe("the window after sending an app again", () => {
  const uc = REAL.rejected.case;
  it("two people: it waits, and the window says what for", async () => {
    const w = await change(REAL.changed.on, uc);
    expect(w).toMatchObject({ title: "Resubmitted for approval", left: "desk was resubmitted for approval." });
    expect(w.body).toContain("The approval now binds to sha256:");
  });
  it("one admin: approved as it is changed", async () => {
    const w = await change(REAL.changed.off, uc);
    expect(w).toMatchObject({ title: "Changed and approved", left: `desk was changed and approved. ${STILL}` });
    expect(w.body).toContain(STILL);
    expect(await change(REAL.changed.off, null)).toMatchObject({ title: "Changed and approved", left: "desk was changed and approved." });
  });
  it("a rejected one sent as it was is still rejected, which only the register says", async () => {
    const w = await change(REAL.changed.same, uc, REAL.rejected.record);
    expect(w).toMatchObject({ title: "Still rejected", left: "desk is still rejected: nothing in its policy changed." });
    expect(w.body).toContain("the rejection stands");
  });
});

/** The status page, read from the bundle or from the records. */
async function status(kind: Kind, id: string, from: { record: Obj; bundle?: Obj; inbox?: Obj; case?: Obj; request?: Obj }, bundled: boolean) {
  serve({
    [`GET /api/workloads/register/${id}`]: from.record,
    "GET /api/onboarding/ob-1": from.bundle,
    "GET /api/inbox": from.inbox ?? { items: [] },
    "GET /api/use-cases": { use_cases: from.case ? [from.case] : [] },
    "GET /api/add-requests": { requests: from.request ? [from.request] : [] },
  });
  screen = await open(createElement(OnboardingStatus, { kind, id, bundle: bundled ? "ob-1" : null }));
  await screen.settle();
  return screen;
}

describe.each([["with", true], ["without", false]])("the status page, %s its bundle", (_, bundled) => {
  it("a rejected app says who rejected it and why, and offers to change it", async () => {
    const s = await status("application", REAL.rejected.record.id, REAL.rejected, bundled);
    expect(s.page()).toMatch(/Rejected by Second Admin · .+: test-reject\. Change it and send it for approval again\./);
    expect(s.page()).toMatch(/Rejected Application by Second Admin/);
    expect(s.page()).toContain("Its calls are refused, because it was rejected.");
    expect(s.page()).not.toMatch(/Waiting Application|until a platform admin approves/);
    expect(s.link("Edit and resubmit")).toContain(`edit=${REAL.rejected.record.id}`);
  });

  it("an approved one says so, and that its key works while its use case waits", async () => {
    const s = await status("application", REAL.approved.record.id, REAL.approved, bundled);
    expect(s.page()).toMatch(/Done Application approved by Second Admin/);
    expect(s.page()).toContain("It works now.");
    expect(s.page()).toContain("Waiting Use case approved");
    expect(s.link("Edit and resubmit")).toBeNull();
  });

  it("one sent back says who asked and what for, and offers to change it", async () => {
    const s = await status("application", REAL.sent_back.record.id, REAL.sent_back, bundled);
    expect(s.page()).toContain("Second Admin asked for changes: test: lower the budget. Change it and send it for approval again.");
    expect(s.page()).toContain("Changes asked");
    expect(s.page()).not.toMatch(/changed since|can no longer be approved/);
    expect(s.link("Edit and resubmit")).toContain(`edit=${REAL.sent_back.record.id}`);
  });
});

describe("the status page", () => {
  it("one sent back still says so, with the way on, when the inbox that holds the note is not readable", async () => {
    const s = await status("application", REAL.sent_back.record.id, { ...REAL.sent_back, inbox: { items: [] } }, true);
    expect(s.page()).toContain("An approver asked for changes. Change it and send it for approval again.");
    expect(s.link("Edit and resubmit")).toBeTruthy();
  });

  it("who may not change it is offered no working edit button", async () => {
    me.may = false;
    const s = await status("application", REAL.sent_back.record.id, REAL.sent_back, true);
    expect(s.page()).toContain("Second Admin asked for changes");
    expect(s.link("Edit and resubmit")).toBeNull();
  });

  it("a refused agent reads as refused, by whom and why, not as waiting", async () => {
    const s = await status("agent", REAL.refused.record.id, REAL.refused, false);
    expect(s.page()).toMatch(/Refused Agent by Second Admin · .+: test: not this quarter/);
    expect(s.page()).toContain("It no longer works.");
    // Its use case is a record of its own, and still waits.
    expect(s.page()).toContain("Waiting Use case approved");
    expect(s.page()).not.toMatch(/Waiting Agent|Approve\b/);
  });

  it("a retired one whose request can't be read says retired, not waiting", async () => {
    const s = await status("agent", REAL.refused.record.id, { record: REAL.refused.record, case: REAL.refused.case }, false);
    expect(s.page()).toContain("Retired Agent");
    expect(s.page()).not.toMatch(/Waiting Agent|Approve\b/);
  });
});

describe("a rejected app elsewhere", () => {
  const w = pageOf(REAL.rejected.record);
  const row = { id: w.id, name: w.name, owner: "", kind: "chatbot", register: w, application: null, attached: null, app: null, acceptance: null, halves: {} } as unknown as AppRow;

  it("the Keys tab says rejected, by whom and why", async () => {
    serve({});
    screen = await open(createElement(RecordRows, { w }));
    expect(screen.page()).toMatch(/Approval Rejected by Second Admin · .+: test-reject/);
    expect(screen.page()).not.toContain("Waiting");
  });

  it("Waiting for approval does not list it; its chip still reads Rejected", () => {
    expect(rowsFor([row], "approval")).toEqual([]);
    expect(rowsFor([row], "all")).toEqual([row]);
    expect([waitingApproval(row), unapprovedWord(row)]).toEqual([true, "Rejected"]);
    const waits = { ...row, register: pageOf({ ...REAL.rejected.record, approval: { state: "awaiting" } }) } as AppRow;
    expect(rowsFor([waits], "approval")).toEqual([waits]);
  });

  it("Connect says rejected first, by whom and why", async () => {
    screen = await open(createElement("div", null, headline(REAL.rejected.connect as unknown as ConnectPage)));
    expect(screen.page()).toMatch(/^Rejected by Second Admin, .+: test-reject\. Its calls are refused\. Change its policy and send it for approval again\.$/);
  });
});
