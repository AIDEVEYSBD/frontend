import { describe, expect, it, vi } from "vitest";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { App, Grant, Role, User } from "@/lib/api/access-ui";

/**
 * W3-access-ui-17 (QJ-F12): an auditor (view only) can change nothing in a grant's dialog or a custom role's dialog.
 * The grant dialog is the record with the read-only line; the role's boxes are off with that line and no Save or reason field, so the journey's
 * dialog check (tests/journeys/walk.py `dialog_verdict`) finds neither a usable field nor a held Save without Go to page.
 */
const session = { permissions: ["view"] as string[] };
vi.mock("@/lib/use-session", () => ({
  useSession: () => ({ session: { email: "auditor@example.com", sub: "sub-auditor", permissions: session.permissions, appRoles: ["auditor"] }, loaded: true, failure: null, can: () => true, signOut: async () => {} }),
}));
// The shared modal draws through a portal once mounted; here it is its frame: the title, its actions, the body and Go to page.
vi.mock("@/components/drill", async (orig) => ({
  ...(await orig<typeof import("@/components/drill")>()),
  DrillModal: ({ title, href, actions, children }: { title: ReactNode; href?: string; actions?: ReactNode; children: ReactNode }) =>
    createElement("div", { role: "dialog" }, createElement("h2", null, title), actions, children, href ? createElement("a", { href }, "Go to page") : null),
}));

const { GrantDetail } = await import("@/components/access/grants");
const { ReasonProvider } = await import("@/components/access/editor/reason");
const { RoleActionsDialog } = await import("@/components/access/apps");
const { UserModal } = await import("@/components/access/users");

const grant: Grant = {
  id: "g-1", principal: { kind: "user", id: "sub-analyst", label: "analyst@example.com" }, app: "sast", role: "analyst", actions: ["scan.read"],
  scopes: [], global: true, ticket: "RITM0001", grantedBy: "admin@example.com", grantedAt: "2026-12-01T09:00:00Z", expiresAt: "2027-03-01T23:59:59Z",
  reviewDueAt: "2027-01-15T23:59:59Z", reviewFlag: false, reviewedAt: null, reviewedBy: null, revokedAt: null, revokedBy: null, revokeReason: null,
  state: "live", requestId: null, breakGlassReason: null,
};
const app: App = { name: "sast", id: "app-sast", label: "SAST", workloadId: "sast", builtIn: false, roles: null, scopes: null,
  actions: [{ name: "scan.read", means: null }, { name: "scan.run", means: null }] };
const custom: Role = { name: "analyst", label: "Analyst", builtIn: false, actions: ["scan.read"] };
const NOW = Date.parse("2026-12-11T12:00:00Z");
const grantHtml = () => renderToStaticMarkup(createElement(GrantDetail, { grant, now: NOW, onClose: () => {}, onChanged: () => {} }));
const roleHtml = () => renderToStaticMarkup(createElement(ReasonProvider, null, createElement(RoleActionsDialog, { app, role: custom, onClose: () => {}, onDone: () => {} })));
const dateInputs = (html: string) => html.match(/<input[^>]*type="date"[^>]*>/g) ?? [];
const boxes = (html: string) => html.match(/<button[^>]*role="checkbox"[^>]*>/g) ?? [];
const READ_ONLY = 'Read-only: changing this needs the &quot;iam&quot; permission';

describe("W3-access-ui-17: an auditor can change nothing in the grant and role dialogs", () => {
  it("W3-access-ui-17: a grant's dialog gives the auditor the record and the read-only line, no date fields, Save or Revoke", () => {
    session.permissions = ["view"];
    const html = grantHtml();
    expect(dateInputs(html)).toHaveLength(0);
    expect(html).not.toMatch(/Save dates|>Revoke</);
    expect(html).toContain(READ_ONLY);
    // The dates are still read: they are the record's facts.
    expect(html).toMatch(/Expires[\s\S]*Review due/);
  });
  it("W3-access-ui-17: a custom role's action boxes are off for the auditor, with no Save and no reason field", () => {
    session.permissions = ["view"];
    const html = roleHtml();
    expect(boxes(html)).toHaveLength(2);
    for (const b of boxes(html)) expect(b).toMatch(/ disabled=""/);
    expect(html).toContain(READ_ONLY);
    expect(html).not.toContain("Save actions");
    expect(html.match(/<input|<textarea/g)).toBeNull();
  });
  it("W3-access-ui-17: with iam the same dialogs stay open to change", () => {
    session.permissions = ["view", "iam"];
    const g = grantHtml();
    expect(dateInputs(g)).toHaveLength(2);
    for (const i of dateInputs(g)) expect(i).not.toMatch(/ disabled=""/);
    expect(g).toContain("Save dates");
    const html = roleHtml();
    for (const b of boxes(html)) expect(b).not.toMatch(/ disabled=""/);
    expect(html).toContain("Save actions");
    expect(html).not.toContain(READ_ONLY);
  });
});

