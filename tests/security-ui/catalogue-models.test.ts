import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { CatalogueModelsList, DryRunResult, RecommendationsList, RulesList } from "@/components/security/catalogue";
import { SentForApprovalLine } from "@/components/security/sent-for-approval";
import { catalogueModelsOf, dryRunOf, recommendationsOf, routingRulesOf, sentForApprovalOf } from "@/lib/api/security-ui";
import { html, textOf } from "./harness";

/** The catalogue's models (GET /api/catalogue, catalogue's Model.view() shape with the 0151 fields). */

vi.mock("@/lib/use-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/use-session")>()),
  useSession: () => ({ session: { appRoles: ["auditor"], permissions: ["view"] }, loaded: true, failure: null, can: () => false, signOut: async () => {} }),
}));

const model = (over: Record<string, unknown>) => ({
  id: "m",
  label: "M",
  kind: "chat",
  connection: "vertex",
  tier: "medium",
  price_in: 0.3,
  price_out: 2.5,
  price_source: "entered",
  cleared_for: ["public"],
  state: "offered",
  upstream_name: "m",
  available_until: null,
  data_terms_ref: "DPA-7",
  admission: "ok",
  ...over,
});

const RECORDED = {
  version: 14,
  models: [
    model({ id: "gemini-2.5-flash", label: "Gemini Flash" }),
    model({ id: "gemini-3-pro", label: "Gemini 3 Pro", admission: "pending" }),
    model({ id: "gemini-1.5-pro", label: "Gemini 1.5 Pro", available_until: "2026-09-24T00:00:00Z" }),
    model({ id: "local-small", label: "Local small", price_in: null, price_out: null, upstream_name: "local/small-v2", data_terms_ref: null }),
  ],
};
const NOW = Date.parse("2026-12-10T08:00:00Z");
const row = (out: string, id: string) => textOf(out.match(new RegExp(`<tr[^>]*data-model="${id}"[\\s\\S]*?</tr>`))?.[0] ?? "");

describe("catalogue models", () => {
  const out = html(createElement(CatalogueModelsList, { models: catalogueModelsOf(RECORDED)!.models, now: NOW }));

  it("a pending-admission model reads \"pending admission\"", () => {
    expect(row(out, "gemini-3-pro")).toMatch(/pending admission$/);
    expect(row(out, "gemini-2.5-flash")).toMatch(/offered$/);
  });

  it("an expired one reads \"no longer offered\"", () => {
    expect(row(out, "gemini-1.5-pro")).toMatch(/2026-09-24 DPA-7 no longer offered$/);
  });

  it("unknown price is null, never $0", () => {
    expect(row(out, "local-small")).toContain("no price set · no price set");
    expect(row(out, "local-small")).not.toContain("$0");
    expect(row(out, "local-small")).toContain("local/small-v2");
    expect(row(out, "gemini-2.5-flash")).toContain("$0.3 / M · $2.5 / M");
  });

  it("the auditor is read-only", () => {
    expect(out).not.toMatch(/<button|<input|<select|<textarea/);
  });
});

describe("the catalogue screens over answers recorded from the I2 service (W3-security-ui-26)", () => {
  const fx = (name: string) => JSON.parse(readFileSync(join(__dirname, "fixtures", "i2", `${name}.json`), "utf8")) as { request: string; status: number; body: Record<string, unknown> };
  const RECORDED_AT = Date.parse("2026-12-11T09:00:00Z");

  it("the rules list draws each recorded rule", () => {
    const f = fx("rules");
    const rules = routingRulesOf(f.body)!.rules;
    expect(rules.length).toBeGreaterThan(0);
    const text = textOf(html(createElement(RulesList, { rules, onEdit: () => {} })));
    expect(text).toContain("confidential data stays on the cleared model");
  });

  it("a rule PATCH answering 202 {change} is sent for approval, never shown as saved", () => {
    const f = fx("rule-patch-202");
    expect([f.request.split(" ")[0], f.status]).toEqual(["PATCH", 202]);
    const sent = sentForApprovalOf(f.body);
    expect(sent).not.toBeNull();
    expect(textOf(html(createElement(SentForApprovalLine, { sent: sent!, what: "The rule change" })))).toContain("Sent for approval");
  });

  it("a dry run and the recommendations read from their recorded answers", () => {
    const dry = dryRunOf(fx("rules-dry-run").body)!;
    expect(dry).not.toBeNull();
    expect(textOf(html(createElement(DryRunResult, { dry })))).toMatch(/1 call|calls/);
    const rec = recommendationsOf(fx("recommendations").body);
    expect(rec).not.toBeNull();
    textOf(html(createElement(RecommendationsList, { data: rec!, onOpen: () => {} })));
  });

  it("admission pending, admission failed and an available_until in the past each read as such on the catalogue list", () => {
    const one = (name: string) => (fx(name).body as { model: unknown }).model;
    const models = catalogueModelsOf({ models: [one("model-held"), one("admission-failed"), one("model-expired")] })!.models;
    const text = textOf(html(createElement(CatalogueModelsList, { models, now: RECORDED_AT })));
    expect(text).toContain("pending admission");
    expect(text).toMatch(/admission failed|failed admission/i);
    expect(text).toContain("no longer offered");
  });
});
