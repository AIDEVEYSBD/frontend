import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readAuditEvents } from "@/lib/api/access-ui";
import { AuditRow } from "@/components/audit-changes";
import { AREAS, barredPage } from "@/components/shell/nav";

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
  it("a refusal keeps its status, which is what shows the older list instead", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "needs audit.read", needs: "audit.read" }), { status: 403, headers: { "content-type": "application/json" } })));
    expect(await readAuditEvents({})).toMatchObject({ state: "error", status: 403 });
  });
  it("the page is open to a person holding view; the identity pages stay closed without identity", () => {
    const view = (p: string) => p === "view";
    expect(barredPage("/audit-log", null, "", view)).toBeNull();
    for (const p of AREAS.find((a) => a.id === "access")!.pages) expect(barredPage(p.href, null, "", view), p.href).not.toBeNull();
  });
});
