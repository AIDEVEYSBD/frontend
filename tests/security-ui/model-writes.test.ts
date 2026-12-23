import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { answer, html, stubFetch, textOf } from "./harness";
import { saveModelSettings } from "@/lib/api/security-ui";
import { ClearanceView, applyClearanceOutcome, clearanceOutcome, type Model } from "@/components/model-clearance";
import { OfferSentBody, applyOfferOutcome, offerEmbedding, offerModel } from "@/components/model-connections";
import { applyRoutesOutcome, routesOutcome } from "@/components/finops";

/**
 * Model writes that a second person must approve (W-security-ui-V1-01, W-09, W-08). Catalogue answers `POST /api/config`
 * with 202 `{change}` while `second_person_admin` is on (`api/routes/modelsettings.py` save_config, `changes.submit` answering
 * oversight's change view). Each of the three saves over it (clearance and fallbacks, add a model by name, the per-step routes)
 * shows "sent for approval", never "Saved." or "offered", and keeps what is in force on screen.
 */

vi.mock("@/lib/use-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/use-session")>()),
  useSession: () => ({ session: { appRoles: ["administrator"], permissions: ["view", "configure"], email: "admin@example.test", sub: "admin" }, loaded: true, failure: null, can: () => true, signOut: async () => {} }),
}));

afterEach(() => vi.unstubAllGlobals());

/** The 202 body save_config answers: `{change}` with oversight/changes.py `_view` fields (target catalogue_model, door config). */
const pending = {
  change: {
    id: "pc-41",
    target: { kind: "catalogue_model", id: "config" },
    state: "pending",
    proposed: { door: "config", ref: "", sent: { models: [] } },
    reason: "change the model settings",
    proposed_by: "admin@example.test",
  },
};
const stored = { models: [{ id: "model-a", label: "Model A", cleared_for: ["public"], fallbacks: [] }], default_model: "model-a", node_routes: {}, version: 7 };

describe("POST /api/config: applied or sent for approval", () => {
  it("a 202 {change} is sent for approval, with the request's id and target", async () => {
    stubFetch(() => answer(202, pending));
    const out = await saveModelSettings({ models: [] });
    expect(out.applied).toBeNull();
    expect(out.sent).toMatchObject({ id: "pc-41", target: "catalogue_model config", state: "pending" });
  });

  it("a 200 with the settings is applied", async () => {
    stubFetch(() => answer(200, stored));
    const out = await saveModelSettings({ models: stored.models });
    expect(out.sent).toBeNull();
    expect(out.applied?.models).toHaveLength(1);
  });

  it("an answer without the models list, or a change naming no request, is a failed write, never saved", async () => {
    stubFetch(() => answer(200, { ok: true }));
    await expect(saveModelSettings({ models: [] })).rejects.toThrow(/without the model settings/);
    stubFetch(() => answer(202, { change: {} }));
    await expect(saveModelSettings({ models: [] })).rejects.toThrow(/names no request/);
  });
});

describe("clearance and fallbacks", () => {
  it("a 202 leaves the stored models alone and says sent for approval, not Saved.", async () => {
    stubFetch(() => answer(202, pending));
    const out = clearanceOutcome(await saveModelSettings({ models: stored.models }));
    expect(out.models).toBeNull();
    expect(out.said).toBeNull();
    expect(out.sent?.id).toBe("pc-41");
    const draft: Model[] = [{ id: "model-a", label: "Model A", cleared_for: ["public"], fallbacks: [] }];
    const text = textOf(html(createElement(ClearanceView, { draft, dirty: false, busy: false, said: out.said, sent: out.sent, onDiscard: () => {}, onSave: () => {}, edit: () => {} })));
    expect(text).toContain("Sent for approval");
    expect(text).toContain("The clearance and fallback change waits for a second person");
    expect(text).not.toContain("Saved.");
  });

  it("a 200 is Saved., or names the fallbacks the service left out", async () => {
    stubFetch(() => answer(200, stored));
    expect(clearanceOutcome(await saveModelSettings({ models: stored.models })).said).toEqual({ tone: "ok", text: "Saved." });
    stubFetch(() => answer(200, { ...stored, dropped: { fallbacks: { "model-a": { "model-z": "not offered" } } } }));
    expect(clearanceOutcome(await saveModelSettings({ models: stored.models })).said?.text).toBe("Saved, except these fallbacks: model-a: not offered.");
  });
});

