/** /connect/{id} opens the same app by the use case's id and by its agent's, for a team member, for its owner, and for an admin. */
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

let path = "";
let mine: object[] = [];
const AGENT = [{ ref: "scan-agent", name: "Code scan", kind: "Agent", use_case: "scan" }];
vi.mock("next/navigation", () => ({ usePathname: () => path, useRouter: () => ({ push: () => {} }) }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("react", async (real) => {
  const r = await real<typeof import("react")>();
  // The list is there from the first draw: a render to text runs no effect.
  return { ...r, useState: (v: unknown) => r.useState(v && typeof v === "object" && "apps" in v ? { apps: mine, error: "" } : v) };
});
vi.mock("@/lib/use-session", () => ({ useSession: () => ({ session: null, can: () => true }) }));
vi.mock("@/components/connect/app-page", () => ({ AppPage: ({ reference, name }: { reference: string; name: string }) => h("i", { "data-app": reference }, name) }));

import { TeamHome } from "@/components/connect/home";
import { ConnectPageView } from "@/components/connect/page";

beforeEach(() => void (mine = AGENT));
const home = () => renderToStaticMarkup(h(TeamHome, { name: "Sam", signOut: () => {}, canSignOut: true, fallback: "NO ACCESS" }));

for (const id of ["scan", "scan-agent"]) {
  it(`a team member or owner at /connect/${id}`, () => {
    path = `/connect/${id}`;
    const html = home();
    expect(html).toMatch(/<h1[^>]*>Code scan<\/h1>/);
    expect(html).toContain(`<i data-app="${id}">Code scan</i>`);
  });
  it(`an admin at /connect/${id}`, () => {
    expect(renderToStaticMarkup(h(ConnectPageView, { reference: id }))).toContain(`data-app="${id}"`);
  });
}

it("the bar leads to Runs for an agent's owner or team, and not for somebody with only a sign-in app", () => {
  path = "/connect";
  expect(home()).toMatch(/<a[^>]*href="\/runs"[^>]*>Runs</);
  mine = [{ ref: "app:desk", name: "Desk", kind: "Sign-in app" }];
  expect(home()).not.toContain('href="/runs"');
});

it("a use case nothing runs yet shows its name and what to do, and nothing to connect", () => {
  path = "/connect";
  mine = [{ ref: "hunt", name: "Hunting", kind: "Workload", no_agent: true }];
  const html = home();
  expect(html).toMatch(/<h1[^>]*>Hunting<\/h1>/);
  expect(html).toContain("Not added to Saros yet.");
  expect(html).not.toContain("data-app");
  expect(html).not.toContain('href="/runs"');
});
