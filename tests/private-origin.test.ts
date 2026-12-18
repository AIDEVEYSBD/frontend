import { describe, expect, it } from "vitest";
import { privateOrigin } from "@/lib/site";

// 12-18: the machine origin agents are handed is flagged when only machines inside the deployment's network reach it.
describe("privateOrigin", () => {
  it("flags plain http to a private address or a cluster name", () => {
    for (const o of ["http://10.10.15.240", "http://192.168.1.5:8080", "http://172.20.0.1", "http://100.64.0.9", "http://agentfactory.saros.svc", "http://x.svc.cluster.local", "http://api.internal"])
      expect(privateOrigin(o), o).toBe(true);
  });
  it("leaves https, public names and nothing alone", () => {
    for (const o of ["https://10.10.15.240", "https://agents.example.com", "http://agents.example.com", "http://172.32.0.1", null, undefined, "", "not a url"])
      expect(privateOrigin(o as string | null | undefined), String(o)).toBe(false);
  });
});
