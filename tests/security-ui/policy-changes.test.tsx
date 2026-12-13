import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { ChangesListView, changePageHref } from "@/components/policy";
import { changeBlocked } from "@/components/security/screening-modes";
import { policyChangeListOf, targetKindsOf } from "@/lib/api/l9";
import { modeChange, policyDoorFor, reviewShowsMode, workloadModeOf } from "@/lib/api/security-ui";
import { html } from "./harness";

/**
 * Policy changes on /policy (W3-security-ui-21) and a screening-mode change through review (W3-security-ui-35, RW-79), over
 * answers recorded from the I2 service (fixtures/i2, record_i2.py): the policy targets, the register before and after, and the
 * proposed and approved changes for an attached agent and an application.
 */

vi.mock("@/lib/use-session", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/use-session")>()), useSession: () => ({ session: null, loaded: true, can: () => true, signOut: async () => {} }) }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ replace: () => {}, push: () => {}, refresh: () => {} }), usePathname: () => "/policy" }));

const ROOT = join(__dirname, "..", "..");
const fx = (name: string) => JSON.parse(readFileSync(join(__dirname, "fixtures", "i2", `${name}.json`), "utf8")) as { request: string; status: number; body: Record<string, unknown> };

describe("a policy change row opens a modal with Go to page (W3-security-ui-21)", () => {
  const made = [fx("mode-change-attached"), fx("mode-change-application")].map((f) => f.body);
  const list = policyChangeListOf({ changes: made });

  it("each row is a button that opens a dialog; no row is a link, so the address does not change", () => {
    const opened: string[] = [];
    const h = html(createElement(ChangesListView, { list, onSelect: (c) => opened.push(c.id) }));
    const rows = [...h.matchAll(/<div role="button"[^>]*>/g)].map((m) => m[0]);
    expect(rows).toHaveLength(2);
    for (const r of rows) expect(r).toContain('aria-haspopup="dialog"');
    expect(h).not.toMatch(/<a\b[^>]*href=/);
  });

  it("the modal the row opens carries Go to page, the change's own page", () => {
    expect(changePageHref(made[0].id as string)).toBe(`/policy?change=${made[0].id}`);
    const src = readFileSync(join(ROOT, "components", "policy.tsx"), "utf8");
    expect(src).toMatch(/onSelect=\{\(c\) => setOpened\(changeHead\(c\)\)\}/);
    expect(src).toMatch(/<DrillModal title=\{opened\.title\} subtitle=\{opened\.subtitle\} href=\{changePageHref\(opened\.id\)\}/);
  });
});

describe("a screening-mode change goes through a reviewed change on the I2 service (W3-security-ui-35, RW-79)", () => {
  const targets = targetKindsOf(fx("policy-targets").body);

  it("the service lists the attached and application targets as taking the mode", () => {
    expect(policyDoorFor(targets, "attached", "screening_mode")).toBe(true);
    expect(policyDoorFor(targets, "application", "screening_mode")).toBe(true);
    expect(policyDoorFor(targets, "application", "screening_modes")).toBe(true);
  });

  for (const kind of ["agent", "application"] as const) {
    it(`"Change mode" is on for an approved ${kind}, the proposal is a reviewed change whose diff shows the field, and the register reads the new mode back`, () => {
      const before = workloadModeOf(fx(`register-${kind}-before`).body)!;
      expect(before.kind).toBe(kind);
      expect(before.approved).toBe(true);
      expect(changeBlocked(before, policyDoorFor(targets, "application", "screening_mode"))).toBe("");

      const way = modeChange(before, "monitor", "screening review", policyDoorFor(targets, "application", "screening_mode"))!;
      expect(way.via).toBe("review");
      const recorded = fx(kind === "agent" ? "mode-change-attached" : "mode-change-application");
      expect(recorded.request).toBe("POST /api/policy/changes");
      expect(recorded.status).toBe(201);
      if (way.via === "review") {
        expect(way.body.target).toEqual(recorded.body.target);
        expect(way.body.proposed).toEqual(recorded.body.proposed);
      }
      expect(reviewShowsMode(recorded.body, "screening_mode")).toBe(true);

      const approved = fx(kind === "agent" ? "mode-change-attached-approved" : "mode-change-application-approved");
      expect(approved.status).toBe(200);
      expect(approved.body.state).toBe("applied");
      expect(workloadModeOf(fx(`register-${kind}-after`).body)!.mode).toBe("monitor");
      expect(before.mode).toBe("enforce");
    });
  }
});
