import { readFileSync } from "node:fs";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: () => {} }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/use-session", () => ({ useSession: () => ({ loaded: true, session: { permissions: ["view"] }, can: (p: string) => p === "view" }) }));
vi.mock("@/components/pending", async (real) => ({ ...(await real<object>()), useDoor: () => ({ answer: { state: "ok", data: { use_cases: [] } }, reload: () => {} }) }));

import { LimitsList } from "@/components/security/limits";
import { mayReadFrame } from "@/lib/accent-server";
import { CHECK_PATH } from "@/lib/idle";
import { detectionLook, limitsOf, noAccessToRead } from "@/lib/api/security-ui";

const list = (over: object) => {
  const got = limitsOf({ items: [], scoped: false, in_policies: [{ workload_id: "sast", name: "SAST", kind: "agent", metric: "cost_usd", amount: 100, window: "day", used: 2.5, ...over }] })!;
  return renderToStaticMarkup(h(LimitsList, { items: got.items, policies: got.policies, scoped: false, onEdit: () => {} }));
};

describe("Run limits lists what the apps' own policies hold", () => {
  it("with what each used and a link to where it is changed", () => {
    const text = list({});
    expect(text).not.toContain("No limit is set");
    expect(text).toMatch(/SAST[\s\S]*\$2\.50?[\s\S]*\$100/);
    expect(text).toContain('href="/workloads/sast?tab=policy"');
  });
  it("and never a 0 for what is not known", () => {
    expect(list({ used: null })).toContain("unknown");
    expect(list({ amount: null, used: null })).toContain("could not be read");
  });
  it("and Dashboards says only that the deployment has no budget", () => {
    expect(readFileSync("components/dashboards.tsx", "utf8")).not.toContain("spend is not capped");
  });
});

describe("somebody with no role in Saros", () => {
  it("is not asked for the frame's settings, nor for a page that needs a role while they are away", () => {
    expect(mayReadFrame({ permissions: [] })).toBe(false);
    expect(mayReadFrame({ permissions: [], reads: ["view"] })).toBe(true);
    expect(mayReadFrame({ permissions: ["view"] })).toBe(true);
    expect(readFileSync("app/layout.tsx", "utf8")).toContain("mayReadFrame(seed)");
    expect(CHECK_PATH).toBe("/api/connect/mine");
  });
  it("opening a page is on record in ordinary words, and any other refusal stays red", () => {
    const d = { action: "refused", family: "access", source: "authz_decisions", detail: { app: "saros", action: "view" } };
    expect(detectionLook(d)).toEqual({ label: "no access", tone: "neutral" });
    for (const other of [{ ...d, detail: { app: "saros", action: "approve" } }, { ...d, detail: { app: "desk", action: "view" } }, { ...d, source: "events" }]) {
      expect(noAccessToRead(other)).toBe(false);
      expect(detectionLook(other).tone).toBe("err");
    }
  });
});

describe("the use cases after Add", () => {
  it("are read again when the page added something", async () => {
    const { RegisterUseCases } = await import("@/components/onboarding/register");
    const { UseCases } = await import("@/components/use-cases");
    // What the page counts up reaches the list, and the list reads again on it (an effect, so its source is read here).
    expect(RegisterUseCases({ rows: [], refresh: 3 })).toMatchObject({ type: UseCases, props: { refresh: 3 } });
    expect(readFileSync("components/use-cases.tsx", "utf8")).toMatch(/if \(refresh > 0\) reload\(\);\s*\}, \[refresh, reload\]\)/);
    expect(readFileSync("components/apps/page.tsx", "utf8")).toContain("refresh={tick}");
  });
});

describe("a policy change that could not be read", () => {
  it("opens with the service's line for it and no answer offered", async () => {
    const line = "what it changes could not be read";
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ id: "pc-1", target: { kind: "guardian", id: "" }, diff: {}, proposed: { a: 1 } }), { headers: { "content-type": "application/json" } })));
    const { openItem } = await import("@/lib/api/approvals-ui");
    const item = { kind: "policy_change", id: "pc-1", can_answer: false, why_not: "x", subject: { type: "guardian", id: "", name: "" }, source_path: "/api/policy/changes/pc-1", detail: { summary: [line] } };
    const got = await openItem(item as unknown as Parameters<typeof openItem>[0]);
    vi.unstubAllGlobals();
    expect(got.item.can_answer).toBe(false);
    expect(got.item.detail?.summary).toEqual([line]);
  });
});
