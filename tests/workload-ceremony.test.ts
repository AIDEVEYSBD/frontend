import { afterEach, describe, expect, it, vi } from "vitest";
import { registerOf } from "@/lib/api/onboarding";
import { attestWorkload, lifecycleOf, readAttestations, readLifecycle, readVersions, versionOf, retireBody, retiredOf, retireWorkload, standingOf } from "@/lib/api/workload-ceremony";
import { fleet, fleetStateOf, getFleet } from "@/lib/api/l5";
import { HOLD_WHAT, attestationLine, conditionsLine, firstPair, policyDiff, spineOf, versionChoices, versionsLine, fleetOutcome, standingLine, statementProblem, fleetReasonProblem, holdActions, holdLine, holdOf, replacementChoices, retiredOutcome, retireReasonProblem, viewOf } from "@/lib/workload-ceremony";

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

describe("an attached agent's hold (item 2)", () => {
  const STATE = fleetStateOf({ paused: { "att-1": { mode: "drain", reason: "vendor incident", by: "ops@x", at: "2026-12-18T04:10:00Z" } }, live: { "att-1": 2 }, lockdown: { on: false } });

  it("reads the hold and runs in flight of the agent, and offers Resume or Kill while it is held", () => {
    const h = holdOf(STATE, "att-1");
    expect(h).toEqual({ mode: "drain", reason: "vendor incident", by: "ops@x", at: "2026-12-18T04:10:00Z", live: 2 });
    expect(holdLine(h)).toBe("Draining: vendor incident (ops@x, 18 Dec 2026, 04:10 UTC). 2 runs in flight.");
    expect(holdActions(h)).toEqual(["resume", "kill"]);
  });

  it("says an agent with no hold is not held, and offers Pause, Drain and Kill", () => {
    const h = holdOf(fleetStateOf({ paused: {}, live: {} }), "att-2");
    expect(holdLine(h)).toBe("Not paused or draining. No run in flight.");
    expect(holdActions(h)).toEqual(["pause", "drain", "kill"]);
  });

  it("sends the attached agent's id to the fleet door with the reason, and says what it did", async () => {
    const seen = answer(200, { action: "pause", agents: ["att-2"], reason: "check", by: "ops@x", at: "2026-12-18T05:00:00Z", killed: ["run-9"], already: [], paused: {}, audit_id: 7 });
    const r = await fleet("pause", ["att-2"], "check");
    expect(seen[0]).toMatchObject({ url: "/api/fleet", method: "POST", body: { action: "pause", agents: ["att-2"], reason: "check" } });
    expect(fleetOutcome(r)).toBe("Paused. 1 run stopped.");
    expect(fleetOutcome({ ...r, action: "kill", killed: [] })).toBe("No run was in flight.");
    expect(fleetReasonProblem(" ")).toBe("Say why: it is kept with the action.");
    expect(HOLD_WHAT.drain).toBe("It starts no new run; its runs in flight finish.");
  });

  it("a failed hold read is an error, never 'not held'", async () => {
    answer(403, { error: "you need the view permission" });
    await expect(getFleet()).rejects.toThrow(/view permission/);
  });
});

describe("owner attestations (item 3)", () => {
  const ANSWER = {
    attestations: [
      { id: "wat2", digest: "sha256:b", version: 2, statement: "Still triages only AppSec findings.", as_role: "owner", by: { sub: "sso:o", email: "owner@x", name: "Owner" }, previous_id: "wat1", at: "2026-12-10T09:00:00Z" },
      { id: "wat1", digest: "sha256:a", version: 1, statement: "Checked.", as_role: "administrator", by: { sub: "sso:a", email: "admin@x", name: "" }, previous_id: null, at: "2026-09-10T09:00:00Z" },
    ],
    attestation: { period_days: 90, due_at: "2027-03-10T09:00:00Z", overdue: false },
  };

  it("reads the history and when the next is due", async () => {
    const seen = answer(200, ANSWER);
    const view = viewOf(await readAttestations("w-old"));
    expect(seen[0]).toMatchObject({ url: "/api/workloads/register/w-old/attestations", method: "GET" });
    expect(view.kind).toBe("ok");
    if (view.kind !== "ok") return;
    expect(view.data.attestations.map(attestationLine)).toEqual(["Version 2 · Owner as owner · 10 Dec 2026, 09:00 UTC", "Version 1 · admin@x as platform admin · 10 Sept 2026, 09:00 UTC"]);
    expect(standingLine(view.data.standing)).toEqual({ tone: "dim", text: "Next due 10 Mar 2027, 09:00 UTC. Owners attest every 90 days." });
  });

  it("says overdue as an error, and why nothing is due when nothing is", () => {
    expect(standingLine(standingOf({ period_days: 90, due_at: "2026-12-01T00:00:00Z", overdue: true }))).toEqual({ tone: "err", text: "Overdue: it was due 01 Dec 2026, 00:00 UTC. Owners attest every 90 days." });
    expect(standingLine(standingOf({ period_days: 90, due_at: null, overdue: false, says: "nothing is due: no version has been approved yet" })).text).toBe("Nothing is due: no version has been approved yet.");
  });

  it("an empty history is read as none only from a successful read", async () => {
    answer(200, { attestations: [], attestation: { period_days: 90, due_at: null, overdue: false } });
    const empty = viewOf(await readAttestations("w-new"));
    expect(empty.kind === "ok" && empty.data.attestations).toEqual([]);
    answer(200, { attestation: { period_days: 90 } });
    expect(viewOf(await readAttestations("w-new")).kind).toBe("failed");
    answer(500, { error: "database unreachable" });
    expect(viewOf(await readAttestations("w-new"))).toEqual({ kind: "failed", text: "database unreachable" });
  });

  it("sends the statement, and shows the owner refusal in the service's words", async () => {
    const seen = answer(201, ANSWER.attestations[0]);
    const ok = await attestWorkload("w-old", "  Still triages only AppSec findings. ");
    expect(seen[0]).toEqual({ url: "/api/workloads/register/w-old/attestations", method: "POST", body: { statement: "Still triages only AppSec findings." } });
    expect(ok.state === "ok" && ok.data.version).toBe(2);
    answer(403, { error: "only the workload's accountable owner, owner@x, or a platform admin attests it", control: "attestation_owner" });
    expect(viewOf(await attestWorkload("w-old", "x"))).toEqual({ kind: "failed", text: "only the workload's accountable owner, owner@x, or a platform admin attests it" });
    expect(statementProblem("   ")).toBe("Say what you attest to.");
  });
});

