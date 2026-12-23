import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { GuardrailsWatch } from "@/components/guardrails-watch";
import { firingOf, shownText, watchEventShown, watchEventsOf, type WatchEvent } from "@/lib/guardrails-watch";
import { html, textOf } from "./harness";

/**
 * This team's readers of `GET /api/guardrails` and the run journals show a withheld field as withheld (W3-security-ui-24): the
 * service answers a content field a reader may not see as `{"withheld": "needs replay.read"}` (contracts/16 section 8).
 */

vi.mock("@/lib/use-session", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/use-session")>()), useSession: () => ({ session: null, loaded: true, can: () => true, signOut: async () => {} }) }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ replace: () => {}, push: () => {}, refresh: () => {} }), usePathname: () => "/guardrails/watch" }));

const W = { withheld: "needs replay.read" };
const ROOT = join(__dirname, "..", "..");

describe("withheld content in this team's guardrail readers (W3-security-ui-24)", () => {
  it("a withheld field reads withheld with its reason; a string stays; nothing else becomes [object Object]", () => {
    expect(shownText(W)).toBe("withheld (needs replay.read)");
    expect(shownText("blocked prompt")).toBe("blocked prompt");
    expect(shownText({ other: 1 })).toBe("");
    expect(shownText(undefined)).toBe("");
  });

  it("a journal entry whose title, detail and excerpt are withheld becomes a watch event that says withheld", () => {
    const [e] = watchEventsOf({ id: "run-1", system: "sast", journal: { entries: [{ id: "e1", kind: "screened", title: W, detail: W, data: { control: "injection", excerpt: W } } as never] } }, "2026-12-11T09:00:00Z");
    expect(e.title).toBe("withheld (needs replay.read)");
    expect(e.detail).toBe("withheld (needs replay.read)");
    expect(e.excerpt).toBe("withheld (needs replay.read)");
  });

  it("the watch draws served events with withheld fields as withheld, never [object Object]", () => {
    const served = { id: "run-1:e1", run: "run-1", entry: "e1", kind: "screened", control: "injection", action: "refused", subject: { kind: "agent", id: "sast" }, principal: W, node: "scan", tool: "", title: W, detail: W, excerpt: W, t: 0, at: "2026-12-11T09:00:00Z", because: [] } as unknown as WatchEvent;
    const text = textOf(html(createElement(GuardrailsWatch, { events: [watchEventShown(served)] })));
    expect(text).toContain("withheld (needs replay.read)");
    expect(text).not.toContain("[object Object]");
  });

  it("the watch names a control outside the register in words, on its chip and in its row, never by the raw key", () => {
    const event = { id: "run-1:e1", run: "run-1", entry: "e1", kind: "screened", control: "person.out", action: "refused", subject: { kind: "agent", id: "sast" }, principal: "", node: "", tool: "", title: "t", detail: "", excerpt: "", t: 0, at: "2026-12-11T09:00:00Z" } as unknown as WatchEvent;
    const text = textOf(html(createElement(GuardrailsWatch, { events: [event] })));
    expect(text.split("Person no longer allowed").length).toBeGreaterThan(2);
    expect(text).not.toContain("person.out");
  });

  it("a recorded firing (GET /api/guardrails recent[]) with withheld title and detail is drawable text", () => {
    const f = firingOf({ control: "injection", run: "run-1", agent: "sast", node: "scan", title: W, detail: W, at: "2026-12-11T09:00:00Z" });
    expect([f.title, f.detail]).toEqual(["withheld (needs replay.read)", "withheld (needs replay.read)"]);
  });

  it("every reader of the record's text fields goes through the guard", () => {
    const src = (f: string) => readFileSync(join(ROOT, f), "utf8");
    expect(src("lib/guardrails-watch.ts")).not.toMatch(/String\(e\.(title|detail)/);
    expect(src("components/guardrails.tsx")).toMatch(/a\.data\.recent\.map\(firingOf\)/);
    expect(src("components/controls-in-force.tsx")).toMatch(/\.map\(firingOf\)/);
    expect(src("components/security/watch.tsx")).toMatch(/journal\.data\.events\.map\(watchEventShown\)/);
    // compliance reads only the counts and the posture from the record: no text field to guard.
    expect(src("components/compliance-parts.tsx")).not.toMatch(/\.recent\b|\.title\b.*recent/);
  });
});
