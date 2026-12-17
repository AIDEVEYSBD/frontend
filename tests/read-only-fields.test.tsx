import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * Fields that change something are read-only, with the reason, for a person without the permission (W-shell-44
 * QJ-F7, W-shell-45 QJ-F8), and the Appearance panel says a failed read (W-shell-35).
 *
 * The console has no DOM library in its dev dependencies, so a component whose rows appear only after its effects
 * read the service (OfferedModels, AnswerSetting) cannot be drawn with rows here. The gate itself is drawn for each
 * session, and each control of those two components is checked to take its `disabled` from the gate.
 */

const who = vi.hoisted(() => ({ now: { session: null as unknown, loaded: false } }));
vi.mock("@/lib/use-session", () => ({
  useSession: () => ({ ...who.now, failure: null, can: () => false, signOut: async () => {} }),
}));

import { useGate } from "@/components/ui";
import { AppearanceBody, readAccent } from "@/components/appearance";

function Probe() {
  const g = useGate("configure");
  return createElement("i", { "data-off": String(g.off), title: g.why });
}
const draw = (session: unknown, loaded: boolean) => {
  who.now = { session, loaded };
  return renderToStaticMarkup(createElement(Probe));
};

describe("the configure gate (W-shell-44, W-shell-45)", () => {
  it("off with the reason for a person without configure (the auditor)", () => {
    const html = draw({ permissions: ["view", "identity"], appRoles: ["auditor"] }, true);
    expect(html).toContain('data-off="true"');
    expect(html).toContain("Read-only: changing this needs the &quot;configure&quot; permission. Your roles: auditor.");
  });
  it("on for a person holding configure", () => {
    expect(draw({ permissions: ["view", "configure"], appRoles: ["platform_admin"] }, true)).toContain('data-off="false"');
  });
  it("off until the session is read, so a control never looks usable before the console knows who is asking", () => {
    expect(draw(null, false)).toContain('data-off="true"');
  });
});

describe("each control takes its disabled state from the gate", () => {
  const src = (f: string) => readFileSync(join(__dirname, "..", f), "utf8");
  it("OfferedModels: Offer, Tier and the price editor; and a change is never auto-sent while off", () => {
    const s = src("components/settings.tsx");
    const body = s.slice(s.indexOf("export function OfferedModels"));
    expect(body).toMatch(/const gate = useGate\("configure"\)/);
    expect(body).toMatch(/aria-label=\{`Offer \$\{m\.label\}`\} disabled=\{gate\.off\}/);
    expect(body).toMatch(/aria-label=\{`Tier of \$\{m\.label\}`\}\s+disabled=\{gate\.off\}/);
    // Prices: shown to everyone (Google's list prices by default); the Edit button, and the modal, only for platform admins.
    expect(body).toMatch(/\{priceAdmin && \(\s+<Button[^>]*aria-label=\{`Edit the prices of \$\{m\.label\}`\}/);
    expect(body).toMatch(/\{editing &&\s+priceAdmin &&/);
    expect(body).toMatch(/const priceAdmin = !gate\.off && Boolean\(session\?\.roles\?\.includes\("platform_admin"\)\)/);
    expect(body).toMatch(/if \(gate\.off\) return;\s+setConfig\(next\);/);
    expect(body).toMatch(/\{gate\.off && gate\.why && \(/);
  });
  it("the application dashboard's 'Answers in the console's chat' field", () => {
    const s = src("components/application-dashboard.tsx");
    expect(s).toMatch(/aria-label="Answers in the console's chat" disabled=\{gate\.off\}/);
    expect(s).toMatch(/gate\.off && gate\.why \? gate\.why : ANSWERS_HINT/);
  });
});

describe("a failed GET /api/ui is said in the Appearance panel (W-shell-35)", () => {
  it("readAccent turns a failure into the panel's sentence, and the panel draws it", async () => {
    const failing = vi.fn(async () => new Response(JSON.stringify({ error: "the ui store is unavailable" }), { status: 503, headers: { "content-type": "application/json", "x-request-id": "r1" } }));
    const message = await readAccent(failing as unknown as typeof fetch).then(() => "", (e: Error) => e.message);
    expect(message).toMatch(/^The appearance setting could not be read: .*the ui store is unavailable/);
    const html = renderToStaticMarkup(createElement(AppearanceBody, { accent: null, busy: false, error: message, choose: () => {} }));
    expect(html).toContain('role="alert"');
    expect(html).toContain("The appearance setting could not be read");
  });
  it("a service that does not answer is said too", async () => {
    const dead = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    await expect(readAccent(dead as unknown as typeof fetch)).rejects.toThrow(/^The appearance setting could not be read: fetch failed/);
  });
});
