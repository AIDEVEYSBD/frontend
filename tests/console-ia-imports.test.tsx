import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
// Exactly as console-ia §4 writes it (W-shell-36): `PageHeader` from `@/components/section`, with `title`, `meta`, `action`.
import { PageHeader } from "@/components/section";
import { getJson, sendJson, sendText, getBlob, ApiError, asApiError } from "@/lib/api/http";
import { useResource, useLive } from "@/components/shell/resource";
import { DataState, NONE_YOU_CAN_SEE } from "@/components/shell/states";

describe("the imports console-ia names (W-shell-36, W-shell-87)", () => {
  it("PageHeader takes title, meta and action, and draws the one <h1>", () => {
    const html = renderToStaticMarkup(createElement(PageHeader, { title: "Workloads", meta: createElement("span", null, "3"), action: createElement("button", null, "Add") }, "One line."));
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain("Workloads");
    expect(html).toContain("<button>Add</button>");
  });
  it("the data layer's names resolve", () => {
    for (const f of [getJson, sendJson, sendText, getBlob, asApiError, useResource, useLive, DataState]) expect(typeof f).toBe("function");
    expect(new ApiError({ status: 501, method: "GET", path: "/api/x", text: "x", unavailable: true }).status).toBe(501);
    expect(NONE_YOU_CAN_SEE).toBe("None you can see.");
  });
});
