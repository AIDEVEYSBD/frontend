import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * Wave 3 verify round 1 (reports/w3-access-ui-verify-1.md): item 19's row-modal clause, the defects V1-02 (directory values
 * the deployment sets are locked with their source) and V1-03 (a person in the address who cannot be opened is said), and
 * the notes N2 and N3.
 */

vi.mock("@/lib/use-session", () => ({ useSession: () => ({ loaded: true, session: { permissions: ["view", "identity", "iam"], appRoles: ["platform_admin"] } }) }));
vi.mock("@/components/drill", async (actual) => ({
  ...(await actual<object>()),
  DrillModal: ({ title, children }: { title: string; children: unknown }) => createElement("div", { role: "dialog", "aria-label": title }, children as never),
}));

import { isRecordHref } from "@/components/drill";
import { directoryStatusOf, ssoWriteOf } from "@/lib/api/access-ui";
import { StatusCard, SOURCES } from "@/components/access/directory/status";
import { openFromAddress } from "@/components/access/users";
import { writeNoticeText } from "@/components/access/sso/apps";
import { deniedAppOf } from "@/components/access/sso/denied-app";

const ROOT = path.join(__dirname, "..", "..");
const src = (f: string) => readFileSync(path.join(ROOT, f), "utf8");
const D = JSON.parse(readFileSync(path.join(__dirname, "fixtures", "directory-answers.json"), "utf8")) as Record<string, { status: number; body: unknown }>;
const O = JSON.parse(readFileSync(path.join(__dirname, "fixtures", "sso-client-answers.json"), "utf8")) as Record<string, { status: number; body: unknown }>;
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const json = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));

afterEach(() => vi.unstubAllGlobals());

