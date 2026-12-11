import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { loadSession, useSession } from "@/lib/use-session";

/**
 * W-shell-42 (QJ-F6): the real hook, not a mock. Once the module holds a read session, a server render (which is what
 * the client's hydrating render must reproduce) still gives loaded = false, so a permission-gated control hydrates
 * exactly as the server drew it.
 */

afterEach(() => vi.unstubAllGlobals());

function Probe() {
  const { loaded, can } = useSession();
  return createElement("i", { "data-loaded": String(loaded), "data-configure": String(can("configure")) });
}

describe("useSession's first render (W-shell-42)", () => {
  it("is loaded = false on the server snapshot even when the module already holds a session", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ signedIn: true, user: "auditor", roles: ["admin"], permissions: ["view", "configure"] }), { status: 200, headers: { "content-type": "application/json" } })));
    const session = await loadSession(true);
    expect(session?.signedIn).toBe(true);
    const html = renderToString(createElement(Probe));
    expect(html).toContain('data-loaded="false"');
    expect(html).toContain('data-configure="false"');
  });
});
