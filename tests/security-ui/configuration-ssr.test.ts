import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DeploymentControls } from "@/components/deployment-controls";
import { ModelConnections } from "@/components/model-connections";
import { Providers } from "@/components/providers";
import { ModelClearance } from "@/components/model-clearance";
import { VertexDetected } from "@/components/vertex-detected";

/**
 * The Models and Deployment tabs of /configuration stay mounted on every tab, so this team's components there must
 * render the same markup on the server and on the client's first pass: nothing from `window`, the clock or chance.
 */

afterEach(() => vi.useRealTimers());

const COMPONENTS: [string, () => ReactElement][] = [
  ["deployment-controls", () => createElement(DeploymentControls)],
  ["model-connections", () => createElement(ModelConnections, {})],
  ["providers", () => createElement(Providers)],
  ["model-clearance", () => createElement(ModelClearance, { onSaved: () => {} })],
  ["vertex-detected", () => createElement(VertexDetected)],
];

describe("first render of the Models and Deployment tabs", () => {
  it.each(COMPONENTS)("%s's server render is identical across two renders, at different times and with no window", (_name, el) => {
    expect(typeof (globalThis as { window?: unknown }).window).toBe("undefined");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-10T08:00:00Z"));
    const random = vi.spyOn(Math, "random").mockReturnValue(0.11);
    const first = renderToStaticMarkup(el());
    vi.setSystemTime(new Date("2027-03-01T23:59:59Z"));
    random.mockReturnValue(0.97);
    const second = renderToStaticMarkup(el());
    random.mockRestore();
    expect(second).toBe(first);
  });
});
