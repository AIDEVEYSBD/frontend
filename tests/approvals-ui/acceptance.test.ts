import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";

/* W-approvals-ui-04: criteria with measured values (met, not met, "no result" for null; never 0, never "not met"),
   sign-off per role, and the Sign button by the service's signer identity, never by email alone. */

vi.mock("@/lib/workloads", async (real) => ({ ...(await real<Record<string, unknown>>()), useWorkloadOffers: () => ({ status: "ready", data: [{ id: "sast", name: "Code scanning" }], error: null, refreshing: false, reload() {} }) }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(""), useRouter: () => ({ replace() {}, push() {} }), usePathname: () => "/acceptance" }));
vi.mock("@/components/drill", async () => ({ ...(await import("./support")), DrillLink: () => null, useDrill: () => ({ open() {} }) }));

import { AcceptanceRecord, measured, signerOf } from "@/components/acceptance";
import type { Acceptance } from "@/lib/api/pending";
import { buttons, html, textOf } from "./support";

const ME = { sub: "user-7", email: "reviewer@example.test" };

const record = (signoffs: Acceptance["signoffs"]): Acceptance => ({
  use_case: "sast",
  agent: "sast-agent",
  status: "in_test",
  digest: "sha256:abc",
  criteria: [
    { id: "c1", text: "Precision", threshold: 0.9, direction: "at_least", value: 0.95, met: true },
    { id: "c2", text: "Recall", threshold: 0.8, direction: "at_least", value: 0.6, met: false },
    { id: "c3", text: "False positive rate", threshold: 0.1, direction: "at_most", value: null, met: null },
  ],
  issues: [],
  signoffs,
});

const rowOf = (markup: string, text: string) => {
  const row = [...markup.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((m) => m[1]).find((r) => textOf(r).includes(text));
  return row ? textOf(row) : "";
};

describe("criteria", () => {
  it("render met, not met, and no result for a null value (never 0, never not met)", () => {
    const markup = html(createElement(AcceptanceRecord, { record: record([]), me: ME, onChanged() {} }));
    expect(rowOf(markup, "Precision")).toContain("Met");
    expect(rowOf(markup, "Recall")).toContain("Not met");
    const fpr = rowOf(markup, "False positive rate");
    expect(fpr).toContain("No result");
    expect(fpr).not.toContain("Not met");
    expect(fpr).not.toMatch(/(^| )0( |$)/);
    expect(measured({ id: "x", text: "", value: null })).toBeNull();
    expect(measured({ id: "x", text: "", result: 3 })).toBe(3);
  });
});

describe("sign-off per role, by identity", () => {
  const signoffs: Acceptance["signoffs"] = [
    { role: "Security lead", person: { email: "reviewer@example.test", name: "Reviewer" } },
    { role: "Product owner", person: { email: "owner@example.test", name: "Owner", user_id: "user-7" } },
    { role: "Auditor", person: { email: "reviewer@example.test", name: "Reviewer" }, can_sign: false, why_not: "You entered a result on this record." },
    { role: "Operations", person: { email: "ops@example.test", name: "Ops" }, can_sign: true },
  ];
  it("each role renders its own row", () => {
    const markup = html(createElement(AcceptanceRecord, { record: record(signoffs), me: ME, onChanged() {} }));
    for (const r of ["Security lead", "Product owner", "Auditor", "Operations"]) expect(rowOf(markup, r)).toContain(r);
  });
  it("a signer matched only by email is not offered Sign; the bound user id and the service's can_sign are", () => {
    expect(signerOf(signoffs[0], ME).mine).toBe(false);
    expect(signerOf(signoffs[1], ME).mine).toBe(true);
    expect(signerOf(signoffs[2], ME)).toEqual({ mine: false, why: "You entered a result on this record." });
    expect(signerOf(signoffs[3], ME).mine).toBe(true);
    const markup = html(createElement(AcceptanceRecord, { record: record(signoffs), me: ME, onChanged() {} }));
    expect(buttons(markup).filter((b) => b.label === "Sign")).toHaveLength(2);
    expect(rowOf(markup, "Security lead")).not.toContain("Sign ");
    expect(rowOf(markup, "Security lead")).toContain("to be signed by Reviewer");
    expect(rowOf(markup, "Auditor")).toContain("You entered a result on this record.");
  });
});
