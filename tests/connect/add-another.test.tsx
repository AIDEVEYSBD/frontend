import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

let held: string[] = [];
let state = 0;
const APPS = [{ ref: "a", name: "App A", kind: "Agent" }, { ref: "b", name: "App B", kind: "Agent" }];
/* The first state TeamHome holds is what the service answered; the test gives it as answered. */
vi.mock("react", async (real) => {
  const R = await real<typeof import("react")>();
  return { ...R, useState: (init: unknown) => R.useState(state++ === 0 ? { apps: APPS, error: "" } : init) };
});
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: () => {} }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/use-session", () => ({ useSession: () => ({ loaded: true, session: { name: "P", permissions: held }, can: (p: string) => held.includes(p) }) }));

import { TeamHome } from "@/components/connect/home";

const draw = (permissions: string[]) => {
  held = permissions;
  state = 0;
  return renderToStaticMarkup(h(TeamHome, { name: "P", signOut: () => {}, canSignOut: false, fallback: "NO ACCESS" }));
};

it("Your apps offers another app to whoever may ask for one, and to nobody else", () => {
  const html = draw(["request"]);
  expect(html).toContain("App B");
  expect(html).toContain("Add another app");
  const none = draw([]);
  expect(none).toContain("App B");
  expect(none).not.toContain("Add another app");
});
