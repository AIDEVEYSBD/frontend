import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/drill", async (real) => ({ ...(await real<object>()), DrillModal: (p: { title: ReactNode; subtitle?: ReactNode; children: ReactNode; foot?: ReactNode; actions?: ReactNode }) => <div>{p.title}{p.subtitle}{p.actions}{p.children}<footer>{p.foot}</footer></div> }));

import { RequestsView } from "@/components/add/entry";
import { draftOf } from "@/components/add/flow";
import { RequestView } from "@/components/add/request-view";
import { ApplicationDashboard } from "@/components/application-dashboard";
import { halfLine, joinRows } from "@/components/apps/rows";
import { ApproveDialog } from "@/components/approve";
import { MissingDialog } from "@/components/inbox/answer-dialog";
import { notReadableLine } from "@/components/inbox/inbox-page";
import { serviceItems } from "@/components/inbox/model";
import { readRequests, requestOf } from "@/lib/api/add-requests";
import { openItem } from "@/lib/api/approvals-ui";
import { applicationOf } from "@/lib/api/l4";
import { gateOf, inboxOf } from "@/lib/api/l5";
import { servedAccess } from "@/lib/gates";
import { ToastProvider } from "@/components/kit/Toast";
import { start, wire } from "./add/world";

/** The service's answers for a record it could not read, in the shapes tests/connect/test_bad_records.py holds it to. */

const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const buttons = (h: string) => [...h.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((m) => text(m[1]));
const answers = (body: unknown) => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })));
afterEach(() => vi.unstubAllGlobals());

const POLICY = "Its policy could not be read, so its calls are not served. Save the policy again.";
const APP = {
  id: "bad-policy", name: "Bad policy", class: "chatbot", source: "application", owner: "Asha Rao", autonomy: "L1", key_prefix: "ak_1", blocked: false, block: null,
  policy: null, unreadable: POLICY, created_at: "2026-12-23T00:00:00Z", created_by: { email: "asha@example.com" }, updated_at: null, removed_at: null, removed_by: null, policy_digest: null, state: "approved",
  approval: null, enforcement: { mode: null, chosen: false, exceptions: [], line: POLICY }, daily_limit: null,
};

describe("an application whose policy could not be read", () => {
  const app = applicationOf(APP);
  it("stands on its page and in its record with the sentence, and no policy made up", () => {
    for (const inRecord of [undefined, "policy", "activity"] as const) {
      const said = text(renderToStaticMarkup(<ToastProvider><ApplicationDashboard id={app.id} given={app} inRecord={inRecord} /></ToastProvider>));
      expect(said, String(inRecord)).toContain(POLICY);
      expect(said, String(inRecord)).not.toMatch(/no rate limit|No limit|no budget|No budget|None in its policy|internal|admitted|Try it|Answers in the console/);
    }
  });
  it("says so in the list of apps, and a whole one beside it doesn't", () => {
    const whole = applicationOf({ ...APP, id: "whole", unreadable: undefined, policy: { models: ["m"], knowledge_stores: [], data_class: "internal", rate_per_minute: null, budget: null } });
    const none = { rows: [], scoped: false } as never;
    const rows = joinRows({ rows: [app, whole].map((a) => ({ id: a.id, name: a.name, kind: "application", owner: "" })), scoped: false } as never, { rows: [app, whole], scoped: false } as never, none, none, null);
    expect(rows.map(halfLine)).toEqual([POLICY, ""]);
    expect(applicationOf({ ...APP, unreadable: undefined }).unreadable).toBe("Its policy could not be read.");
  });
});

const GATE = "What this run waits for could not be read, so it cannot be answered. An operator can stop the run.";
const PENDING = { run: "run-1", agent: "badgate", node: "", asks: GATE, next: { approve: GATE, refuse: GATE }, unreadable: GATE, waiting_since: "2026-12-23T00:00:00Z" };
const ITEM = { kind: "run_gate", id: "run-1", title: GATE, subject: { type: "run", id: "run-1", name: "badgate" }, asked_by: null, asked_at: "2026-12-23T00:00:00Z", deadline: null, permission: "approve", decisions: ["approve", "reject"], can_answer: false, why_not: GATE, detail: { gate: PENDING }, source_path: "/api/approvals" };

