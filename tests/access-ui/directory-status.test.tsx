import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * W3-access-ui-36: the Directory page over the directory doors' answers, recorded against dev/standins/graph.py by
 * fixtures/record_directory_answers.py in a scratch copy of directory's workspace: never configured, a good run, a run that
 * waited on a 429, a failed run; Run now's 202, its 409 while a round runs, its 409 when not configured, the auditor's 403.
 */

let roles: { permissions: string[]; appRoles: string[] } = { permissions: ["view", "identity", "iam"], appRoles: ["platform_admin"] };
vi.mock("@/lib/use-session", () => ({ useSession: () => ({ loaded: true, session: roles }) }));
vi.mock("@/components/drill", () => ({
  DrillModal: ({ title, children }: { title: string; children: unknown }) => createElement("div", { role: "dialog", "aria-label": title }, children as never),
}));

import { directoryStatusOf, readDirectoryStatus, runDirectoryNow } from "@/lib/api/access-ui";
import { StatusCard, RunNowDialog, runNowOff } from "@/components/access/directory/status";
import { ReasonProvider } from "@/components/access/editor/reason";

const HERE = path.join(__dirname);
const A = JSON.parse(readFileSync(path.join(HERE, "fixtures", "directory-answers.json"), "utf8")) as Record<string, { status: number; body: unknown }>;
const answer = (name: string) => vi.fn(async () => new Response(JSON.stringify(A[name].body), { status: A[name].status, headers: { "content-type": "application/json" } }));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
/** The recorded answers predate `scheduled`; these tests read them as once something runs the sync. */
const scheduled = (name: string) => directoryStatusOf({ ...(A[name].body as object), scheduled: true });
const card = (name: string) => text(renderToStaticMarkup(createElement(StatusCard, { s: scheduled(name) })));

afterEach(() => {
  vi.unstubAllGlobals();
  roles = { permissions: ["view", "identity", "iam"], appRoles: ["platform_admin"] };
});

describe("W3-access-ui-36: the Entra sync's status, from the recorded answers", () => {
  it("W3-access-ui-36: never run: configured, the credential's kind only, no round yet, Run now on", async () => {
    vi.stubGlobal("fetch", answer("status_configured_never_run"));
    const r = await readDirectoryStatus();
    expect(r.state).toBe("ok");
    const t = card("status_configured_never_run");
    expect(t).toContain("client secret, held in the vault");
    expect(t).toContain("every 60 minutes");
    expect(t).toContain("No round has run yet.");
    expect(t).toContain("Last success Never");
    expect(t).not.toMatch(/entra-graph-secret|delta/i);
    expect(runNowOff({ state: "ok", data: scheduled("status_configured_never_run") })).toBeNull();
  });

  it("W3-access-ui-36: not configured: the service's sentence as one line, Run now off with it, no credential shown", () => {
    const s = directoryStatusOf(A.status_not_configured.body);
    const t = card("status_not_configured");
    expect(t).toContain("Not configured");
    expect(t).toContain(s.reason!);
    expect(t).not.toContain("Credential");
    expect(runNowOff({ state: "ok", data: s })).toBe(s.reason);
  });

  it("W3-access-ui-36: a good run: succeeded, by whom, the counts", () => {
    const t = card("status_good");
    expect(t).toContain("In step");
    expect(t).toMatch(/Last round Succeeded \d{4}-\d\d-\d\d \d\d:\d\d:\d\d UTC/);
    expect(t).toContain("3 seen · 3 created · 0 updated · 0 disabled · 0 flagged");
    expect(t).not.toContain("429");
  });

  it("W3-access-ui-36: a run that waited on Graph's 429 says how long", () => {
    const t = card("status_throttled");
    expect(t).toContain("Graph asked Saros to wait (429): 1 s in all.");
    expect(t).toContain("Succeeded");
  });

  it("W3-access-ui-36: a failed run: the plain reason with what to do", () => {
    const t = card("status_failed");
    expect(t).toContain("Failed");
    expect(t).toContain("User.Read.All");
    expect(t).toContain("an Entra administrator");
  });

  it("W3-access-ui-36: while a round runs, Run now is off and says so", () => {
    const s = scheduled("status_running");
    expect(s.running).toBe(true);
    expect(runNowOff({ state: "ok", data: s })).toBe("A round is running now; its result shows here when it ends.");
  });
});

