import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * Configuration's tabs (W-shell-19, W-shell-06, verify-1 D4): drawn on the server for a given `?tab=`, with the network
 * stubbed so nothing answers (each panel shows its reading state). Only the open tab's panels are in the markup, and an
 * address with no `?tab=` mounts none until the browser reads the panel after `#`. The request count per tab is
 * measured in a browser on a production build (reports/w2-shell.md, fix round 1).
 */

const nav = vi.hoisted(() => ({ search: "" }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/configuration",
  useSearchParams: () => new URLSearchParams(nav.search),
  useRouter: () => ({ prefetch: () => {}, push: () => {}, replace: () => {} }),
}));
vi.mock("@/lib/use-session", async (orig) => ({
  ...((await orig()) as object),
  useSession: () => ({ session: null, loaded: false, failure: null, can: () => false, signOut: async () => {} }),
  useMachineOrigin: () => undefined,
}));

afterEach(() => vi.unstubAllGlobals());

/** Configuration's module graph, imported once with its own stated budget, so each test times only its render (W3-shell-05). */
const IMPORT_BUDGET_MS = 120_000;
let Configuration: typeof import("@/components/configuration").Configuration;
beforeAll(async () => {
  ({ Configuration } = await import("@/components/configuration"));
}, IMPORT_BUDGET_MS);

async function draw(search: string): Promise<string> {
  nav.search = search;
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  return renderToStaticMarkup(createElement(Configuration));
}


describe("Configuration's tabs", () => {
  it("?tab=connections holds the attached-agent register and nothing else (W-shell-19)", async () => {
    const html = await draw("tab=connections");
    expect(html).toContain('data-tab="connections"');
    expect(html).toContain('id="agents"');
    for (const other of ['id="sources"', 'id="peers"', 'id="egress"']) expect(html).not.toContain(other);
  });

  it("sources, peers and allowed hosts render under their own tab", async () => {
    const html = await draw("tab=sources");
    for (const id of ['id="sources"', 'id="peers"', 'id="egress"']) expect(html).toContain(id);
    expect(html).not.toContain('id="agents"');
  });

  it("Providers and Models are two tabs: where calls go, and what teams may pick (W-shell-06: each within six first-load requests)", async () => {
    const providers = await draw("tab=providers");
    for (const id of ['id="model-connections"', 'id="providers"']) expect(providers).toContain(id);
    expect(providers).not.toContain('id="models"');
    const models = await draw("tab=models");
    expect(models).toContain('id="models"');
    for (const id of ['id="model-connections"', 'id="providers"', 'id="vertex"']) expect(models).not.toContain(id);
  });

  it("an address with no ?tab= (/configuration#peers, where /peers lands) mounts no tab until the browser has read the #, so it never reads Models first (D4)", async () => {
    const html = await draw("");
    expect(html).not.toContain('data-tab="');
    expect(html).toContain("Configuration");
  });

  it("the tab an address names by its # alone: a panel's own tab, Models when it names none", async () => {
    const { configurationTab } = await import("@/components/shell/nav");
    expect(configurationTab(null, "#peers")).toBe("sources");
    expect(configurationTab(null, "#peer-p1")).toBe("sources");
    expect(configurationTab(null, "#model-connections")).toBe("providers");
    expect(configurationTab(null, "#vertex")).toBe("providers");
    expect(configurationTab(null, "#models")).toBe("models");
    expect(configurationTab(null, "")).toBe("models");
  });

  it("only the open tab is mounted: no other tab's panels are in the markup (W-shell-06)", async () => {
    const html = await draw("tab=deployment");
    expect(html.match(/data-tab="/g)).toHaveLength(1);
    for (const id of ['id="models"', 'id="registry"', 'id="agents"', 'id="sources"', 'id="credentials"']) expect(html).not.toContain(id);
    expect(html).toContain('id="deployment"');
  });
});