describe("a run gate that could not be read", () => {
  it("opens its sentence from Approvals, with nothing to approve or refuse", async () => {
    answers({ pending: [PENDING], count: 1, closed: [] });
    const [item] = serviceItems([ITEM]);
    const opened = await openItem(item);
    expect([opened.gate, opened.missing]).toEqual([undefined, GATE]);
    const html = renderToStaticMarkup(<MissingDialog item={item} why={opened.missing!} onClose={() => {}} />);
    expect(text(html)).toContain(GATE);
    expect(buttons(html).join()).not.toMatch(/Approve|Refuse/);
  });
  it("does the same where a page opens the gate itself, also among several", () => {
    const gate = gateOf(PENDING);
    const html = renderToStaticMarkup(<ToastProvider><ApproveDialog gates={[gate]} onClose={() => {}} onAnswered={() => {}} /></ToastProvider>);
    expect(text(html)).toContain(GATE);
    expect(buttons(html).join()).not.toMatch(/Approve|Refuse/);
    expect(servedAccess([gateOf({ ...PENDING, run: "run-2", unreadable: undefined }), gate], { state: "failed", message: "" } as never)).toMatchObject({ ok: false, lines: [`run-1: ${GATE}`] });
  });
  it("counts the runs whose kept answers could not be read", () => {
    expect(notReadableLine(inboxOf({ pending: [], closed: [], closed_not_readable: ["run-9"] }).closed_not_readable)).toBe("The answers kept on 1 run could not be read, so they are not listed: run-9.");
    expect(notReadableLine(inboxOf({ pending: [], closed: [] }).closed_not_readable)).toBe("");
  });
});

const ASKED = "What this asks for could not be read, so it cannot be approved.";
const BAD = wire({
  digest: "", unreadable: ASKED, sent: { agent: null }, shows: {}, in_the_way: [], can_approve: [], asked_by: null, connect_ref: null,
  you: { can_edit: true, can_send: false, can_withdraw: true, can_approve: true, why_not: "" },
});

describe("a request whose content could not be read", () => {
  it("is listed with its sentence beside the others", async () => {
    answers({ requests: [BAD, wire({ id: "r-9", name: "Whole one", connect_ref: null })] });
    const said = text(renderToStaticMarkup(<RequestsView list={await readRequests()} error="" shown={new Set()} onOpen={() => {}} />));
    for (const t of ["Invoice triage", ASKED, "Whole one"]) expect(said).toContain(t);
    expect(said.split(ASKED)).toHaveLength(2);
  });
  it("opens with what is known, and offers no approval, refusal or edit", () => {
    for (const r of [requestOf(BAD), requestOf({ ...BAD, kind: "webapp", sent: { webapp: null } }), requestOf({ ...BAD, digest: null, unreadable: undefined })]) {
      const html = renderToStaticMarkup(<RequestView r={r} onClose={() => {}} onEdit={() => {}} onAgain={() => {}} onNow={() => {}} />);
      expect(text(html)).toContain(ASKED);
      expect(text(html)).toContain("could not be read");
      expect(text(html)).not.toMatch(/No daily limit|Any model offered|Nobody can approve it yet/);
      expect(buttons(html)).toEqual(["Withdraw"]);
      expect(() => draftOf(r, start)).not.toThrow();
    }
  });
});

describe("a session answer without the person's roles or rights", () => {
  const SESSION = { signedIn: true, sso: true, mode: "sso", via: "iap", sub: "s", name: "Asha Rao", email: "asha@example.com", initials: "AR", roles: [], appRoles: ["auditor"], permissions: ["view"], disabled: false };
  const read = async (over: object) => {
    vi.resetModules();
    answers({ ...SESSION, ...over });
    return (await import("@/lib/use-session")).loadSession();
  };
  it("assumes no right in the browser: no session without rights, no role made up without roles", async () => {
    expect(await read({})).toMatchObject({ permissions: ["view"], appRoles: ["auditor"] });
    expect(await read({ permissions: null })).toBeNull();
    expect(await read({ appRoles: null })).toMatchObject({ permissions: ["view"], appRoles: [], rolesUnread: true });
  });
  it("and on the server", async () => {
    let body: object = {};
    vi.doMock("@/lib/forward", () => ({ forward: async () => new Response(JSON.stringify(body), { status: 200 }) }));
    const { NO_RIGHTS_READ, checkSession } = await import("@/lib/session-check");
    const ask = (over: object) => ((body = { ...SESSION, ...over }), checkSession("http://service.test", "", new Headers()));
    expect(await ask({ permissions: null })).toEqual({ kind: "failed", why: NO_RIGHTS_READ });
    expect(await ask({ appRoles: null })).toMatchObject({ kind: "in", session: { appRoles: [], rolesUnread: true } });
    expect(await ask({})).toMatchObject({ kind: "in", session: { appRoles: ["auditor"] } });
  });
});
