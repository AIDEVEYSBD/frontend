import { afterEach, describe, expect, it, vi } from "vitest";
import { registerOf } from "@/lib/api/onboarding";
import { retireBody, retiredOf, retireWorkload } from "@/lib/api/workload-ceremony";
import { replacementChoices, retiredOutcome, retireReasonProblem, viewOf } from "@/lib/workload-ceremony";

/** Saros answers JSON with its content type; the shell's client reads a body as JSON only when it says so. */
const JSON_TYPE = { "content-type": "application/json" };

afterEach(() => vi.unstubAllGlobals());

/** Each request the stub saw, and the one answer it gives. */
function answer(status: number, body: unknown) {
  const seen: { url: string; method: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      seen.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return new Response(JSON.stringify(body), { status, headers: JSON_TYPE });
    }),
  );
  return seen;
}

const REGISTER = registerOf({
  workloads: [
    { id: "w-old", kind: "agent", name: "Old triage", state: "approved", owner: "AppSec" },
    { id: "w-new", kind: "agent", name: "New triage", state: "approved", owner: "AppSec" },
    { id: "w-app", kind: "application", name: "Analyst chat", state: "approved" },
    { id: "w-gone", kind: "agent", name: "Gone", state: "approved", retired: { at: "2026-12-01T00:00:00Z", reason: "replaced" } },
  ],
});

describe("retirement (item 1)", () => {
  it("sends only the reason and the replacement, trimmed, to the retire door", async () => {
    expect(retireBody("  no longer used ", "")).toEqual({ reason: "no longer used", replacement: null });
    expect(Object.keys(retireBody("x", "w-new")).sort()).toEqual(["reason", "replacement"]);
    const seen = answer(200, { retirement: { id: "wr1", how: "detached", reason: "old", replacement: "w-new", by: "a@x", at: "2026-12-18T05:00:00Z" }, stopped: ["run-1"], not_stopped: {} });
    const r = await retireWorkload("w-old", "old", "w-new");
    expect(seen[0]).toEqual({ url: "/api/workloads/register/w-old/retire", method: "POST", body: { reason: "old", replacement: "w-new" } });
    expect(r.state === "ok" && r.data).toEqual({ retirement: { id: "wr1", how: "detached", reason: "old", replacement: "w-new", by: "a@x", at: "2026-12-18T05:00:00Z" }, stopped: ["run-1"], notStopped: {} });
  });

  it("offers only live workloads of the register as the replacement, never the one retired", () => {
    expect(replacementChoices(REGISTER, "w-old").map((c) => c.key)).toEqual(["w-app", "w-new"]);
    expect(replacementChoices(REGISTER, "w-old")[1]).toEqual({ key: "w-new", title: "New triage", sub: "Agent · owner AppSec" });
    expect(replacementChoices([], "w-old")).toEqual([]);
  });

  it("asks for a reason of 1 to 1000 characters", () => {
    expect(retireReasonProblem("  ")).toBe("Say why it is retired.");
    expect(retireReasonProblem("x".repeat(1001))).toContain("at most 1000");
    expect(retireReasonProblem("replaced by the new triage")).toBe("");
  });

  it("says runs it could not stop as an error, after the retirement", () => {
    const done = retiredOf({ retirement: { id: "wr1", how: "detached", reason: "old", replacement: "w-new" }, stopped: ["run-1"], not_stopped: { "run-2": "the run has already ended" } });
    const out = retiredOutcome(done, (id) => (id === "w-new" ? "New triage" : id));
    expect(out.tone).toBe("err");
    expect(out.text).toBe("Retired, but 1 run could not be stopped: run-2 (the run has already ended). 1 run in flight stopped. Replaced by New triage.");
    expect(retiredOutcome(retiredOf({ retirement: { id: "wr2" }, stopped: [], not_stopped: {} }))).toEqual({ tone: "ok", text: "Retired." });
  });

  it("reads a refusal as the service's sentence, and an answer without a retirement as unreadable, never as done", async () => {
    answer(403, { error: "you need the configure permission" });
    const refused = viewOf(await retireWorkload("w-old", "old", ""));
    expect(refused).toEqual({ kind: "failed", text: "you need the configure permission" });
    answer(200, { stopped: [] });
    const odd = viewOf(await retireWorkload("w-old", "old", ""));
    expect(odd.kind).toBe("failed");
    expect(odd.kind === "failed" && odd.text).toContain("no retirement in the answer");
    expect(viewOf(null)).toEqual({ kind: "reading" });
  });
});
