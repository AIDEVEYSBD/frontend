import { describe, expect, it } from "vitest";
import { consoleLinkOf } from "@/lib/console-link";
import { rowOf } from "@/lib/api/onboarding";

/** Row 25: the register's `console_url` is offered as a new-tab link only when it is an http(s) address. */
describe("a workload's own console link", () => {
  it("links an https or http address the register records", () => {
    const w = rowOf({ id: "sast", kind: "declared", console_url: "https://sast.example.com/runs/new" });
    expect(consoleLinkOf(w.console_url)).toEqual({ kind: "link", href: "https://sast.example.com/runs/new", host: "sast.example.com" });
    expect(consoleLinkOf("http://10.0.0.5:8080/")).toMatchObject({ kind: "link", host: "10.0.0.5:8080" });
  });

  it("offers nothing when the register records no address", () => {
    expect(consoleLinkOf(rowOf({ id: "x", kind: "declared" }).console_url)).toEqual({ kind: "none" });
    expect(consoleLinkOf("   ")).toEqual({ kind: "none" });
    expect(consoleLinkOf(undefined)).toEqual({ kind: "none" });
  });

  it("refuses, with the reason, anything that is not http(s)", () => {
    expect(consoleLinkOf("javascript:alert(1)")).toMatchObject({ kind: "refused", why: "a javascript address, not http(s)" });
    expect(consoleLinkOf("ftp://files.example.com")).toMatchObject({ kind: "refused" });
    expect(consoleLinkOf("/workloads?id=sast")).toMatchObject({ kind: "refused", why: "not a full web address" });
    expect(consoleLinkOf("https://console@evil.example")).toMatchObject({ kind: "refused", why: "it carries a user name or password" });
  });
});
