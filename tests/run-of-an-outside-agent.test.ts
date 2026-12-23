import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/* What the console says of a run an attached agent carries out: which models it may be steered to, a fallback of its own policy, and
   what was withheld from it. */

vi.mock("@/components/drill", () => ({ DrillLink: ({ children, href }: { children: unknown; href: string }) => createElement("a", { href }, children as never) }));

import { steerable } from "@/components/steer";
import { ModelMark, modelCallOf } from "@/components/run-model";
import { RunAuthorityView } from "@/components/run-authority";
import type { RunAuthority } from "@/lib/api/pending";

const textOf = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
const offered = [{ id: "m-1", label: "One" }, { id: "m-2", label: "Two" }];

describe("the models a run may be steered to", () => {
  it("are the ones its agent may use; all of them only when its policy names none", () => {
    expect(steerable(offered, ["m-2"]).map((m) => m.id)).toEqual(["m-2"]);
    expect(steerable(offered, [])).toEqual([]);
    expect(steerable(offered, null)).toHaveLength(2);
  });
});

describe("a fallback of the agent's own policy", () => {
  const routed = "fallback m-2 of the agent's policy; named by the call";
  it("is marked with the model that failed", () => {
    const m = modelCallOf({ data: { model: "m-2", routed, tried: [{ model: "m-3", error: "not tried: not cleared" }, { model: "m-1", error: "503 from its endpoint" }] } });
    expect(m.fellBack).toEqual({ from: "m-1", why: "did not answer" });
    expect(textOf(createElement(ModelMark, { m }))).toContain("fell back from m-1: did not answer");
  });
  it("names nobody when the entry lists no model that failed, and a call that did not fall back has no mark", () => {
    expect(modelCallOf({ data: { model: "m-2", routed } }).fellBack).toBeNull();
    expect(modelCallOf({ data: { model: "m-1", routed: "the agent's default (m-1); named by the call" } }).fellBack).toBeNull();
    expect(modelCallOf({ data: { model: "m-2", routed: "deployment default; fell back from m-1: not cleared for confidential" } }).fellBack).toEqual({ from: "m-1", why: "not cleared for confidential" });
  });
});

describe("what was narrowed", () => {
  const a = (narrowed: RunAuthority["narrowed"]): RunAuthority => ({ run: "r-1", grants: [], gates: [], narrowed });
  it("reads Not reported when the service reports nothing, never that nothing was withheld", () => {
    const said = textOf(createElement(RunAuthorityView, { a: a(null) }));
    expect(said).toContain("Not reported.");
    expect(said).not.toContain("withheld");
    expect(textOf(createElement(RunAuthorityView, { a: a([]) }))).toContain("Nothing its spec asked for was withheld.");
  });
  it("lists a refused tool with a link to the refusal", () => {
    const markup = renderToStaticMarkup(createElement(RunAuthorityView, { a: a([{ tool: "web.fetch", reason: "asked for, and not granted to this agent: refused", entry: "r-1#7" }]) }));
    expect(markup).toContain("web.fetch");
    expect(markup).toContain("entry=r-1%237");
  });
});