describe("add a model by name", () => {
  it("reads the settings afresh, posts the whole list plus the new model, and a 202 is not offered", async () => {
    const asked = stubFetch((_url, init) => (init.method === "POST" ? answer(202, pending) : answer(200, stored)));
    const out = await offerModel({ id: "model-new", connection: "conn-1", price_in: null, price_out: null, cleared_for: ["public", "internal"] });
    expect(out.offered).toBeNull();
    expect(out.sent?.id).toBe("pc-41");
    expect(asked.map((a) => `${a.method} ${a.url}`)).toEqual(["GET /api/config", "POST /api/config"]);
    expect((asked[1].body as { models: { id: string }[] }).models.map((m) => m.id)).toEqual(["model-a", "model-new"]);
    const text = textOf(html(createElement(OfferSentBody, { model: "model-new", sent: out.sent!, onClose: () => {} })));
    expect(text).toContain("model-new is not offered yet");
    expect(text).toContain("Offering the model waits for a second person");
  });

  it("a 200 offers it", async () => {
    stubFetch((_url, init) => (init.method === "POST" ? answer(200, stored) : answer(200, stored)));
    const out = await offerModel({ id: "model-new", connection: "conn-1", price_in: 1, price_out: 2, cleared_for: ["public"] });
    expect(out.offered).toEqual({ id: "model-new", provider: "conn-1" });
  });
});

describe("per-step routes on Costs", () => {
  it("a 202 says nothing was saved and carries the request", async () => {
    stubFetch(() => answer(202, pending));
    const out = routesOutcome(await saveModelSettings({ node_routes: { "a/b": "model-a" } }));
    expect(out.said).toBeNull();
    expect(out.sent?.id).toBe("pc-41");
  });

  it("a 200 says the routes are saved", async () => {
    stubFetch(() => answer(200, stored));
    expect(routesOutcome(await saveModelSettings({ node_routes: {} })).said?.text).toBe("Routes saved: each applies from the step's next call.");
  });
});