describe("W3-access-ui-19: every row button on Runs opens a modal with Go to page", () => {
  it("W3-access-ui-19: each modal a Runs row opens is a record modal with an href it accepts, so its card draws Go to page", () => {
    const runs = src("components/runs.tsx");
    const opened = [...runs.matchAll(/\.open\(\(close\) => <(\w+)([^>]*)\/>\)/g)];
    expect(opened.length).toBeGreaterThan(0);
    for (const [, tag, props] of opened) {
      expect(tag, "a row opens shell's RecordModal").toBe("RecordModal");
      const href = props.match(/href=\{`([^`]+)`\}/);
      expect(href, `${tag}${props} passes href`).not.toBeNull();
      // The row's href with a run id in place of the expression: a record kind, so RecordModal draws (it draws nothing otherwise).
      expect(isRecordHref(href![1].replace(/\$\{[^}]+\}/g, "run_1"))).toBe(true);
    }
    // Every other modal drawn by Runs that names a page passes it as href (DrillModal's Go to page).
    for (const m of runs.matchAll(/<RecordModal([^>]*)\/>/g)) expect(m[1]).toMatch(/href=/);
    // The card draws Go to page for any record with a console page.
    expect(src("components/assistant-cards.tsx")).toMatch(/Go to page/);
  });
});

describe("W3-access-ui-V1-02: directory values the deployment sets show as locked, with their source", () => {
  it("W3-access-ui-V1-02: the schedule, credential, tenant and App ID each name their setting", () => {
    const html = renderToStaticMarkup(createElement(StatusCard, { s: directoryStatusOf(D.status_configured_never_run.body) }));
    const t = text(html);
    expect(t).toContain("every 60 minutes Set by your deployment (ENTRA_SYNC_MINUTES)");
    expect(t).toContain(`Set by your deployment (${SOURCES.credential})`);
    expect(t).toContain(`Set by your deployment (${SOURCES.tenant})`);
    expect(t).toContain(`Set by your deployment (${SOURCES.client})`);
    expect(html).toContain('data-locked="ENTRA_SYNC_MINUTES"');
    expect(html).toContain('data-locked="ENTRA_SYNC_TENANT_ID"');
  });

  it("W3-access-ui-V1-02: not configured, the schedule is still the deployment's", () => {
    const t = text(renderToStaticMarkup(createElement(StatusCard, { s: directoryStatusOf(D.status_not_configured.body) })));
    expect(t).toContain("Set by your deployment (ENTRA_SYNC_MINUTES)");
    expect(t).not.toContain(`Set by your deployment (${SOURCES.credential})`);
  });
});

describe("W3-access-ui-V1-03: ?user=<id> that cannot be opened says why", () => {
  it("W3-access-ui-V1-03: an unknown person: the service's sentence, not a silent list", async () => {
    vi.stubGlobal("fetch", json(404, { error: "there is no user 'u_gone'" }));
    expect(await openFromAddress("u_gone")).toEqual({ error: "The person in the address (u_gone) could not be opened: there is no user 'u_gone' (404 from GET /api/authz/users/{id})" });
  });

  it("W3-access-ui-V1-03: a door the service does not serve reads not available; a network failure names itself", async () => {
    vi.stubGlobal("fetch", json(404, { detail: "Not Found" }));
    const r = await openFromAddress("u_1");
    expect("error" in r && r.error).toMatch(/^The person in the address \(u_1\) could not be opened: .*not available/i);
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }));
    const n = await openFromAddress("u_1");
    expect("error" in n && n.error).toMatch(/^The person in the address \(u_1\) could not be opened: /);
  });

  it("W3-access-ui-V1-03: the page shows the reason in its notice", () => {
    const users = src("components/access/users.tsx");
    expect(users).toMatch(/openFromAddress\(id\)\.then\(\(o\) => \{[\s\S]*?else setNotice\(\{ tone: "err", text: o\.error \}\)/);
    expect(users).not.toMatch(/readUserById\(id\)\.then\([^)]*r\.state === "ok"/);
  });
});

describe("notes N2 and N3", () => {
  it("N2 (W3-access-ui-35): next, url and redirect_uri alone give no app name", () => {
    expect(deniedAppOf({ next: "https://x.example.com" })).toBe("");
    expect(deniedAppOf({ url: "https://x.example.com", redirect_uri: "https://y.example.com" })).toBe("");
    expect(deniedAppOf({ app: "case-desk", next: "https://x.example.com" })).toBe("case-desk");
  });

  it("N3 (W3-access-ui-31): after a 202 the notice reads Waiting for a second person with the request id", () => {
    const w = ssoWriteOf(O.create_pending.body);
    expect(w.waiting).not.toBeNull();
    expect(writeNoticeText(w, "Case desk web registered.")).toBe(`${w.waiting!.summary} (request ${w.waiting!.id}).`);
    expect(writeNoticeText(w, "x")).toMatch(/^Waiting for a second person.* \(request [^)]+\)\.$/);
    expect(writeNoticeText(ssoWriteOf(O.create_public.body), "Case desk web registered.")).toBe("Case desk web registered.");
  });
});

describe("W3-access-ui-V1-13 (found under item 30): the window pick on Explore does not move while the page reads", () => {
  it("W3-access-ui-V1-13: Read again keeps one width, wide enough for its spinner, so the pick beside it stays put during a read", async () => {
    const explore = src("components/explore.tsx");
    const width = /export const READ_AGAIN_WIDTH = "min-w-\[(\d+)px\]";/.exec(explore);
    expect(width).not.toBeNull();
    // "Read again" measured 85.5 px idle in Chromium (83.4 px in Arial); its spinner adds 17 px: about 103 px while reading.
    expect(Number(width![1])).toBeGreaterThanOrEqual(104);
    expect(explore).toMatch(/<WindowPick [^>]*\/>\s*<Button size="sm" variant="solid" tone="neutral" loading=\{loading\} className=\{READ_AGAIN_WIDTH\} onClick=\{\(\) => setTick\(\(t\) => t \+ 1\)\}>\s*Read again/);
    const { Button } = await import("@/components/ui");
    const busy = renderToStaticMarkup(<Button loading className={`min-w-[${width![1]}px]`}>Read again</Button>);
    expect(busy).toContain(`min-w-[${width![1]}px]`);
  });
});

describe("W3-access-ui-V1-14: a link to the Evidence page with a journal key shows the key in the form", () => {
  it("W3-access-ui-V1-14: ?control= that names no catalogue control is placed in 'Or a control key'; the query does not change", async () => {
    const { placeAsked } = await import("@/lib/evidence");
    // the query the page sends is built by lib/assurance-words' packQuery (components/evidence.tsx imports it from there)
    const { packQuery, EMPTY_PACK_FORM } = await import("@/lib/assurance-words");
    const asked = { ...EMPTY_PACK_FORM, control: "gate" };
    const placed = placeAsked(asked, ["AF-HO-01", "AF-HO-02"]);
    expect(placed).toEqual({ ...EMPTY_PACK_FORM, control: "", key: "gate" });
    expect(packQuery(placed)).toEqual(packQuery(asked));
    // a catalogue control stays in the pick; a key already typed is not overwritten
    expect(placeAsked({ ...EMPTY_PACK_FORM, control: "AF-HO-01" }, ["AF-HO-01"])).toEqual({ ...EMPTY_PACK_FORM, control: "AF-HO-01" });
    expect(placeAsked({ ...EMPTY_PACK_FORM, control: "gate", key: "breaker" }, ["AF-HO-01"]).key).toBe("breaker");
    // the page places the form once the catalogue is read
    expect(src("components/evidence.tsx")).toMatch(/setCatalogue\(c\);\s*setForm\(\(f\) => placeAsked\(f, c\.controls\.map\(\(x\) => x\.id\)\)\);/);
  });
});
