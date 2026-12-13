import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement, useEffect } from "react";
import { stage, teardown, type Stage } from "./onboarding/stub-dom";

// W3-onboarding-V2-03: an edit of a waiting record is not the tab's kept draft. The address keeps `edit=`, so a reload
// opens the edit again from the record (never the record as a new submission), and an unsent new draft kept in the tab
// is neither overwritten by the edit nor dropped when the edit is resubmitted or cancelled. The hook is mounted for real;
// the probe replays what the wizard's edit reader does once the record is read.

vi.mock("@/lib/use-session", async (orig) => ({ ...(await orig<typeof import("@/lib/use-session")>()), useSession: () => ({ session: { email: "lead@example.com" }, loaded: true, failure: null, can: () => true, signOut: async () => {} }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/onboarding" }));

import { useKeptDraft } from "@/components/onboarding/wizard";
import { draftFromApplication } from "@/components/onboarding/resubmit";
import { DRAFT_STORE, emptyDraft, stepsOf, type Kind } from "@/components/onboarding/logic";

const store = new Map<string, string>();
let url = "";
let s: Stage;
const g = globalThis as unknown as Record<string, unknown>;
beforeEach(() => {
  s = stage();
  store.clear();
  g.sessionStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
  g.location = {
    get pathname() {
      return url.split("?")[0];
    },
    get search() {
      return url.includes("?") ? `?${url.split("?")[1]}` : "";
    },
  };
  g.history = { state: null, replaceState: (_s: unknown, _t: string, u: string) => void (url = u) };
});
afterEach(() => {
  teardown();
  delete g.sessionStorage;
  delete g.location;
  delete g.history;
});

const APP = { id: "app-1", name: "Policy desk", class: "chatbot", owner: "lead@example.com", policy: { models: ["big"], data_class: "internal", system_prompt: "Answer.", answers: "text" } };
const UNSENT = JSON.stringify({ draft: { ...emptyDraft("application", "lead@example.com"), name: "My unsent chatbot" }, at: 3, clientKey: "wizard-mine" });
/** What the probe's hook returned on its last render, written after each render. */
const box: { seen: ReturnType<typeof useKeptDraft> | null } = { seen: null };

/** The wizard's use of the hook: `editing` when the page has `edit=`; the edit reader fills the draft once arrival is read. */
function Probe({ start, edit }: { start?: Kind; edit?: string }) {
  const k = useKeptDraft(start, Boolean(edit));
  useEffect(() => {
    box.seen = k;
  });
  useEffect(() => {
    if (edit && k.restored !== null) {
      k.setDraft(draftFromApplication(APP, "lead@example.com"));
      k.setAt(stepsOf("application").indexOf("review"));
    }
  }, [edit, k.restored]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

describe("an edit is not the tab's kept draft (W3-onboarding-V2-03)", () => {
  it("the address keeps edit=, the unsent draft is left as it was, and nothing of the edit is kept", async () => {
    url = "/onboarding?kind=application&edit=app-1";
    store.set(DRAFT_STORE, UNSENT);
    s.mount(createElement(Probe, { start: "application", edit: "app-1" }));
    await s.wait(10);
    expect(url).toBe("/onboarding?kind=application&edit=app-1");
    expect(box.seen!.draft).toMatchObject({ id: "app-1", name: "Policy desk" });
    expect(box.seen!.restored).toBe(false);
    expect(box.seen!.aside).toBeNull();
    expect(store.get(DRAFT_STORE)).toBe(UNSENT);
    // Resubmitted (the wizard then forgets the edit): the unsent draft is still there.
    box.seen!.forget(emptyDraft("application", "lead@example.com"));
    await s.wait(10);
    expect(store.get(DRAFT_STORE)).toBe(UNSENT);
  });

  it("a reload mid-edit opens the edit again (edit= is still asked), never the record as a new submission", async () => {
    url = "/onboarding?kind=application&edit=app-1";
    s.mount(createElement(Probe, { start: "application", edit: "app-1" }));
    await s.wait(10);
    expect(store.has(DRAFT_STORE)).toBe(false);
    s.unmount();
    // The page reads edit= from the address it kept.
    const edit = new URLSearchParams(url.split("?")[1]).get("edit") ?? undefined;
    expect(edit).toBe("app-1");
    box.seen = null;
    s.mount(createElement(Probe, { start: "application", edit }));
    await s.wait(10);
    expect(box.seen!.restored).toBe(false);
    expect(box.seen!.draft).toMatchObject({ id: "app-1" });
  });

  it("a new submission still keeps its draft and restores it after a reload (unchanged behaviour)", async () => {
    url = "/onboarding?kind=application";
    s.mount(createElement(Probe, { start: "application" }));
    await s.wait(10);
    expect(url).toBe("/onboarding");
    box.seen!.setDraft({ ...emptyDraft("application", "lead@example.com"), name: "New desk" });
    await s.wait(10);
    expect(JSON.parse(store.get(DRAFT_STORE)!).draft.name).toBe("New desk");
    s.unmount();
    box.seen = null;
    s.mount(createElement(Probe, {}));
    await s.wait(10);
    expect(box.seen!.restored).toBe(true);
    expect(box.seen!.draft.name).toBe("New desk");
  });
});
