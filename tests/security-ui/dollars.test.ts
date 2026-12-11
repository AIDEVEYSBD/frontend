import { describe, expect, it } from "vitest";
import { exactUsd, limitFigure, pricePerM, tooSmallUsd, toolPriceWords } from "@/lib/api/security-ui";
import { fmtUsd } from "@/components/finops";
import { pauseUsd } from "@/components/run-limits";

/**
 * W-security-ui-V2-02 (verify-2 low): a positive amount below the six places the service records printed "$0 per call".
 * Every dollar figure on this team's pages now goes through one helper, so none of them rounds a priced amount to $0.
 */
describe("no dollar figure rounds a priced amount to $0", () => {
  it("one helper names an amount too small for six places; 0 and anything six places can show are left to the caller", () => {
    expect(tooSmallUsd(0.0000004)).toBe("under $0.000001");
    expect(tooSmallUsd(-0.0000004)).toBe("−(under $0.000001)");
    expect(tooSmallUsd(0)).toBeNull();
    expect(tooSmallUsd(0.0000005)).toBeNull();
  });

  it("a tool price below $0.0000005 per call says so, never $0 per call", () => {
    expect(toolPriceWords(0.0000004)).toBe("under $0.000001 per call");
    expect(toolPriceWords(0.002)).toBe("$0.002 per call");
    expect(toolPriceWords(0)).toBe("$0 per call");
    expect(toolPriceWords(null)).toBe("no price set");
  });

  it("the other figures that kept six places do the same: a price per million, a limit, a budget pause, the Costs page", () => {
    expect(pricePerM(0.0000001)).toBe("under $0.000001 / M");
    expect(pricePerM(0.15)).toBe("$0.15 / M");
    expect(limitFigure("cost_usd", 0.0000002)).toBe("under $0.000001");
    expect(limitFigure("cost_usd", 2.5)).toBe("$2.5");
    expect(limitFigure("cost_usd", 1234.4)).toBe("$1,234");
    expect(limitFigure("cost_usd", -0.5)).toBe("−$0.5");
    expect(pauseUsd(0.0000003)).toBe("under $0.000001");
    expect(pauseUsd(0.000001)).toBe("$0.000001");
    expect(fmtUsd(0.0000004)).toBe("under $0.000001");
    expect(exactUsd(-0.000002)).toBe("−$0.000002");
  });
});
