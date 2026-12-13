import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { BatchOpener, batchFrom, type BatchServed } from "@/components/control";
import { batchReadingsOf } from "@/lib/api/security-ui";
import type { Gate } from "@/lib/api/l5";
import { buttonsOf, html, textOf } from "./harness";

/**
 * "Answer N together" on /control follows the service's reading of who may answer (W3-security-ui-03), over two recorded
 * I2 answers of `GET /api/inbox?kind=run_gate` (fixtures/i2, record_i2.py): the same two gates of one agent, naming
 * `sastx:reviewer`, read by a platform admin who holds no such role, once with `gate_admin_override=refused` and once with
 * `allowed`. The person here is an administrator by roles in both cases: only the service's reading differs.
 */

vi.mock("@/lib/use-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/use-session")>()),
  useSession: () => ({
    session: { appRoles: ["administrator"], permissions: ["view", "configure", "run", "approve"], roles: [], groups: [] },
    loaded: true,
    failure: null,
    can: () => true,
    signOut: async () => {},
  }),
}));

const ROOT = join(__dirname, "..", "..");
const fixture = (name: string) => JSON.parse(readFileSync(join(__dirname, "fixtures", "i2", `${name}.json`), "utf8")) as { status: number; body: { items: Record<string, unknown>[] } };

const refused = fixture("inbox-run-gate-admin");
const allowed = fixture("inbox-run-gate-admin-allowed");

/** The gates the inbox lists, as the console's gate list holds them (one agent, one shape, the gate's approvers). */
const gates: Gate[] = refused.body.items.map(
  (i) =>
    ({
      run: i.id as string,
      agent: (i.subject as { name: string }).name,
      shape: (i.detail as { shape: Gate["shape"] }).shape,
      approvers: (i.detail as { approvers: string[] }).approvers,
    }) as Gate,
);
const ticked = new Set(gates.map((g) => g.run));
const served = (body: unknown): BatchServed => ({ state: "ok", readings: batchReadingsOf(body) });

const opener = (b: ReturnType<typeof batchFrom>) => buttonsOf(html(createElement(BatchOpener, { count: b.gates.length, check: b.check, override: b.override, onOpen: () => {}, onClear: () => {} }))).find((x) => x.text.startsWith("Answer"))!;

describe("the batch gate opener follows the service's reading (W3-security-ui-03)", () => {
  it("two gates of one agent and one shape, recorded from the I2 service", () => {
    expect(refused.status).toBe(200);
    expect(allowed.status).toBe(200);
    expect(gates).toHaveLength(2);
    expect(new Set(gates.map((g) => g.agent)).size).toBe(1);
  });

  it("a platform admin the service refuses (gate_admin_override=refused) sees the opener off, with the service's sentence", () => {
    const b = batchFrom(gates, ticked, served(refused.body));
    expect(b.check.ok).toBe(false);
    const why = refused.body.items[0].why_not as string;
    expect(b.check.reason).toContain(why);
    const button = opener(b);
    expect(button.off).toBe(true);
    expect(button.reason).toContain("refuses the platform-admin override");
  });

  it("the same person, whom the service lets answer (allowed), sees it on", () => {
    const b = batchFrom(gates, ticked, served(allowed.body));
    expect(b.check).toEqual({ ok: true, reason: "" });
    expect(opener(b).off).toBe(false);
  });

  it("a gate the service would record as a platform-admin override is marked beside the opener", () => {
    // I2 sets `answers_as` on approval-request gates only; a run gate's item carries null (patch request to approvals). This
    // reading is the recorded allowed answer with the field the service gives on its other gate kind.
    const marked = { items: allowed.body.items.map((i) => ({ ...i, answers_as: "platform_admin_override" })) };
    const b = batchFrom(gates, ticked, served(marked));
    expect(b.override).toEqual(gates.map((g) => g.run));
    const h = html(createElement(BatchOpener, { count: 2, check: b.check, override: b.override, onOpen: () => {}, onClear: () => {} }));
    expect(textOf(h)).toContain("Platform-admin override");
    expect(batchFrom(gates, ticked, served(allowed.body)).override).toEqual([]);
  });

  it("while the reading is on its way the opener waits, and a reading that fails leaves it on (the service checks on answer)", () => {
    expect(batchFrom(gates, ticked, { state: "reading" }).check.ok).toBe(false);
    const failed = batchFrom(gates, ticked, { state: "failed", message: "The service did not answer." });
    expect(failed.check.ok).toBe(true);
  });

  it("no security-ui file decides who may answer by roles: none imports gateAccess or batchable", () => {
    const files = ["components/control.tsx", "components/run-limits.tsx", "components/guardian.tsx", "components/finops.tsx", "components/policy.tsx"]
      .concat(walk(join(ROOT, "components", "security")).map((f) => f.slice(ROOT.length + 1)));
    for (const f of files) {
      const src = readFileSync(join(ROOT, f), "utf8");
      expect(src, f).not.toMatch(/\b(gateAccess|batchable)\b/);
    }
  });
});

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(n) ? [p] : [];
  });
}
