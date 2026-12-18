import { describe, expect, it } from "vitest";
import { gatewayLine, notBuiltLine } from "@/components/apps/list-lines";

/** Row 30: the "Not built:" line and the "Gateway: <address>" line under the Apps and agents list. */
describe("the Not built line", () => {
  it("names what the register records and nothing carries out, each with its sentence on hover", () => {
    expect(notBuiltLine({ autonomy: "the autonomy tier is recorded and checked by nothing" })).toEqual({ text: "Not built: autonomy", title: "autonomy: the autonomy tier is recorded and checked by nothing" });
  });
  it("is absent when the register names none, or was not read (its failure is said by the list)", () => {
    expect(notBuiltLine({})).toBeNull();
    expect(notBuiltLine(null)).toBeNull();
  });
});

describe("the Gateway line", () => {
  it("is the service's machine origin and the gateway path, not the browser's origin", () => {
    expect(gatewayLine("https://api.saros.example", null)).toEqual({ text: "Gateway: https://api.saros.example/api/gateway/v1", tone: "plain" });
  });
  it("says no address is set when the deployment names none", () => {
    expect(gatewayLine(null, null)).toEqual({ text: "No machine address set (PUBLIC_API_URL): applications cannot reach the gateway.", tone: "warn" });
    // 12-18: a private plain-http machine origin is shown with a warning, never as if any agent could call it.
    const priv = gatewayLine("http://10.1.2.3", null);
    expect(priv.tone).toBe("warn");
    expect(priv.text).toContain("Gateway: http://10.1.2.3/api/gateway/v1");
    expect(priv.text).toContain("only agents inside this network reach it");
    expect(gatewayLine("http://agentfactory.saros.svc", null).tone).toBe("warn");
    expect(gatewayLine("https://agents.example.com", null).tone).toBe("plain");
  });
  it("says the session read failed, never 'Reading' for ever; while reading it says so", () => {
    expect(gatewayLine(undefined, { status: 503, reason: "service unavailable" })).toEqual({ text: "The gateway address could not be read: the session answered 503 (service unavailable).", tone: "err" });
    expect(gatewayLine(undefined, null).text).toBe("Reading the machine address…");
  });
});