describe("the lifecycle spine (item 4)", () => {
  const LIFE = {
    workload: { id: "att-1", kind: "agent", name: "Triage", owner: { sub: "sso:o", email: "owner@x", name: "Owner" }, created_at: "2026-11-01T08:00:00Z" },
    versions: [
      { number: 2, digest: "sha256:b", approved_at: "2026-12-01T10:00:00Z", approved_by: { sub: "sso:a", email: "lead@x", name: "Lead" }, basis: "person", policy: { grants: ["git.read"] }, build: { image_digest: "sha256:img", commit: "abc123", sdk_version: "1.4.0", declared_at: "2026-12-02T10:00:00Z", declared_by: "ci@x" } },
      { number: 1, digest: "sha256:a", approved_at: "2026-11-02T10:00:00Z", approved_by: null, basis: "migration", policy: null, build: null },
    ],
    approvals: [
      { id: "wa2", digest: "sha256:b", version: 2, basis: "person", by: { email: "lead@x" }, proposed_by: ["owner@x"], change_id: null, conditions: { risk_tier: "high", allowed_environments: ["prod"], data_class: "internal", use_case: { id: "uc1", name: "SAST triage" }, autonomy: "supervised", models: [] }, at: "2026-12-01T10:00:00Z" },
    ],
    attestations: [{ id: "wat1", digest: "sha256:b", version: 2, statement: "ok", as_role: "owner", by: { name: "Owner" }, previous_id: null, at: "2026-12-05T10:00:00Z" }],
    attestation: { period_days: 90, due_at: "2027-03-05T10:00:00Z", overdue: false },
    retirement: null,
  };

  it("draws registered, approved (with the conditions read), build declared, attested and retired; never canary", async () => {
    const seen = answer(200, LIFE);
    const view = viewOf(await readLifecycle("att-1"));
    expect(seen[0]).toMatchObject({ url: "/api/workloads/register/att-1/lifecycle", method: "GET" });
    expect(view.kind).toBe("ok");
    if (view.kind !== "ok") return;
    const spine = spineOf(view.data);
    expect(spine.map((s) => s.key)).toEqual(["registered", "approved", "build", "attested", "retired"]);
    expect(spine.map((s) => s.state)).toEqual(["done", "done", "done", "done", "open"]);
    expect(spine[0].line).toBe("Agent · owner Owner");
    expect(spine[1].line).toBe("2 approved versions; the newest is version 2, approved by Lead. Approved under risk tier high, environments prod, data class internal, use case SAST triage, autonomy supervised.");
    expect(spine[2].line).toBe("For version 2: image sha256:img, commit abc123, SDK 1.4.0 (by ci@x).");
    expect(spine[3].line).toBe("Last at version 2 by Owner. Next due 05 Mar 2027, 10:00 UTC. Owners attest every 90 days.");
    expect(spine[4].line).toBe("Live.");
  });

  it("an empty lifecycle: nothing approved, nothing to build or attest, overdue said as such, a retirement with its reason", () => {
    const empty = lifecycleOf({ ...LIFE, versions: [], approvals: [], attestations: [], attestation: { period_days: 90, due_at: null, overdue: false, says: "nothing is due: no version has been approved yet" } });
    expect(spineOf(empty).map((s) => [s.key, s.state, s.line])).toEqual([
      ["registered", "done", "Agent · owner Owner"],
      ["approved", "open", "No version approved yet."],
      ["build", "open", "Nothing approved to declare a build for."],
      ["attested", "open", "Never attested. Nothing is due: no version has been approved yet."],
      ["retired", "open", "Live."],
    ]);
    const late = lifecycleOf({ ...LIFE, attestations: [], attestation: { period_days: 90, due_at: "2026-12-01T00:00:00Z", overdue: true } });
    expect(spineOf(late)[3]).toMatchObject({ state: "overdue", line: "Never attested. Overdue: it was due 01 Dec 2026, 00:00 UTC. Owners attest every 90 days." });
    const gone = lifecycleOf({ ...LIFE, retirement: { id: "wr1", how: "detached", reason: "replaced", replacement: "att-2", by: "lead@x", at: "2026-12-18T05:00:00Z" } });
    expect(spineOf(gone, (id) => (id === "att-2" ? "Triage v2" : id))[4]).toMatchObject({ state: "done", line: "Detached by lead@x: replaced. Replaced by Triage v2." });
    expect(conditionsLine(null)).toBe("");
  });

  it("a failed or unreadable lifecycle read is an error, never an empty spine", async () => {
    answer(404, { error: "there is no workload 'x' on the register" });
    expect(viewOf(await readLifecycle("x"))).toEqual({ kind: "failed", text: "there is no workload 'x' on the register" });
    answer(200, { workload: { id: "x" }, approvals: [], attestations: [], attestation: {} });
    expect(viewOf(await readLifecycle("x")).kind).toBe("failed");
  });
});

