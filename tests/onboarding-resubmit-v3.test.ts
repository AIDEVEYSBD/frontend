import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement, useEffect, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { stage, teardown, type Stage } from "./onboarding/stub-dom";

// W3-onboarding-V3-01..06 (fix round 3 of verify-3):
//   V3-01 leaving an edit inside the app (the area's "Onboarding" tab, a client-side link from ?edit= to /onboarding)
//         mounts a fresh wizard: the tab's unsent draft comes back and nothing of the record is kept as a new submission;
//   V3-02 an untouched resubmit leaves an agent's allow-list order and its limits as stored;
//   V3-03 a workload's change request is current only while it was asked of the workload's digest now;
//   V3-04 "Edit and resubmit" needs the configure permission;
//   V3-05 an edit skips the bundle dry run, and a rejected workload is still edited through its PATCH;
//   V3-06 the approved-workload line says what the wizard does, not a rule the service applies only in one setting.

/** The signed-in person's permissions, set per test (V3-04). */
const who = { permissions: ["view", "configure"] };
vi.mock("@/lib/use-session", async (orig) => {
  const real = await orig<typeof import("@/lib/use-session")>();
  return {
    ...real,
    useSession: () => ({
      session: { name: "Lead", email: "lead@example.com", sub: "sso:lead", sso: true, roles: [], groups: [], appRoles: who.permissions.includes("configure") ? ["platform_admin"] : ["auditor"], permissions: who.permissions },
      loaded: true,
      failure: null,
      can: (p: string) => who.permissions.includes(p),
      signOut: async () => {},
    }),
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams(), usePathname: () => "/workloads" }));

import { OnboardingWizard, useKeptDraft } from "@/components/onboarding/wizard";
import { draftFromAgent, draftFromApplication, EDIT_APPROVED_LINE, keptOf, readForEdit, resubmit, resubmitBody, type EditScope } from "@/components/onboarding/resubmit";
import { DRAFT_STORE, emptyDraft, stepsOf, type Kind } from "@/components/onboarding/logic";
import { wizardKey } from "@/components/onboarding/wizard-key";
import { bundleOf, inboxReadings } from "@/lib/api/onboarding";
import { bundleView, StatusScreen } from "@/components/onboarding/status";

const OWNER = "lead@example.com";

