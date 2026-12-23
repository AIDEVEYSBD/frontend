import { expect, it } from "vitest";
import { NO_TRACE, traceRefusal, traceUnread } from "@/components/security/trace-export";
import { ApiError } from "@/lib/api/shell";

it("a trace that is not given says so without guessing why, and any other failure its own words", () => {
  const no = (status: number) => new ApiError({ status, method: "GET", path: "/api/observability/export", text: "there is no run 'a'", unavailable: false });
  expect(traceRefusal(no(404))).toBe(NO_TRACE);
  expect(traceRefusal(no(503))).toContain("there is no run 'a'");
});

it("the run's window never says a run it shows is not recorded", () => {
  expect(traceUnread('no recorded run "a" (404 from GET /api/observability)')).toBe(NO_TRACE);
  expect(traceUnread("the store is down (503 from GET /api/observability)")).toContain("the store is down");
  expect(traceUnread("")).toBe("the trace could not be read");
});
