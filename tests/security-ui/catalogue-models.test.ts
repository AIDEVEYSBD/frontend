import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { CatalogueModelsList } from "@/components/security/catalogue";
import { catalogueModelsOf } from "@/lib/api/security-ui";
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
