/** Right after an app is added its page is asked for, and then the address changes: that read is not cancelled, or the page says it failed. */
import { afterEach, expect, it, vi } from "vitest";
import { readConnect, readMine } from "@/lib/api/connect";
import { readCommand } from "@/lib/api/connect-block";
import { startNavigation } from "@/lib/api/shell";

afterEach(() => vi.unstubAllGlobals());

it.each([["the list of apps", readMine], ["the app's page", () => readConnect("one")], ["its command", () => readCommand("one")]])("%s outlives the change of address", async (_, read) => {
  let answer: (r: Response) => void = () => {};
  vi.stubGlobal("fetch", vi.fn((_url: unknown, init?: RequestInit) => new Promise<Response>((ok, no) => {
    answer = ok;
    init?.signal?.addEventListener("abort", () => no(new DOMException("aborted", "AbortError")));
  })));
  startNavigation("/connect");
  const asked = read();
  asked.catch(() => {});
  startNavigation("/connect/one");
  answer(new Response(JSON.stringify({ apps: [] }), { headers: { "content-type": "application/json" } }));
  await expect(asked).resolves.toBeDefined();
});
