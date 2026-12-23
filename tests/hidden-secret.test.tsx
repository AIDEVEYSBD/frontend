import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: () => {}, replace: () => {} }), useSearchParams: () => new URLSearchParams() }));

// Dialogs open in a portal, which a render to text does not draw.
vi.mock("@/components/kit/Dialog", async (orig) => ({ ...(await orig<object>()), Dialog: ({ children }: { children: React.ReactNode }) => h("div", null, children) }));
vi.mock("@/components/drill", async (orig) => ({ ...(await orig<object>()), DrillModal: ({ children }: { children: React.ReactNode }) => h("div", null, children) }));

import { ToastProvider } from "@/components/kit/Toast";
import { ShownOnce } from "@/components/connect/secrets";
import { SecretOnce } from "@/components/app-signin/secret";
import { Guide } from "@/components/access/app-wizard";

/** A new key or secret is not in the page until Show is pressed; Copy is there all the time; and it is shown in one place. */

const SECRET = "saros_THE-REAL-ONE";
const draw = (el: React.ReactElement) => renderToStaticMarkup(h(ToastProvider, null, el));
const src = (f: string) => readFileSync(join(__dirname, "..", f), "utf8");

describe("a new secret", () => {
  const screens: [string, React.ReactElement][] = [
    ["a new key on Connect", h(ShownOnce, { title: "Copy the new key now", label: "The key", value: SECRET, line: "", name: "KEY", onClose: () => {} })],
    ["a sign-in secret", h(SecretOnce, { clientId: "sso_1", secret: SECRET, waiting: false, onClose: () => {} })],
    ["the guide of a new app", h(Guide, { name: "Desk", onClose: () => {}, sent: { requestId: "1", clientSecret: SECRET, team: { issuer: "https://i.example.com", client_id: "sso_1" } } as never })],
  ];
  for (const [what, el] of screens)
    it(`${what}: hidden, once, with Show and Copy`, () => {
      const html = draw(el);
      expect(html).not.toContain(SECRET);
      expect(html.match(/data-hidden-secret="hidden"/g)).toHaveLength(1);
      expect(html).toMatch(/aria-label="Show the [a-z ]+"/);
      expect(html).toMatch(/>Copy</);
    });
  it("the guide's variables leave the secret empty instead of giving it a second time", () => {
    expect(draw(screens[2][1]).replace(/<[^>]+>/g, "")).toMatch(/SAROS_CLIENT_SECRET=(?!saros)/);
  });
  it("no screen that holds one writes it to storage, the address or the log", () => {
    for (const f of ["components/kit/HiddenSecret.tsx", "components/connect/secrets.tsx", "components/connect/copy.tsx", "components/app-signin/secret.tsx", "components/access/sso/clients.tsx", "components/access/app-wizard.tsx", "components/api-keys.tsx", "components/onboarding/record.tsx"]) expect(src(f), f).not.toMatch(/localStorage|sessionStorage|console\.|history\.(push|replace)State/);
    // The onboarding draft is kept for the tab, never with the key it was answered.
    expect(src("components/onboarding/wizard.tsx")).toMatch(/setItem\(DRAFT_STORE, JSON\.stringify\(\{ draft, at, clientKey \}\)\)/);
  });
  it("the key is not repeated in the code to paste, nor drawn behind its own dialog", () => {
    expect(src("components/onboarding/wizard.tsx")).not.toContain("keyText");
    expect(src("components/api-keys.tsx")).toContain("minted && !(minting && justMinted) && shownOnce");
  });
});
