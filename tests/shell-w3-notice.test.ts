import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { guardedFetch, refusalNotice } from "@/lib/api/client";

/**
 * W3-shell-V2-06: the shell's floating notice for a refused answer (components/shell/app-shell.tsx installs
 * `guardedFetch`). Seen in fix round 2's browser pass: a support operator opening Configuration's Access tab got the keys
 * card's own 403 sentence and, at the same time, a floating alert with the same sentence for that read and for a
 * permission list read behind the Mint form. contracts/12 §7 draws a 403 inline; the notice is for refused writes.
 */

const ORIGIN = "https://console.saros.test";
const SENTENCE = "this needs the 'identity' permission, which your role does not hold";

function run(status: number, body: unknown) {
  const seen = { reauth: 0, denied: [] as string[] };
  const orig = (async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })) as typeof fetch;
  const f = guardedFetch(orig, { reauth: () => void seen.reauth++, denied: (s) => void seen.denied.push(s) }, ORIGIN);
  return { f, seen };
}

describe("W3-shell-V2-06: a refused read is drawn by its page; a refused write raises the notice", () => {
  it("a GET refused 403 (a plain path, or the generated client's absolute Request) raises no notice and is returned unchanged", async () => {
    const { f, seen } = run(403, { error: SENTENCE, needs: "identity" });
    const a = await f("/api/keys");
    const b = await f(new Request(`${ORIGIN}/api/iam/users`));
    expect([a.status, b.status]).toEqual([403, 403]);
    expect(await a.json()).toEqual({ error: SENTENCE, needs: "identity" });
    expect(seen).toEqual({ reauth: 0, denied: [] });
  });

  it("a write refused 403 raises the notice with the service's sentence, whether the method is in init or on a Request", async () => {
    const { f, seen } = run(403, { error: SENTENCE, needs: "iam" });
    await f("/api/keys", { method: "POST", body: "{}" });
    await f(new Request(`${ORIGIN}/api/keys/k1`, { method: "DELETE" }));
    await f("/api/config", { method: "patch" });
    expect(seen.denied).toEqual([SENTENCE, SENTENCE, SENTENCE]);
  });

  it("a 401 that asks for a new sign-in sends the person to it, for a read as for a write", async () => {
    const { f, seen } = run(401, { error: "sign in again", reauth: true });
    await f("/api/runs");
    await f("/api/runs", { method: "POST" });
    expect(seen).toEqual({ reauth: 2, denied: [] });
  });

  it("a 401 that does not ask for a new sign-in still raises the notice, for a read as for a write (the guard owns 401)", async () => {
    const { f, seen } = run(401, { error: "your session has ended" });
    await f("/api/runs");
    await f("/api/runs", { method: "POST" });
    expect(seen).toEqual({ reauth: 0, denied: ["your session has ended", "your session has ended"] });
  });

  // The guard above is right only if the shell installs it. The shell's frame needs a browser to mount, so its install
  // site is read from the source: window.fetch is assigned once, through guardedFetch.
  it("components/shell/app-shell.tsx installs guardedFetch as window.fetch, and wraps fetch no other way", () => {
    const src = readFileSync(join(__dirname, "..", "components", "shell", "app-shell.tsx"), "utf8");
    const assigned = [...src.matchAll(/window\.fetch\s*=\s*([A-Za-z_]+)\(/g)].map((m) => m[1]);
    expect(assigned).toEqual(["guardedFetch"]);
    expect(src).not.toMatch(/af:denied", \{ detail: j\.error/);
  });

  it("sign-in answers, other origins and successes raise nothing", async () => {
    for (const [status, path, method] of [[403, "/api/auth/session", "POST"], [403, "https://elsewhere.test/api/keys", "POST"], [200, "/api/keys", "POST"]] as const) {
      const { f, seen } = run(status, { error: SENTENCE });
      await f(path, { method });
      expect(seen).toEqual({ reauth: 0, denied: [] });
    }
    expect(refusalNotice("HEAD", "/api/keys", 403)).toBe(false);
    expect(refusalNotice("OPTIONS", "/api/keys", 403)).toBe(false);
    expect(refusalNotice("PUT", "/api/keys", 401)).toBe(true);
    expect(refusalNotice("GET", "/api/keys", 401)).toBe(true);
  });
});
