import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StartedBy, startedByOf } from "@/components/started-by";

const text = (v: unknown) => renderToStaticMarkup(createElement(StartedBy, { value: startedByOf(v) })).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const by = (over: object) => ({ kind: "person", name: "Dana Kim", email: "dana@example.com", basis: "verified", note: "", ...over });

describe("who started a run", () => {
  it("says whose word the name is, and never shows an app's word as a fact", () => {
    expect(text(by({}))).toBe("Dana Kim Verified");
    expect(text(by({ basis: "reported", note: "the person has signed out" }))).toBe("Dana Kim Reported by app The person had signed out.");
    expect(text(by({ basis: "reported", note: "from run r-1" }))).toBe("Dana Kim Reported by app");
    expect(text(by({ basis: "reported", name: "" }))).toBe("dana@example.com Reported by app");
  });
  it("tells Saros's own schedule from one an app reports", () => {
    expect(text(by({ kind: "schedule", basis: "platform", name: "", email: "" }))).toBe("Scheduled");
    expect(text(by({ kind: "schedule", basis: "reported", name: "nightly", email: "" }))).toBe("nightly Scheduled, reported by app");
  });
  it("says not reported when nobody was named, and draws nothing without an answer", () => {
    expect(text({ kind: null, basis: "not_reported", note: "" })).toBe("Starter not reported");
    expect(text({ kind: "person", name: "x" })).toBe("Starter not reported");
    expect(text(undefined)).toBe("");
  });
  it("says why a sign-in did not prove who started it, in plain words, and a reason it has no words for as it stands", () => {
    expect(text({ kind: "person", basis: "not_reported", note: "the sign-in proof belongs to another app" })).toBe("Starter not proven The sign-in it sent belongs to another app.");
    expect(text({ kind: null, basis: "not_reported", note: "something new" })).toBe("Starter not proven Something new.");
    expect(text(by({ kind: "schedule", basis: "reported", name: "nightly", note: "for Dana Kim, verified" }))).toBe("nightly Scheduled, reported by app");
  });
  it("has words for every reason the service gives", () => {
    for (const r of ["the sign-in proof could not be checked", "the sign-in proof is not one Saros issued", "sign-in through Saros is not set up", "the sign-in proof has expired, or Saros did not issue it", "the sign-in proof was revoked or has expired", "the person has signed out", "the person is no longer in Saros", "the person can no longer sign in"])
      expect(text(by({ basis: "reported", note: r }))).toMatch(/^Dana Kim Reported by app (The|Sign-in) .+\.$/);
  });
});
