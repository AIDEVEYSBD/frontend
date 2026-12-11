import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { READING_MACHINE_ORIGIN, machineLine } from "@/lib/site";

/**
 * W-shell-38: the machine address Configuration prints is the deployment's configured one (PUBLIC_API_URL, answered
 * on the session as `machineOrigin`), never a host derived from the browser or the console's own address.
 */

describe("the machine address printed (W-shell-38)", () => {
  it("is the session's machineOrigin with the path, as configured", () => {
    expect(machineLine("https://api.saros.test", "/api/mcp/server", "MCP clients cannot reach it")).toBe("https://api.saros.test/api/mcp/server");
  });
  it("with none configured, says so naming the setting", () => {
    expect(machineLine(null, "/api/mcp/server", "MCP clients cannot reach it")).toBe("No machine address set (PUBLIC_API_URL): MCP clients cannot reach it.");
  });
  it("while the session is read, says that", () => {
    expect(machineLine(undefined, "/api/mcp/server", "x")).toBe(READING_MACHINE_ORIGIN);
  });
  it("the shell files that print it never build it from window.location or the console's origin", () => {
    for (const f of ["components/configuration.tsx", "lib/site.ts", "lib/use-session.ts", "components/attached-agents.tsx"]) {
      const s = readFileSync(join(__dirname, "..", f), "utf8");
      expect(s, f).not.toMatch(/window\.location\.(origin|host|hostname|protocol)/);
      expect(s, f).not.toMatch(/machineAddress\(\s*publicOrigin\(/);
    }
    expect(readFileSync(join(__dirname, "..", "lib/use-session.ts"), "utf8")).toMatch(/session\.machineOrigin \?\? null/);
  });
});