describe("F121: while nothing runs the sync, the page claims no round", () => {
  it("shows Not running, no interval and no next round, and Run now is off", () => {
    for (const name of ["status_configured_never_run", "status_good", "status_run_requested"]) {
      const s = directoryStatusOf(A[name].body);
      expect(s.scheduled).toBe(false);
      const t = text(renderToStaticMarkup(createElement(StatusCard, { s })));
      expect(t).toContain("Not running");
      expect(t).toContain("Next round None");
      expect(t).not.toMatch(/every \d+ minutes|In step|asked for at/);
      expect(runNowOff({ state: "ok", data: s })).toBe("Nothing on this deployment runs the sync yet.");
    }
  });
});

describe("W3-access-ui-36: Run now", () => {
  it("W3-access-ui-36: sends POST /api/directory/run with the reason and reads the 202", async () => {
    const f = answer("run_now_accepted");
    vi.stubGlobal("fetch", f);
    const r = await runDirectoryNow(" RITM0042700 ");
    expect(r).toEqual({ state: "ok", data: { run_requested_at: (A.run_now_accepted.body as { run_requested_at: string }).run_requested_at } });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(url)).toMatch(/\/api\/directory\/run$/);
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ reason: "RITM0042700" });
  });

  it("W3-access-ui-36: a round already running: the service's sentence", async () => {
    vi.stubGlobal("fetch", answer("run_now_busy"));
    const r = await runDirectoryNow("");
    expect(r.state).toBe("error");
    expect(r.state === "error" && r.message).toContain("a directory sync round is running now");
  });

  it("W3-access-ui-36: not configured: the service's sentence naming the settings", async () => {
    vi.stubGlobal("fetch", answer("run_now_not_configured"));
    const r = await runDirectoryNow("");
    expect(r.state === "error" && r.message).toContain("ENTRA_SYNC_CLIENT_ID");
  });

  it("W3-access-ui-36: 404 and 501 read as not available, with Run now off", async () => {
    for (const status of [404, 501]) {
      vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: status === 404 ? "this service has no address GET /api/directory/status" : "not built" }), { status, headers: { "content-type": "application/json" } })));
      const r = await readDirectoryStatus();
      expect(r).toEqual({ state: "unavailable", method: "GET", path: "/api/directory/status", status });
      expect(runNowOff(r)).toBe(`Not available on this service yet: GET /api/directory/status answered ${status}.`);
    }
  });

  it("W3-access-ui-36: the auditor reads the status; the dialog's Run now is off for them (the service answers 403 needs iam)", () => {
    roles = { permissions: ["view", "identity"], appRoles: ["auditor"] };
    expect((A.status_good_auditor.body as { configured: boolean }).configured).toBe(true);
    expect(A.run_now_auditor_refused).toEqual({ status: 403, body: expect.objectContaining({ needs: "iam" }) });
    const html = renderToStaticMarkup(createElement(ReasonProvider, null, createElement(RunNowDialog, { onClose: () => {}, onDone: () => {} })));
    const run = html.match(/<button[^>]*>(?:(?!<\/button>)[\s\S])*Run now(?:(?!<\/button>)[\s\S])*<\/button>/)![0];
    expect(run).toContain('aria-disabled="true"');
    expect(run).toContain("Needs the &quot;iam&quot; permission");
  });

  it("W3-access-ui-36: the fixture names no person: role addresses at example.com only", () => {
    const raw = JSON.stringify(A);
    for (const m of raw.match(/[\w.+-]+@[\w.-]+/g) ?? []) expect(m).toMatch(/@example\.com$/);
  });
});
