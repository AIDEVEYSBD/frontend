import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * 12-18: a rate from Saros's shipped price list (source "shipped") is always named so on the price screens, never as Google's list:
 * the model table's status, the price itself, the model's own table, and the admin's price dialog. An estimated rate (from
 * OpenRouter's price) is marked as an estimate.
 */

vi.mock("next/navigation", () => ({
  usePathname: () => "/configuration",
  useSearchParams: () => new URLSearchParams("tab=models"),
  useRouter: () => ({ prefetch: () => {}, push: () => {}, replace: () => {} }),
}));

// Dialogs draw into a portal; here they draw their content inline, so the static markup holds it.
vi.mock("@/components/drill", async (orig) => ({
  ...(await orig<typeof import("@/components/drill")>()),
  DrillModal: ({ title, subtitle, children }: { title: string; subtitle?: string; children: unknown }) =>
    createElement("div", null, title, subtitle, children as never),
}));
vi.mock("@/components/kit/Dialog", async (orig) => ({
  ...(await orig<typeof import("@/components/kit/Dialog")>()),
  Dialog: ({ children }: { children: unknown }) => createElement("div", null, children as never),
}));

import { fromWords, ModelModal, Price, Status, type Listed, type Rate } from "@/components/list-prices";
import { ModelPricesEdit } from "@/components/model-prices-edit";

const google = (usd: number): Rate => ({ usd, item: "Gemini 2.5 Pro Text Input - Predictions", sku: "A1", effective: "2026-12-18" });
const page = (usd: number): Rate => ({
  usd,
  item: "xAI grok-4.7 (Google, Partner Models Pricing page)",
  sku: "",
  effective: "2026-12-18",
  source: "shipped",
  basis: "google_page",
});
const estimate = (usd: number): Rate => ({ ...page(usd), item: "OpenRouter's price $1 × 2: the highest ratio seen", basis: "estimate" });

const row = (rates: Listed["rates"], more: Partial<Listed> = {}): Listed => ({
  endpoint: "conn-global",
  location: "global",
  model: "xai/grok-4.7",
  stage: "",
  name: "xai/grok-4.7",
  note: "",
  rates,
  long_threshold: null,
  missing: {},
  reason: "",
  offered: true,
  read_at: null,
  shipped: Object.keys(rates),
  ...more,
});

describe("rates from Saros's shipped price list", () => {
  it("are named Saros list, never Google's", () => {
    expect(fromWords(page(2))).toBe("Saros list");
    expect(fromWords(estimate(2))).toBe("Saros list, estimated");
    expect(fromWords(google(2))).toBe("Google list");
    const status = renderToStaticMarkup(createElement(Status, { r: row({ price_in: page(2), price_out: page(6) }) }));
    expect(status).toContain("Saros list");
    expect(status).not.toContain("From Google");
  });

  it("mark an estimate in the status and on the price", () => {
    expect(renderToStaticMarkup(createElement(Status, { r: row({ price_in: estimate(2), price_out: estimate(6) }) }))).toContain("Estimated");
    expect(renderToStaticMarkup(createElement(Price, { rate: estimate(2) }))).toContain("~");
  });

  it("say Google + Saros list when the shipped list only fills what Google's lacks", () => {
    const mixed = row({ price_in: google(1.25), price_out: google(10), price_cached_in: page(0.125) }, { read_at: "2026-12-18T00:00:00Z", shipped: ["price_cached_in"] });
    expect(renderToStaticMarkup(createElement(Status, { r: mixed }))).toContain("Google + Saros list");
  });

  it("are named in the model's own table, with what each rests on", () => {
    const html = renderToStaticMarkup(
      createElement(ModelModal, { r: row({ price_in: page(2), price_out: page(6) }, { google_reason: "Google's price list has no xai items" }), onClose: () => {} }),
    );
    expect(html).toContain("Saros&#x27;s shipped price list: Google&#x27;s partner pricing page");
    expect(html).toContain("priced from Saros&#x27;s shipped list");
    expect(html).toContain("no xai items");
  });

  it("are named in the admin's price dialog", () => {
    const html = renderToStaticMarkup(
      createElement(ModelPricesEdit, {
        model: "xai/grok-4.7",
        claude: false,
        current: { price_in: null, price_out: null, price_cached_in: null, price_cache_write: null },
        listed: row({ price_in: page(2), price_out: page(6), price_cached_in: page(0.5) }),
        onSave: () => {},
        onClose: () => {},
      }),
    );
    expect(html).toContain("Saros list: $2.00");
    expect(html).not.toContain("Google: $");
    expect(html).toContain("Use list prices");
  });
});