describe("one write path", () => {
  it("every POST /api/config in this team's components goes through saveModelSettings", () => {
    const root = join(__dirname, "..", "..");
    for (const f of ["components/model-clearance.tsx", "components/model-connections.tsx", "components/finops.tsx", "components/security/catalogue.tsx", "components/deployment-controls.tsx"]) {
      const src = readFileSync(join(root, f), "utf8");
      expect(src, f).not.toMatch(/fetch\(\s*["'`]\/api\/config["'`]\s*,\s*\{[^}]*method:\s*["']POST/);
      expect(src, f).not.toMatch(/write\(\s*["']POST["']\s*,\s*["'`]\/api\/config/);
    }
  });
});

/**
 * W-security-ui-V2-04 (verify-2 nit): the save handlers' own steps on each outcome. Each handler hands its outcome and its
 * setters to one exported function, so the branch it runs is the one tested here with spies; the source check holds each
 * handler to that function.
 */
describe("what each save handler does with the outcome", () => {
  const steps = <K extends string>(...names: K[]) => Object.fromEntries(names.map((n) => [n, vi.fn()])) as Record<K, ReturnType<typeof vi.fn>>;
  const inForce: Model[] = [{ id: "model-a", label: "Model A", cleared_for: ["public"], fallbacks: [] }];

  it("clearance: a 202 puts the boxes back to what is stored and announces nothing; a 200 adopts, says Saved. and re-reads", async () => {
    stubFetch(() => answer(202, pending));
    const s1 = steps("setDraft", "setSent", "adopt", "setSaid", "announce", "onSaved");
    applyClearanceOutcome(clearanceOutcome(await saveModelSettings({ models: [] })), inForce, s1);
    expect(s1.setDraft).toHaveBeenCalledWith(inForce);
    expect(s1.setSent.mock.calls[0][0]).toMatchObject({ id: "pc-41" });
    for (const k of ["adopt", "setSaid", "announce", "onSaved"] as const) expect(s1[k], k).not.toHaveBeenCalled();

    stubFetch(() => answer(200, stored));
    const s2 = steps("setDraft", "setSent", "adopt", "setSaid", "announce", "onSaved");
    applyClearanceOutcome(clearanceOutcome(await saveModelSettings({ models: stored.models })), inForce, s2);
    expect(s2.adopt).toHaveBeenCalledWith(stored.models);
    expect(s2.setSaid).toHaveBeenCalledWith({ tone: "ok", text: "Saved." });
    expect(s2.announce).toHaveBeenCalledOnce();
    expect(s2.onSaved).toHaveBeenCalledOnce();
    expect(s2.setDraft).not.toHaveBeenCalled();
    expect(s2.setSent).not.toHaveBeenCalled();
  });

  it("add a model: a 202 is never offered and the list is not re-read; a 200 is offered and re-read", async () => {
    const s1 = steps("setSent", "setOffered", "onOffered");
    applyOfferOutcome({ offered: null, sent: { id: "pc-41" } as never }, s1);
    expect(s1.setSent).toHaveBeenCalledOnce();
    expect(s1.setOffered).not.toHaveBeenCalled();
    expect(s1.onOffered).not.toHaveBeenCalled();
    const s2 = steps("setSent", "setOffered", "onOffered");
    applyOfferOutcome({ offered: { id: "model-new", provider: "conn-1" }, sent: null }, s2);
    expect(s2.setOffered).toHaveBeenCalledWith({ id: "model-new", provider: "conn-1" });
    expect(s2.onOffered).toHaveBeenCalledOnce();
    expect(s2.setSent).not.toHaveBeenCalled();
  });

  it("routes: a 202 puts the picks back to the routes in force and says nothing saved; a 200 says saved and re-reads", async () => {
    stubFetch(() => answer(202, pending));
    const s1 = steps("setRoutes", "setSent", "setSaid", "onSaved");
    applyRoutesOutcome(routesOutcome(await saveModelSettings({ node_routes: { "a/b": "model-a" } })), { "a/b": "model-z" }, s1);
    expect(s1.setRoutes).toHaveBeenCalledWith({ "a/b": "model-z" });
    expect(s1.setSent).toHaveBeenCalledOnce();
    expect(s1.setSaid).not.toHaveBeenCalled();
    expect(s1.onSaved).not.toHaveBeenCalled();
    stubFetch(() => answer(200, stored));
    const s2 = steps("setRoutes", "setSent", "setSaid", "onSaved");
    applyRoutesOutcome(routesOutcome(await saveModelSettings({ node_routes: {} })), {}, s2);
    expect(s2.setSaid.mock.calls[0][0]).toMatchObject({ tone: "ok" });
    expect(s2.onSaved).toHaveBeenCalledOnce();
    expect(s2.setRoutes).not.toHaveBeenCalled();
  });

  it("each save handler hands its outcome to that function and branches nowhere else", () => {
    const root = join(__dirname, "..", "..");
    // [file, the function the handler sits in, the call, the handler]
    const cases: [string, string, string, RegExp][] = [
      ["components/model-clearance.tsx", "export function ModelClearance(", "applyClearanceOutcome(clearanceOutcome(await saveModelSettings({ models: draft })), stored, {", /const save = async \(\) => \{[\s\S]*?\n  \};/],
      ["components/model-connections.tsx", "function AddModel(", "applyOfferOutcome(await offerModel(", /const submit = async \(\) => \{[\s\S]*?\n  \};/],
      ["components/finops.tsx", "function Routing(", "applyRoutesOutcome(routesOutcome(await saveModelSettings({ node_routes: routes })), config.node_routes ?? {}, {", /const save = async \(\) => \{[\s\S]*?\n  \};/],
    ];
    for (const [f, holder, call, handler] of cases) {
      const src = readFileSync(join(root, f), "utf8");
      const body = src.slice(src.indexOf(holder)).match(handler)?.[0] ?? "";
      expect(body, f).toContain(call);
      expect(body, f).not.toMatch(/out\.sent|setDraft\(|setOffered\(|onOffered\(\)|onSaved\(\)/);
    }
  });
});

describe("an embedding model", () => {
  const asked = { id: "google/e-1", connection: "vertex", price_in: 0.15, cleared_for: ["public" as const] };
  const run = async (models: unknown[], added: Response | null) => {
    const calls: string[] = [];
    stubFetch((url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${url} ${typeof init?.body === "string" ? init.body : ""}`);
      if ((init?.method ?? "GET") === "GET") return answer(200, { version: 7, models });
      if (init?.method === "POST") return added ?? answer(500, {});
      return answer(200, { version: 9, routes: [] });
    });
    return { out: await offerEmbedding(asked), calls };
  };

  it("is offered, then made the one in use, against the version each write left", async () => {
    const { out, calls } = await run([], answer(201, { version: 8, model: {} }));
    expect(out.offered).toEqual({ id: "google/e-1", provider: "vertex" });
    expect(calls[1]).toContain('"kind":"embedding"');
    expect(calls[2]).toContain('{"version":8,"scope":"embedding","key":"","model":"google/e-1"}');
  });

  it("waits for a second person when one must approve, and is only made the one in use when asked again", async () => {
    const waiting = await run([], answer(202, pending));
    expect(waiting.out.sent?.id).toBe("pc-41");
    expect(waiting.calls).toHaveLength(2);
    const again = await run([{ id: "google/e-1", kind: "embedding", state: "offered" }], null);
    expect(again.calls.map((c) => c.split(" ")[0])).toEqual(["GET", "PUT"]);
    expect(again.calls[1]).toContain('"version":7');
  });
});
