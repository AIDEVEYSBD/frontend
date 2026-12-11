import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DataState } from "@/components/shell/states";
import { errorFor } from "@/lib/api/shell";
import { autoRetryAt, pollMayAsk, type Resource } from "@/components/shell/resource";

const draw = (r: Resource<string[]>) =>
  // DataState holds no hooks, so calling it draws the same tree as mounting it.
  renderToStaticMarkup(DataState<string[]>({ resource: r, empty: "No workloads are registered.", what: "Workloads", children: (rows: string[]) => createElement("ul", null, rows.join(",")) }));

const base = { error: null, refreshing: false, reload: () => {} };

describe("DataState", () => {
  it("draws a skeleton while loading", () => {
    const html = draw({ ...base, status: "loading", data: undefined });
    expect(html).toContain('data-state="loading"');
    expect(html).toContain('role="status"');
  });

  it("says there are none for an empty answer", () => {
    expect(draw({ ...base, status: "ready", data: [] })).toContain("No workloads are registered.");
  });

  it("draws the data", () => {
    expect(draw({ ...base, status: "ready", data: ["sast", "pentest"] })).toContain("<ul>sast,pentest</ul>");
  });

  it("shows the service's own sentence and a Try again button for a failure", () => {
    const html = draw({ ...base, status: "error", data: undefined, error: errorFor("GET", "/api/workloads", 500, "", { error: "the service failed to answer this request; the log has the detail" }) });
    expect(html).toContain('role="alert"');
    expect(html).toContain("the service failed to answer this request");
    expect(html).toContain("Try again");
  });

  it("offers Reload for a conflict, nothing for a refusal, and a visible countdown when busy", () => {
    const conflict = draw({ ...base, status: "error", data: undefined, error: errorFor("GET", "/api/workloads", 409, "", { error: "the register changed" }) });
    expect(conflict).toContain("Reload");
    const refused = draw({ ...base, status: "error", data: undefined, error: errorFor("GET", "/api/iam", 403, "", { error: "this needs the 'identity' permission", needs: "identity" }) });
    expect(refused).toContain("this needs the &#x27;identity&#x27; permission");
    expect(refused).not.toContain("Try again");
    expect(refused).not.toContain("Reload");
    const busyErr = errorFor("GET", "/api/inbox", 503, "", { error: "the service is busy" }, new Headers({ "retry-after": "4" }));
    const busy = draw({ ...base, status: "error", data: undefined, error: busyErr, retryAt: Date.now() + 4000 });
    expect(busy.replace(/<!-- -->/g, "")).toContain("Busy, retrying in 4 s");
    expect(busy).not.toContain("Try again");
    // The automatic retry spent (no retry held): the person gets Try again, never another countdown.
    const spent = draw({ ...base, status: "error", data: undefined, error: busyErr, retryAt: null });
    expect(spent).toContain("Try again");
    expect(spent).not.toContain("Busy, retrying");
  });

  it("offers Go back for a real not-found, never Try again", () => {
    const html = draw({ ...base, status: "error", data: undefined, error: errorFor("GET", "/api/runs/x", 404, "", { error: "there is no run 'x'" }) });
    expect(html).toContain("there is no run");
    expect(html).toContain("Go back");
    expect(html).not.toContain("Try again");
  });

  it("says not available on this service yet for an address it does not serve, never sample data", () => {
    const html = draw({ ...base, status: "unavailable", data: undefined, error: errorFor("GET", "/api/detections", 404, "", { error: "this service has no address GET /api/detections" }) });
    expect(html).toContain("Workloads: not available on this service yet");
    expect(html).toContain("GET /api/detections answers 404");
    expect(html).not.toContain("<ul>");
  });
});

describe("useResource retry and poll rules", () => {
  const busy = errorFor("GET", "/api/x", 503, "", { error: "busy" }, new Headers({ "retry-after": "2" }));

  it("retries a busy answer once, after Retry-After, and never retries the retry", () => {
    expect(autoRetryAt(busy, false, 1000)).toBe(3000);
    expect(autoRetryAt(busy, true, 1000)).toBeNull();
  });

  it("does not retry other failures, or a busy answer without Retry-After", () => {
    expect(autoRetryAt(errorFor("GET", "/api/x", 500, "", { error: "failed" }), false, 0)).toBeNull();
    expect(autoRetryAt(errorFor("GET", "/api/x", 503, "", { error: "busy" }), false, 0)).toBeNull();
  });

  it("polls only while visible, after Retry-After, with no retry due, and stops once the address is not served", () => {
    const ok = { visible: true, now: 10, quietUntil: 0, status: "ready" as const, retryDue: false };
    expect(pollMayAsk(ok)).toBe(true);
    expect(pollMayAsk({ ...ok, visible: false })).toBe(false);
    expect(pollMayAsk({ ...ok, quietUntil: 11 })).toBe(false);
    expect(pollMayAsk({ ...ok, retryDue: true })).toBe(false);
    expect(pollMayAsk({ ...ok, status: "unavailable" })).toBe(false);
    expect(pollMayAsk({ ...ok, status: "error" })).toBe(true);
  });
});

describe("a failed re-ask over rows (W-shell-34)", () => {
  it("keeps the rows, marked out of date, under the failure line with its action", () => {
    const html = draw({ ...base, status: "error", data: ["sast", "pentest"], stale: true, error: errorFor("GET", "/api/workloads", 500, "", { error: "the database did not answer" }) });
    expect(html).toContain('data-state="stale"');
    expect(html).toContain("the database did not answer");
    expect(html).toContain("Try again");
    expect(html).toContain("<ul>sast,pentest</ul>");
    expect(html).toContain("Out of date");
  });

  it("a first read that fails has no rows to keep: the failure alone", () => {
    const html = draw({ ...base, status: "error", data: undefined, error: errorFor("GET", "/api/workloads", 500, "", { error: "the database did not answer" }) });
    expect(html).not.toContain('data-state="stale"');
    expect(html).toContain('data-state="error"');
  });
});
