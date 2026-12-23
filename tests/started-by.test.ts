import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StartedBy, startedByOf } from "@/components/started-by";

const text = (v: unknown) => renderToStaticMarkup(createElement(StartedBy, { value: startedByOf(v) })).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const by = (over: object) => ({ kind: "person", name: "Dana Kim", email: "dana@example.com", basis: "verified", note: "", ...over });

describe("who started a run", () => {
  it("says whose word the name is, and never shows an app's word as a fact", () => {
    expect(text(by({}))).toBe("Dana Kim Verified");
    expect(text(by({ basis: "reported", note: "the person has signed out" }))).toBe("Dana Kim Reported by app");
    expect(text(by({ basis: "reported", name: "" }))).toBe("dana@example.com Reported by app");
  });
  it("tells Saros's own schedule from one an app reports", () => {
    expect(text(by({ kind: "schedule", basis: "platform", name: "", email: "" }))).toBe("Scheduled");
    expect(text(by({ kind: "schedule", basis: "reported", name: "nightly", email: "" }))).toBe("nightly Scheduled, reported by app");
  });
  it("says not reported when nobody was named, and draws nothing without an answer", () => {
    expect(text({ kind: null, basis: "not_reported", note: "the sign-in proof has expired" })).toBe("Starter not reported");
    expect(text({ kind: "person", name: "x" })).toBe("Starter not reported");
    expect(text(undefined)).toBe("");
  });
});
