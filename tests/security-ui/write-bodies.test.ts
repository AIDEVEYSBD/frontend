import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { proposeWithEgress } from "@/components/model-connections";
import { saveModelSettings } from "@/lib/api/security-ui";
import { answer } from "./harness";

/**
 * W3-security-ui-11: the console proxy answered 411 to writes that arrived chunked with no length (shell's proxy.ts,
 * W3-shell-01). This team's part: none of its writes streams a body. Each goes as a JSON string through shell's sendJson or
 * the typed client, so the browser sends it with a Content-Length.
 */

afterEach(() => vi.unstubAllGlobals());

const ROOT = join(__dirname, "..", "..");
const DIRS = ["components/security", "app/guardrails", "app/policy", "app/control", "app/guardian", "app/finops", "app/compliance", "app/observability/controls"];
const FILES = [
  "components/control.tsx",
  "components/stop-form.tsx",
  "components/policy.tsx",
  "components/guardian.tsx",
  "components/finops.tsx",
  "components/compliance.tsx",
  "components/model-connections.tsx",
  "components/model-clearance.tsx",
  "components/deployment-controls.tsx",
  "components/steer.tsx",
  "lib/api/security-ui.ts",
];

function under(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(join(ROOT, dir))) {
    const full = join(ROOT, dir, name);
    if (statSync(full).isDirectory()) out.push(...under(relative(ROOT, full)));
    else if (/\.(ts|tsx)$/.test(name)) out.push(relative(ROOT, full));
  }
  return out;
}

describe("this team's writes carry a length (W3-security-ui-11)", () => {
  it("no security-ui file builds a streamed request body", () => {
    const files = [...DIRS.flatMap(under), ...FILES];
    expect(files.length).toBeGreaterThan(40);
    const streamed = files.filter((f) => /ReadableStream|duplex\s*:|body:\s*(?:new Blob|stream)/.test(readFileSync(join(ROOT, f), "utf8")));
    expect(streamed).toEqual([]);
  });

  it("a proposal and a settings save each go as one JSON string", async () => {
    const seen: RequestInit[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit = {}) => {
        seen.push(init);
        return answer(200, { connection: { id: "conn-1", kind: "openai", label: "x", state: "proposed", not_attested: [] }, settings: {} });
      }),
    );
    await proposeWithEgress({ kind: "openai", label: "x", base_url: "https://gateway.example.test/v1" } as Parameters<typeof proposeWithEgress>[0], null);
    await saveModelSettings({ default_model: "m" } as Parameters<typeof saveModelSettings>[0]).catch(() => undefined);
    expect(seen.length).toBe(2);
    for (const init of seen) {
      expect(typeof init.body).toBe("string");
      expect((init as { duplex?: unknown }).duplex).toBeUndefined();
    }
  });
});
