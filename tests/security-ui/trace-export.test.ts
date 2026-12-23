import { expect, it } from "vitest";
import { traceRefusal } from "@/components/security/trace-export";
import { ApiError } from "@/lib/api/shell";

it("a trace the person may not have says why, and any other failure its own words", () => {
  const no = (status: number) => new ApiError({ status, method: "GET", path: "/api/observability/export", text: "there is no run 'a'", unavailable: false });
  expect(traceRefusal(no(404))).toContain("only someone who sees every run");
  expect(traceRefusal(no(404))).not.toContain("there is no run");
  expect(traceRefusal(no(503))).toContain("there is no run 'a'");
});