const person: User = { id: "u-1", subject: "sub-analyst", entraOid: null, entraTid: null, googleSub: "accounts.google.com:1", email: "analyst@example.com",
  name: "Analyst", state: "active", reviewFlag: true, held: null, createdAt: "2026-11-01T09:00:00Z", lastSeenAt: null, signIn: null };
const userHtml = () => renderToStaticMarkup(createElement(ReasonProvider, null, createElement(UserModal, { user: person, now: NOW, onClose: () => {}, onChanged: () => {} })));

describe("W3-access-ui-27: Users: an auditor's row modal offers no Reason or ticket field", () => {
  it("W3-access-ui-27: as the auditor the modal has no usable input, its actions are off with the reason, and one read-only line", () => {
    session.permissions = ["view"];
    const html = userHtml();
    expect(html.match(/<input|<textarea|<select/g)).toBeNull();
    expect(html).not.toContain("Reason or ticket");
    expect(html.match(new RegExp(READ_ONLY, "g"))).toHaveLength(1);
    for (const label of ["Grant access", "Link Entra id", "Clear review flag", "Disable"]) {
      const b = html.match(new RegExp(`<(?:button|a)[^>]*>(?:(?!</button>).)*${label}`))?.[0] ?? "";
      expect(b, label).toMatch(/aria-disabled="true"|disabled=""/);
    }
  });
  it("W3-access-ui-27: with iam the Reason or ticket field is there", () => {
    session.permissions = ["view", "iam"];
    const html = userHtml();
    expect(html).toContain('aria-label="Reason or ticket"');
    expect(html).not.toContain(READ_ONLY);
  });
});

describe("W3-access-ui-28: Decisions: the Explain dialog for an auditor", () => {
  it("W3-access-ui-28: every field of the Explain dialog has a stable accessible name, and its door is a GET", async () => {
    session.permissions = ["view"];
    const { ExplainDialog } = await import("@/components/access/decisions");
    const { AUTHZ } = await import("@/lib/api/access-ui");
    const html = renderToStaticMarkup(createElement(ExplainDialog, { onClose: () => {} }));
    // Who, app, action and where are pickers over what the service knows (named groups); a record's kind and id is typed.
    const groups = [...html.matchAll(/role="group" aria-label="([^"]+)"/g)].map((m) => m[1]);
    expect(groups).toEqual(["Principal", "App", "Action", "Scope"]);
    const inputs = html.match(/<input[^>]*>/g) ?? [];
    expect(inputs.map((i) => i.match(/aria-label="([^"]+)"/)?.[1])).toEqual(["Resource"]);
    expect(AUTHZ.explain.method).toBe("GET");
  });
});

describe("W3-access-ui-27 (j7 /access/users): a row opener is named by the text it shows", () => {
  it("W3-access-ui-27: RowOpen has no aria-label that hides its text; what it opens is its title", async () => {
    const { RowOpen } = await import("@/components/access/parts");
    const html = renderToStaticMarkup(createElement(RowOpen, { label: "Open the grant of auditor on saros", onOpen: () => {}, children: "saros" }));
    expect(html).not.toMatch(/aria-label=/);
    expect(html).toContain('title="Open the grant of auditor on saros"');
    expect(html).toMatch(/>saros<\/button>/);
  });
});

describe("W3-access-ui-01 (j7 /iam): a roster drill-down holds no field to fill", () => {
  it("W3-access-ui-01: RosterDrill passes search={false} and IdentityRoster draws the search only when asked", async () => {
    const { readFileSync } = await import("node:fs");
    const iam = readFileSync(new URL("../../components/iam.tsx", import.meta.url), "utf-8");
    const roster = readFileSync(new URL("../../components/identity-roster.tsx", import.meta.url), "utf-8");
    expect(iam).toMatch(/<RosterDrill\s+key=\{rosterView\.n\}\s+search=\{false\}/);
    expect(roster).toContain("{search && <SearchBox value={filter.q}");
  });
});