describe("the diff between two approved versions (item 5)", () => {
  const V = (number: number, policy: Record<string, unknown> | null) => versionOf({ number, digest: `sha256:${number}`, approved_at: "2026-12-01T10:00:00Z", approved_by: { name: "Lead" }, basis: "person", policy, build: null });
  const V3 = V(3, { grants: ["git.read", "jira.write"], gate_at: "high", limits: { runs_per_hour: 20 }, model: "gemini-2.5-pro" });
  const V2 = V(2, { model: "gemini-2.5-flash", gate_at: "high", grants: ["git.read", "git.write"], limits: { runs_per_hour: 10 }, injection: "block" });
  const V1 = V(1, null);

  it("reads the versions with their policies", async () => {
    const seen = answer(200, { versions: [{ number: 2, digest: "sha256:2", policy: { a: 1 } }, { number: 1, digest: "sha256:1", policy: null }] });
    const view = viewOf(await readVersions("att-1"));
    expect(seen[0]).toMatchObject({ url: "/api/workloads/register/att-1/versions", method: "GET" });
    expect(view.kind === "ok" && view.data.map((v) => [v.number, v.policy])).toEqual([[2, { a: 1 }], [1, null]]);
  });

  it("compares field by field, lists added and removed items, and ignores key order", () => {
    const d = policyDiff(V2, V3);
    expect(d.kind).toBe("diff");
    if (d.kind !== "diff") return;
    expect(d.rows).toEqual([
      { path: "grants", change: "changed", before: '["git.read","git.write"]', after: '["git.read","jira.write"]', added: ["jira.write"], removed: ["git.write"] },
      { path: "injection", change: "removed", before: "block", after: "" },
      { path: "limits.runs_per_hour", change: "changed", before: "10", after: "20" },
      { path: "model", change: "changed", before: "gemini-2.5-flash", after: "gemini-2.5-pro" },
    ]);
    expect(policyDiff(V(4, { b: { y: 1, x: [1, 2] }, a: 1 }), V(5, { a: 1, b: { x: [1, 2], y: 1 } }))).toEqual({ kind: "same" });
  });

  it("a version approved before the register kept policies can't be compared, never 'no change'", () => {
    expect(policyDiff(V1, V3)).toEqual({ kind: "not_comparable", versions: [1] });
    expect(policyDiff(V1, V(0, null))).toEqual({ kind: "not_comparable", versions: [1, 0] });
    expect(versionChoices([V3, V1])).toEqual([
      { key: "3", title: "Version 3", sub: "01 Dec 2026, 10:00 UTC · Lead" },
      { key: "1", title: "Version 1", sub: "01 Dec 2026, 10:00 UTC · Lead", off: "Approved before the register kept policies, so it can't be compared." },
    ]);
    expect(firstPair([V3, V2, V1])).toEqual({ from: "2", to: "3" });
    expect(firstPair([V3, V1])).toEqual({ from: "", to: "3" });
  });

  it("says what there is to compare from a successful read, and a failed read as an error", async () => {
    expect(versionsLine([])).toBe("No version approved yet, so there is nothing to compare.");
    expect(versionsLine([V3])).toBe("One approved version: nothing to compare it with yet.");
    expect(versionsLine([V3, V1])).toBe("2 approved versions, but fewer than two kept their policy, so they can't be compared.");
    expect(versionsLine([V3, V2, V1])).toBe("3 approved versions.");
    answer(403, { error: "you may not see the workload 'att-1'" });
    expect(viewOf(await readVersions("att-1"))).toEqual({ kind: "failed", text: "you may not see the workload 'att-1'" });
    answer(200, { nothing: [] });
    expect(viewOf(await readVersions("att-1")).kind).toBe("failed");
  });
});
