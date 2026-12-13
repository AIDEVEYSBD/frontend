import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { stage, teardown, type Stage } from "./onboarding/stub-dom";
import type { Activity, Application } from "@/lib/api/l4";

// W3-onboarding-17: /applications' first load reads the register only. An application's activity (its metrics and
// newest conversation, two reads) is read when its row is opened or on "Read 30-day activity", so the first load does
// not grow with N, and a figure not read says "not read", never 0.
const app = (id: string): Application =>
  ({ id, name: `App ${id}`, class: "chatbot", source: "application", blocked: false, owner: "", autonomy: "", key_prefix: "", policy: { models: ["m"], knowledge_stores: [], data_class: "internal" } }) as unknown as Application;
const APPS = [app("a-1"), app("a-2"), app("a-3")];
const ACT: Activity = { last_seen: null, cost: 1.5, unpriced: 0, completions: 4, controls_fired: 2, unknown: false };

const reads = { register: 0, activity: [] as string[] };
vi.mock("@/lib/api/l4", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/api/l4")>();
  return {
    ...real,
    readRegister: async () => {
      reads.register += 1;
      return { rows: APPS, notBuilt: {} };
    },
    activityOf: async (id: string) => {
      reads.activity.push(id);
      return ACT;
    },
  };
});

const shown: { value: Record<string, unknown> } = { value: {} };
vi.mock("@/components/onboarding/use-applications", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/components/onboarding/use-applications")>();
  return { ...real, useApplicationsRegister: (...a: []) => (shown.value.mocked ? shown.value : real.useApplicationsRegister(...a)) };
});
vi.mock("@/lib/use-session", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/use-session")>();
  const session = { name: "Operator", email: "operator@example.com", sub: "sso:op", sso: true, roles: [], groups: [], appRoles: ["platform_admin"], permissions: ["view", "configure"] };
  return { ...real, useMachineOrigin: () => "", useSession: () => ({ session, loaded: true, failure: null, can: () => true, signOut: async () => {} }) };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/applications" }));

import { useApplicationsRegister, type ApplicationsRegister } from "@/components/onboarding/use-applications";
import { Applications } from "@/components/applications";

describe("the applications register's first load (W3-onboarding-17)", () => {
  let s: Stage;
  beforeEach(() => {
    reads.register = 0;
    reads.activity = [];
    shown.value = {};
    s = stage();
  });
  afterEach(() => teardown());

  it("loading 3 applications reads the register once and no activity; asking reads each application once", async () => {
    let view: ApplicationsRegister | null = null;
    const Probe = () => {
      view = useApplicationsRegister();
      return null;
    };
    s.mount(createElement(Probe));
    await s.wait(60_000);
    expect(reads.register).toBe(1);
    expect(view!.apps).toHaveLength(3);
    expect(reads.activity).toEqual([]);
    await act(async () => {
      view!.readActivity(["a-1", "a-2", "a-3"]);
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(reads.activity.sort()).toEqual(["a-1", "a-2", "a-3"]);
    expect(Object.keys(view!.activity).sort()).toEqual(["a-1", "a-2", "a-3"]);
  });

  it("the page draws figures not read as 'not read', never 0, and offers the read", () => {
    const base = { apps: APPS, notBuilt: {}, error: "", setError: () => {}, activity: {}, asking: {}, load: () => {}, readActivity: () => {}, mocked: true };
    shown.value = base;
    const html = renderToStaticMarkup(createElement(Applications));
    const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(text).toContain("Read 30-day activity");
    // Three cells (last seen, cost, controls fired) for each of the three applications.
    expect(text.match(/not read/g)?.length).toBeGreaterThanOrEqual(9);
    expect(text).not.toContain("$0.00");
    expect(text).not.toMatch(/Controls fired 0 /);
    // One application read: its figures, the others still "not read", and the band counts the two unread.
    shown.value = { ...base, activity: { "a-1": ACT } };
    const one = renderToStaticMarkup(createElement(Applications)).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(one).toContain("$1.50");
    expect(one).toContain("2 not read");
  });
});
