import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { RetrievalAccess } from "@/lib/api/pending";

/* Closing a store or taking access away needs `run`; opening one wider needs `configure`, as the addresses decide it. */

const who = vi.hoisted(() => ({ permissions: [] as string[] }));
const door = vi.hoisted(() => ({ answer: null as unknown }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(""), useRouter: () => ({ replace() {}, push() {}, prefetch() {} }), usePathname: () => "/" }));
vi.mock("@/lib/use-session", async (real) => ({ ...(await real<typeof import("@/lib/use-session")>()), useSession: () => ({ session: { permissions: who.permissions, roles: [], appRoles: ["Operator"] }, loaded: true }) }));
vi.mock("@/components/pending", async (real) => ({ ...(await real<typeof import("@/components/pending")>()), useDoor: () => ({ answer: door.answer, reload() {} }) }));

const setting = vi.hoisted(() => ({ status: "ready", value: "allow" as string | null }));
vi.mock("@/components/shell/resource", async (real) => ({
  ...(await real<typeof import("@/components/shell/resource")>()),
  useResource: (path: string | null, read: (b: unknown) => unknown) =>
    path === "/api/controls/settings" ? { status: setting.status, data: setting.status === "ready" ? read({ controls: setting.value ? [{ key: "retrieval_use_case", value: setting.value }] : [] }) : undefined } : { status: "loading", data: undefined },
}));

const { RetrievalAccessView } = await import("@/components/retrieval-access");
const { ChangeDialog, widens } = await import("@/components/retrieval-access-dialog");

const grant = { agent: "a1", name: "Triage", store: "s2", granted: ["read"], revoked: ["read"] };
const data = {
  stores: [
    { id: "s1", name: "Policies", kind: "knowledge namespace", retrieval: "disabled", reason: "a bad source" },
    { id: "s2", name: "Manuals", kind: "knowledge namespace", retrieval: "enabled" },
  ],
  grants: [grant, { agent: "a2", name: "Review", store: "s2", granted: ["read"], revoked: [] }],
  history: [],
} as unknown as RetrievalAccess;

/** Whether the button with this label is off, in the markup. Fails when there is no such button. */
function off(html: string, label: string): boolean {
  const found = [...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].filter((m) => m[2].replace(/<[^>]+>/g, "").trim() === label);
  expect(found.length, label).toBeGreaterThan(0);
  return found.every((m) => m[1].includes('aria-disabled="true"'));
}

describe("who may open a store", () => {
  it("an Operator can stop and narrow, and sees why giving back and switching on are off", () => {
    door.answer = { state: "ok", data };
    who.permissions = ["view", "run"];
    const operator = renderToStaticMarkup(<RetrievalAccessView />);
    expect(off(operator, "Switch back on")).toBe(true);
    expect(off(operator, "Switch retrieval off")).toBe(false);
    expect(off(operator, "Use cases")).toBe(false);
    expect(operator).toContain("Needs the &quot;configure&quot; permission");
    who.permissions = ["view", "run", "configure"];
    expect(off(renderToStaticMarkup(<RetrievalAccessView />), "Switch back on")).toBe(false);
  });

  it("the question asked before a change follows the same rule", () => {
    who.permissions = ["view", "run"];
    const asked = (act: Parameters<typeof ChangeDialog>[0]["act"]) => renderToStaticMarkup(<ChangeDialog act={act} data={data} busy={false} onConfirm={() => {}} onClose={() => {}} />);
    expect(off(asked({ what: "restore", grant: data.grants[0] }), "Restore access")).toBe(true);
    expect(off(asked({ what: "restore-all", agent: "a1" }), "Restore all access")).toBe(true);
    expect(off(asked({ what: "enable", store: data.stores[0] }), "Switch back on")).toBe(true);
    expect(off(asked({ what: "revoke", grant: data.grants[1] }), "Revoke access")).toBe(false);
    expect(off(asked({ what: "disable", store: data.stores[1] }), "Switch retrieval off")).toBe(false);
  });

  it("a list is wider when it adds a use case or allows any, whatever it takes off", () => {
    expect(widens(["a"], ["a", "b"])).toBe(true);
    expect(widens(["a", "b"], ["a", "c"])).toBe(true);
    expect(widens(["a"], [])).toBe(true);
    expect(widens(["a", "b"], ["b"])).toBe(false);
    expect(widens([], ["a"])).toBe(false);
  });

  it("beside named use cases, says whether apps with none can still read the store, and only what the control says", () => {
    const STILL = "Apps with no use case can still read it if it&#x27;s in their policy.";
    const UNKNOWN = "Couldn&#x27;t check whether apps with no use case can read it.";
    who.permissions = ["view", "run"];
    const named = { ...data.stores[1], use_cases: [{ id: "uc-1", name: "Payroll" }] };
    const seen = (stores: unknown[], status: string, value: string | null) => {
      Object.assign(setting, { status, value });
      door.answer = { state: "ok", data: { ...data, stores } };
      const page = renderToStaticMarkup(<RetrievalAccessView />);
      door.answer = { state: "ok", data: { use_cases: [] } };
      const dialog = renderToStaticMarkup(<ChangeDialog act={{ what: "use-cases", store: stores[0] as (typeof data.stores)[number] }} data={data} busy={false} onConfirm={() => {}} onClose={() => {}} />);
      return [page, dialog].map((html) => [html.includes(STILL), html.includes(UNKNOWN)]);
    };
    expect(seen([named], "ready", "allow")).toEqual([[true, false], [true, false]]);
    expect(seen([named], "ready", "refuse")).toEqual([[false, false], [false, false]]);
    expect(seen([named], "error", null)).toEqual([[false, true], [false, true]]);
    expect(seen([named], "ready", null)).toEqual([[false, true], [false, true]]);
    expect(seen([named], "loading", null)).toEqual([[false, false], [false, false]]);
    expect(seen([data.stores[1]], "ready", "allow")).toEqual([[false, false], [false, false]]);
  });
});
