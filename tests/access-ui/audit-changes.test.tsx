import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readAuditEvents } from "@/lib/api/access-ui";
import { allowedWords, AuditRow } from "@/components/audit-changes";
import { AREAS, barredPage, mayAnswerAnything, visibleAreas } from "@/components/shell/nav";
import { loadSession } from "@/lib/use-session";

afterEach(() => vi.unstubAllGlobals());

const EVENT = { id: 7, at: "2026-12-23T01:00:00Z", action: "knowledge source added", allowed: false, actor: { kind: "person", sub: "s", email: "a@example.com" }, subject: null, method: "POST", path: "/api/knowledge/sources", permission: "configure", request_id: "r-1", detail: { store: "x" } };

describe("the audit log for an auditor (audit.read)", () => {
  it("reads the trail's own door, refused only when asked, from the cursor", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ events: [EVENT], count: 9, next: "7" }), { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", f);
    const r = await readAuditEvents({ refused: true, before: "8" });
    expect(r).toMatchObject({ state: "ok", data: { count: 9, next: "7", events: [{ id: 7, actor: "a@example.com", allowed: false }] } });
    expect(String((f.mock.calls[0] as unknown[])[0])).toMatch(/\/api\/audit\/events\?limit=100&allowed=false&before=8$/);
    if (r.state !== "ok") return;
    const html = renderToStaticMarkup(createElement(AuditRow, { e: r.data.events[0], onOpen: () => {} }));
    for (const t of ["Knowledge source added", "a@example.com", "POST /api/knowledge/sources"]) expect(html).toContain(t);
  });
  it("evidence found changed reads as something that happened, never as refused or allowed", () => {
    const found = { id: 9, at: EVENT.at, action: "evidence changed or removed", allowed: true, actor: "platform", subject: "", method: "", path: "", permission: "", requestId: "", detail: {} };
    expect(allowedWords(found)).toBe("No, but it happened");
    expect(allowedWords({ action: "evidence tampering refused", allowed: false })).toBe("No");
    expect(allowedWords({ action: "limits changed", allowed: true })).toBe("Yes");
    const html = renderToStaticMarkup(createElement(AuditRow, { e: found, onOpen: () => {} }));
    expect(html).toContain("Evidence changed or removed");
    expect(html).not.toMatch(/refused/i);
    expect(html).toBe(renderToStaticMarkup(createElement(AuditRow, { e: { ...found, allowed: false }, onOpen: () => {} })));
  });
  it("a refusal keeps its status, which is what shows the older list instead", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "needs audit.read", needs: "audit.read" }), { status: 403, headers: { "content-type": "application/json" } })));
    expect(await readAuditEvents({})).toMatchObject({ state: "error", status: 403 });
  });
  it("Audit log and the identity pages open to audit.read; Audit log to identity too, and it leaves the menu for a person with neither", () => {
    const holds = (...have: string[]) => (p: string) => have.includes(p);
    const auditor = holds("view", "audit.read");
    const paths = (can: (p: string) => boolean) => visibleAreas(can).flatMap((a) => a.pages.map((p) => p.href));
    expect(barredPage("/audit-log", null, "", auditor)).toBeNull();
    for (const p of AREAS.find((a) => a.id === "access")!.pages) expect(barredPage(p.href, null, "", auditor), p.href).toBeNull();
    expect(paths(holds("view", "identity"))).toContain("/audit-log");
    expect(barredPage("/audit-log", null, "", holds("view", "identity"))).toBeNull();
    expect(paths(holds("view", "run", "approve"))).not.toContain("/audit-log");
    expect(barredPage("/audit-log", null, "", holds("view", "run"))?.label).toBe("Audit log");
    expect(paths(holds("view"))).not.toContain("/access/users");
    expect(paths(holds("view", "identity"))).toContain("/access/users");
  });
  it("the session's reads open pages through can(), and make nobody look able to answer or change", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ signedIn: true, permissions: ["view"], reads: ["audit.read"] }), { status: 200, headers: { "content-type": "application/json" } })));
    const s = await loadSession(true);
    expect(s?.reads).toEqual(["audit.read"]);
    expect(s?.permissions).toEqual(["view"]);
    expect(mayAnswerAnything(s!.permissions)).toBe(false);
  });
});
