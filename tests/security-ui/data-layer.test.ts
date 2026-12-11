import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Root } from "react-dom/client";
import type { Resource } from "@/components/shell/resource";
import { useAlertList } from "@/components/security/alerts";
import { useDetectionCounts } from "@/components/security/watch";
import { useScreenerHealth } from "@/components/screener-health";
import { useControls, type ControlsRead } from "@/lib/controls-status";
import { LIST_POLL_MS } from "@/components/security/area";
import { answer, page, stubFetch, type Asked } from "./harness";

/**
 * The Security area on the shell's data layer (W-security-ui-23), mounted for real: polling while visible and paused
 * while hidden (W-26), no further ask once an address answers unavailable (W-20), a view switch that never shows the
 * previous view's rows as the new one's (W-19), and screens that mount together sharing one GET /api/controls while a
 * later screen reads afresh (W-21, W-27).
 */

let p: ReturnType<typeof page>;
let asked: Asked[];
beforeEach(() => {
  p = page();
});
afterEach(() => p.close());

const counts = { since: "a", until: "b", families: [{ family: "injection", total: 1 }], workloads: [] };

describe("polling", () => {
  it("asks on the interval while visible, pauses while hidden, asks once on return", async () => {
    asked = stubFetch(() => answer(200, counts));
    let seen: Resource<unknown> | null = null;
    p.mount(() => ((seen = useDetectionCounts()), null));
    await p.wait(0);
    expect(asked).toHaveLength(1);
    expect(seen!.status).toBe("ready");
    await p.wait(LIST_POLL_MS);
    await p.wait(LIST_POLL_MS);
    expect(asked).toHaveLength(3);
    p.setVisible(false);
    await p.wait(LIST_POLL_MS * 4);
    expect(asked).toHaveLength(3);
    p.setVisible(true);
    await p.wait(0);
    expect(asked).toHaveLength(4);
    expect(asked.every((a) => a.url === "/api/detections/counts")).toBe(true);
  });

  it("a poll stops for good after an unavailable answer", async () => {
    asked = stubFetch(() => answer(501, { error: "not built: detection counts" }));
    let seen: Resource<unknown> | null = null;
    p.mount(() => ((seen = useDetectionCounts()), null));
    await p.wait(0);
    expect(seen!.status).toBe("unavailable");
    await p.wait(LIST_POLL_MS * 5);
    p.setVisible(false);
    p.setVisible(true);
    await p.wait(LIST_POLL_MS);
    expect(asked).toHaveLength(1);
  });
});

describe("the screener health line", () => {
  it("after an unavailable answer for /api/screener/health, no further request is made", async () => {
    asked = stubFetch(() => answer(404, { error: "this service has no address GET /api/screener/health" }));
    let seen: Resource<unknown> | null = null;
    p.mount(() => ((seen = useScreenerHealth(LIST_POLL_MS)), null));
    await p.wait(0);
    expect(seen!.status).toBe("unavailable");
    await p.wait(LIST_POLL_MS * 4);
    expect(asked.map((a) => a.url)).toEqual(["/api/screener/health"]);
  });

  it("a served address keeps being asked on the interval", async () => {
    asked = stubFetch(() => answer(200, { implementation: "platform", ok: true }));
    p.mount(() => (useScreenerHealth(LIST_POLL_MS), null));
    await p.wait(0);
    await p.wait(LIST_POLL_MS);
    await p.wait(LIST_POLL_MS);
    expect(asked).toHaveLength(3);
  });
});

describe("switching the Alerts view", () => {
  it("after a view switch, the previous view's rows are not shown: the new view is loading until its answer arrives", async () => {
    let release: (r: Response) => void = () => {};
    asked = stubFetch((url) =>
      url.includes("state=resolved") ? new Promise<Response>((res) => (release = res)) : answer(200, { alerts: [{ id: "alr_open", family: "injection", state: "open" }], count: 1 }),
    );
    let view: "active" | "resolved" = "active";
    let seen: Resource<{ alerts: { id: string }[] }> | null = null;
    const Probe = () => ((seen = useAlertList(view, 0)), null);
    const root: Root = p.mount(Probe);
    await p.wait(0);
    expect(seen!.data?.alerts.map((a) => a.id)).toEqual(["alr_open"]);
    view = "resolved";
    p.rerender(root, Probe);
    await p.wait(0);
    expect(asked.map((a) => a.url)).toEqual(["/api/alerts?state=active", "/api/alerts?state=resolved"]);
    expect(seen!.status).toBe("loading");
    expect(seen!.data).toBeUndefined();
    release(answer(200, { alerts: [{ id: "alr_done", family: "injection", state: "resolved" }], count: 1 }));
    await p.wait(0);
    expect(seen!.status).toBe("ready");
    expect(seen!.data?.alerts.map((a) => a.id)).toEqual(["alr_done"]);
  });
});

describe("controls in force on the shell's layer", () => {
  const controls = (state: string) => answer(200, { controls: [{ id: "AF-DP-04", enforcement: { state, why: "w", facts: [] } }] });

  it("screens that mount together make one GET /api/controls; a screen mounted after it landed reads afresh", async () => {
    let state = "enforced";
    asked = stubFetch(() => controls(state));
    const reads: (ControlsRead | null)[] = [null, null, null];
    p.mount(
      () => ((reads[0] = useControls()), null),
      () => ((reads[1] = useControls()), null),
    );
    await p.wait(0);
    expect(asked.filter((a) => a.url === "/api/controls")).toHaveLength(1);
    expect(reads.slice(0, 2).map((r) => r?.state === "ok" && r.byId.get("AF-DP-04")?.state)).toEqual(["enforced", "enforced"]);
    state = "partly";
    p.mount(() => ((reads[2] = useControls()), null));
    await p.wait(0);
    expect(asked.filter((a) => a.url === "/api/controls")).toHaveLength(2);
    expect(reads[2]?.state === "ok" && reads[2].byId.get("AF-DP-04")?.state).toBe("partly");
  });

  it("an address the service does not serve reads as not built, never as a green", async () => {
    asked = stubFetch(() => answer(501, { error: "not built: controls" }));
    let read: ControlsRead | null = null;
    p.mount(() => ((read = useControls()), null));
    await p.wait(0);
    expect((read as ControlsRead | null)?.state).toBe("pending");
  });
});