describe("leaving an edit inside the app mounts a fresh wizard (W3-onboarding-V3-01)", () => {
  // The Onboard wizard (Apps and agents, components/onboard/wizard.tsx) mounts the bundle's wizard keyed by its edit, as the
  // retired /onboarding page did: the element it mounts for an address's kind and edit.
  const page = async (q: { kind?: string; edit?: string }) =>
    createElement(OnboardingWizard, { key: wizardKey(q.edit || undefined), start: q.kind === "application" || q.kind === "agent" ? q.kind : undefined, edit: q.edit || undefined }) as ReactElement<{ edit?: string; start?: Kind }>;

  it("the page keys the wizard by its edit: one key per record, one for the new submission, a record named 'new' apart", async () => {
    const editing = await page({ kind: "application", edit: "app-1" });
    const fresh = await page({});
    expect(editing.key).toBe(wizardKey("app-1"));
    expect(editing.props.edit).toBe("app-1");
    expect(fresh.key).toBe(wizardKey(undefined));
    expect(fresh.props.edit).toBeUndefined();
    expect(editing.key).not.toBe(fresh.key);
    expect((await page({ edit: "app-2" })).key).not.toBe(editing.key);
    // An empty edit= is no edit, and the key agrees with the prop.
    const empty = await page({ edit: "" });
    expect(empty.key).toBe(fresh.key);
    expect(empty.props.edit).toBeUndefined();
    expect((await page({ edit: "new" })).key).not.toBe(fresh.key);
  });

  const store = new Map<string, string>();
  /** Every key removed from the tab's storage: the unsent draft must never be dropped, not even for one render. */
  const removed: string[] = [];
  let url = "";
  let s: Stage;
  const g = globalThis as unknown as Record<string, unknown>;
  beforeEach(() => {
    s = stage();
    store.clear();
    removed.length = 0;
    g.sessionStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void (removed.push(k), store.delete(k)),
    };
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

  const APP = { id: "app-1", name: "Policy desk", class: "chatbot", owner: OWNER, policy: { models: ["big"], data_class: "internal", system_prompt: "Answer.", answers: "text" } };
  const UNSENT_DRAFT = { ...emptyDraft("application", OWNER), name: "My unsent chatbot" };
  const UNSENT = JSON.stringify({ draft: UNSENT_DRAFT, at: 3, clientKey: "wizard-mine" });
  const box: { seen: ReturnType<typeof useKeptDraft> | null; mounts: number } = { seen: null, mounts: 0 };
  /** The wizard's use of the hook, as in tests/onboarding-resubmit-reload.test.ts: the edit reader fills the draft once arrival is read. */
  function Probe({ start, edit }: { start?: Kind; edit?: string }) {
    const k = useKeptDraft(start, Boolean(edit));
    useEffect(() => {
      box.seen = k;
    });
    useEffect(() => {
      box.mounts += 1;
    }, []);
    useEffect(() => {
      if (edit && k.restored !== null) {
        k.setDraft(draftFromApplication(APP, OWNER));
        k.setAt(stepsOf("application").indexOf("review"));
      }
    }, [edit, k.restored]); // eslint-disable-line react-hooks/exhaustive-deps
    return null;
  }
  /** The page's element for a query, with the probe in the wizard's place (same key, same props). */
  const asPage = async (q: { kind?: string; edit?: string }) => {
    const el = await page(q);
    return createElement(Probe, { key: el.key, start: el.props.start, edit: el.props.edit });
  };
  const keptNow = () => (store.has(DRAFT_STORE) ? JSON.parse(store.get(DRAFT_STORE)!) : null);

  it("from edit= to /onboarding: the wizard remounts, the unsent draft is restored and kept, nothing of the record is", async () => {
    url = "/onboarding?kind=application&edit=app-1";
    store.set(DRAFT_STORE, UNSENT);
    box.mounts = 0;
    s.mount(await asPage({ kind: "application", edit: "app-1" }));
    await s.wait(10);
    expect(box.seen!.draft).toMatchObject({ id: "app-1", name: "Policy desk" });
    expect(store.get(DRAFT_STORE)).toBe(UNSENT);
    // The area's "Onboarding" tab: same page, new search parameters, the element the page now renders.
    url = "/onboarding";
    s.rerender(await asPage({}));
    await s.wait(10);
    expect(box.mounts).toBe(2);
    expect(box.seen!.restored).toBe(true);
    expect(box.seen!.draft.name).toBe("My unsent chatbot");
    expect(box.seen!.at).toBe(3);
    expect(box.seen!.clientKey).toBe("wizard-mine");
    expect(keptNow()).toEqual(JSON.parse(UNSENT));
    expect(removed).toEqual([]);
    expect(store.get(DRAFT_STORE)).not.toContain("app-1");
    expect(store.get(DRAFT_STORE)).not.toContain("Policy desk");
  });

  it("with no unsent draft, leaving the edit opens an empty new submission and keeps nothing", async () => {
    url = "/onboarding?kind=application&edit=app-1";
    s.mount(await asPage({ kind: "application", edit: "app-1" }));
    await s.wait(10);
    url = "/onboarding";
    s.rerender(await asPage({}));
    await s.wait(10);
    expect(box.seen!.restored).toBe(false);
    expect(box.seen!.draft.id).toBe("");
    expect(box.seen!.draft.name).toBe("");
    expect(box.seen!.at).toBe(0);
    expect(store.has(DRAFT_STORE)).toBe(false);
  });

  it("from one record's edit to another's: a fresh mount, and the unsent draft is still untouched", async () => {
    url = "/onboarding?kind=application&edit=app-1";
    store.set(DRAFT_STORE, UNSENT);
    box.mounts = 0;
    s.mount(await asPage({ kind: "application", edit: "app-1" }));
    await s.wait(10);
    url = "/onboarding?kind=application&edit=app-2";
    s.rerender(await asPage({ kind: "application", edit: "app-2" }));
    await s.wait(10);
    expect(box.mounts).toBe(2);
    expect(store.get(DRAFT_STORE)).toBe(UNSENT);
  });

  it("second line: the hook itself, re-rendered without edit under one mount (verify-3 P1), drops the record and restores the unsent draft", async () => {
    url = "/onboarding?kind=application&edit=app-1";
    store.set(DRAFT_STORE, UNSENT);
    box.mounts = 0;
    s.mount(createElement(Probe, { start: "application", edit: "app-1" }));
    await s.wait(10);
    expect(box.seen!.draft.name).toBe("Policy desk");
    url = "/onboarding";
    s.rerender(createElement(Probe, {}));
    await s.wait(10);
    expect(box.mounts).toBe(1);
    expect(box.seen!.restored).toBe(true);
    expect(box.seen!.draft.name).toBe("My unsent chatbot");
    expect(keptNow()).toEqual(JSON.parse(UNSENT));
    expect(removed).toEqual([]);
    expect(store.get(DRAFT_STORE)).not.toContain("Policy desk");
    // The same with nothing kept: an empty new submission, nothing written.
    teardown();
    s = stage();
    store.clear();
    url = "/onboarding?kind=application&edit=app-1";
    s.mount(createElement(Probe, { start: "application", edit: "app-1" }));
    await s.wait(10);
    s.rerender(createElement(Probe, {}));
    await s.wait(10);
    expect(box.seen!.draft.name).toBe("");
    expect(box.seen!.restored).toBe(false);
    expect(store.has(DRAFT_STORE)).toBe(false);
  });
});

/** An attached agent as backend attached/register.py `_view` serves it (I2), awaiting approval. */
const AGENT_VIEW = {
  id: "scan-agent", name: "Scan", mode: "sdk", framework: "custom", language: "python", owner: "sec", card_url: "", grants: ["finding.record"], gate_at: "",
  model: "big", models: ["big", "small"], fallbacks: [], limits: {}, screening: {}, screening_mode: "enforce", gates: [], data_class: "internal",
  policy_digest: "sha256:old", approval: { state: "awaiting", digest: "sha256:old", proposed_by: [OWNER] },
};
const edited = (row: Record<string, unknown>) => {
  const d = draftFromAgent(row, OWNER);
  return { d, kept: keptOf("agent", row) };
};

describe("an untouched resubmit leaves an agent's allow-list order and limits as stored (W3-onboarding-V3-02)", () => {
  it("a default that is not the list's first: models are left out (the door keeps the stored order), the default is sent as stored", () => {
    const row = { ...AGENT_VIEW, model: "small", models: ["big", "small"] };
    const { d, kept } = edited(row);
    expect(d.models).toEqual(["small", "big"]);
    const body = resubmitBody(d, [], kept, d);
    expect(body).not.toHaveProperty("models");
    expect(body.model).toBe("small");
    expect(body.fallbacks).toEqual([]);
  });

  it("a new default within the same models: only model changes; another set of models is sent, default first", () => {
    const { d, kept } = edited(AGENT_VIEW);
    const swapped = resubmitBody({ ...d, models: ["small", "big"] }, [], kept, d);
    expect(swapped).not.toHaveProperty("models");
    expect(swapped.model).toBe("small");
    expect(resubmitBody({ ...d, models: ["big"] }, [], kept, d)).toMatchObject({ model: "big", models: ["big"] });
    expect(resubmitBody({ ...d, models: ["big", "tiny"] }, [], kept, d)).toMatchObject({ model: "big", models: ["big", "tiny"] });
    expect(resubmitBody({ ...d, models: ["tiny", "big", "small"] }, [], kept, d)).toMatchObject({ model: "tiny", models: ["tiny", "big", "small"] });
  });

  it("limits the wizard has no control for (a per-run cap stored without its action) are left out while untouched; a changed limit sends them all", () => {
    const row = { ...AGENT_VIEW, limits: { requests_per_minute: 60, per_run: { steps: 10 } } };
    const { d, kept } = edited(row);
    expect(resubmitBody(d, [], kept, d)).not.toHaveProperty("limits");
    expect(resubmitBody({ ...d, rpm: "30" }, [], kept, d).limits).toEqual({ requests_per_minute: 30, per_run: { steps: 10, action: "refuse" } });
    expect(resubmitBody({ ...d, runAction: "stop" }, [], kept, d).limits).toEqual({ requests_per_minute: 60, per_run: { steps: 10, action: "stop" } });
    // Without the draft as read (no edit to compare with), everything is sent as before.
    expect(resubmitBody(d, [], kept)).toHaveProperty("limits");
    expect(resubmitBody(d, [], kept)).toHaveProperty("models");
  });

  it("grants and fallbacks go back in their stored order", () => {
    const row = { ...AGENT_VIEW, grants: ["ticket.read", "finding.record"], models: ["big", "small", "tiny"], fallbacks: ["tiny", "small"] };
    const { d, kept } = edited(row);
    const body = resubmitBody(d, [], kept, d);
    expect(body.grants).toEqual(row.grants);
    expect(body.fallbacks).toEqual(row.fallbacks);
  });
});

describe("the status page's change requests and its button (W3-onboarding-V3-03, V3-04)", () => {
  afterEach(() => {
    who.permissions = ["view", "configure"];
  });
  const step = (s: string, wid: string) => ({ step: s, what: s, permission: "configure", second_person: true, not: [OWNER], eligible: ["second@example.com"], blocked_by: "", state: "awaiting", address: `POST /x/${wid}`, body: { digest: "sha256:abc" } });
  const b = bundleOf({ bundle_id: "ob-1", workload_id: "scan-agent", use_case_id: null, proposed_by: { email: OWNER, kind: "person" }, created_at: "2026-12-10T10:00:00Z", state: "awaiting_approval", workload_state: "proposed", key_prefix: "afk_1", steps: [step("workload_approval", "scan-agent")] });
  const view = bundleView("agent", b, OWNER, {});
  /** The workload as the inbox lists it: its digest now is sha256:now; asked_at is a different value on purpose. */
  const screen = (about: string) => {
    const readings = inboxReadings({ items: [
      { kind: "workload", id: "scan-agent", can_answer: false, decisions: [], detail: { digest: "sha256:now" }, asked_at: "2026-12-10T10:00:00Z", changes_requested: [{ by: { name: "Second" }, at: "2026-12-10T12:30:00Z", note: "narrow the grants", about }] },
    ] }, [{ kind: "workload", id: "scan-agent" }]);
    return renderToStaticMarkup(createElement(StatusScreen, { kind: "agent", id: "scan-agent", view, error: "", notFound: "", readings, inboxError: "", appApproval: "record", reload: () => {} }));
  };

  it("a workload request asked of its digest now offers Edit and resubmit; asked of an earlier digest it is answered", () => {
    expect(screen("sha256:now")).toContain("Edit and resubmit");
    const answered = screen("sha256:earlier");
    expect(answered).not.toContain("Edit and resubmit");
    expect(answered).toContain("narrow the grants");
    // The workload's digest is its detail.digest, never its asked_at.
    expect(screen("2026-12-10T10:00:00Z")).not.toContain("Edit and resubmit");
  });

  it("Edit and resubmit needs the configure permission: without it the button is off with its reason and links nowhere", () => {
    who.permissions = ["view"];
    const out = screen("sha256:now").replace(/&quot;/g, '"');
    expect(out).toMatch(/<span aria-disabled="true" title="Needs the "configure" permission\.[^"]*"[^>]*>Edit and resubmit<\/span>/);
    expect(out).not.toContain("edit=scan-agent");
    who.permissions = ["view", "configure"];
    expect(screen("sha256:now")).toContain("edit=scan-agent");
  });
});

describe("an edit skips the bundle dry run, and a rejected workload is still edited (W3-onboarding-V3-05)", () => {
  afterEach(() => vi.unstubAllGlobals());
  type Sent = { method: string; url: string; body: unknown };
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json", "x-request-id": "r" } });

  it("a rejected workload reads as waiting, and its resubmit is its PATCH", async () => {
    const rejected = { ...AGENT_VIEW, approval: { state: "rejected", digest: "sha256:old" } };
    const sent: Sent[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = String(init?.method ?? "GET");
      sent.push({ method, url: String(input), body: init?.body ? JSON.parse(String(init.body)) : null });
      if (method === "GET") return String(input).includes("/api/use-cases") ? json({ use_cases: [] }) : json({ agents: [rejected] });
      return json({ agent: { ...rejected, policy_digest: "sha256:new" } });
    }));
    const r = (await readForEdit("agent", "scan-agent", OWNER))!;
    expect(r.scope.workloadWaiting).toBe(true);
    const scope: EditScope = r.scope;
    expect(await resubmit({ ...r.draft, grants: [] }, [], scope)).toEqual({ digest: "sha256:new", useCase: "none", useCaseError: "" });
    expect(sent.filter((x) => x.method === "PATCH").map((x) => x.url)).toEqual([expect.stringMatching(/\/api\/attached$/)]);
  });

  // The console has no DOM test library to mount the wizard; its Next is read from source, as V2-05's wiring is.
  it("Next in an edit advances without the bundle dry run (the dry run would refuse the existing record)", () => {
    const src = readFileSync(join(__dirname, "..", "components/onboarding/wizard.tsx"), "utf8");
    expect(src).toContain('if (edit || !choices.bundle?.served || !can("configure")) return advance();');
  });
});

describe("the approved-workload line says what the wizard does (W3-onboarding-V3-06)", () => {
  it("names the use case as the only thing resubmitted, and no rule the application door applies only with second-person approval on", () => {
    expect(EDIT_APPROVED_LINE).toBe("It is approved, so only its use case is resubmitted here; this edit does not change its policy.");
    expect(EDIT_APPROVED_LINE).not.toMatch(/only through a reviewed policy change/);
    const src = readFileSync(join(__dirname, "..", "components/onboarding/wizard.tsx"), "utf8");
    expect(src).toContain("`Editing the use case of ${edit}. ${EDIT_APPROVED_LINE}`");
  });
});
