import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DataState, NONE_YOU_CAN_SEE } from "@/components/shell/states";
import type { Resource } from "@/components/shell/resource";

/** W-shell-28 (O-06-shell, REQ-003): an empty list the service filtered by the person's scopes says "None you can see". */
const base = { error: null, refreshing: false, reload: () => {} };
const draw = (r: Resource<string[]>) =>
  renderToStaticMarkup(<DataState resource={r} empty="No workloads are registered.">{(rows) => <ul>{rows.join(",")}</ul>}</DataState>);

describe("scoped empty lists", () => {
  it("an empty list with scoped: true shows 'None you can see'", () => {
    const html = draw({ ...base, status: "ready", data: [], scoped: true });
    expect(html).toContain(NONE_YOU_CAN_SEE);
    expect(html).not.toContain("No workloads are registered.");
  });

  it("with scoped: false, or no field, the usual empty text", () => {
    expect(draw({ ...base, status: "ready", data: [], scoped: false })).toContain("No workloads are registered.");
    expect(draw({ ...base, status: "ready", data: [], scoped: null })).toContain("No workloads are registered.");
    expect(draw({ ...base, status: "ready", data: [] })).toContain("No workloads are registered.");
  });

  it("a scoped list with rows shows the rows", () => {
    expect(draw({ ...base, status: "ready", data: ["sast"], scoped: true })).toContain("<ul>sast</ul>");
  });
});
