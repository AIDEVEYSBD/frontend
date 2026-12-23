import { describe, expect, it } from "vitest";
import { errorFor } from "@/lib/api/shell";
import { stamp, whenHere } from "@/lib/when";

describe("words a person reads", () => {
  it("the iam permission is access admin rights", () => {
    expect(errorFor("GET", "/api/x", 403, "", { error: "this needs the 'iam' permission, which your role does not hold", needs: "iam" }).text).toBe("this needs access admin rights, which your role does not hold");
    expect(errorFor("GET", "/api/x", 403, "", { error: "this needs the 'view' permission" }).text).toContain("'view' permission");
  });
  it("a time is in the reader's own zone, by its common short name, and by its offset only where there is none", () => {
    const at = "2026-12-23T00:01:00Z";
    expect(whenHere(at, "Asia/Kolkata")).toBe("23 December 2026, 05:31 IST");
    expect(whenHere(at, "Europe/Zurich")).toBe("23 December 2026, 01:01 CET");
    expect(whenHere(at, "America/New_York")).toBe("22 December 2026, 19:01 EST");
    expect(whenHere(at, "Asia/Kathmandu")).toMatch(/05:46 GMT\+5:45$/);
    expect(whenHere("")).toBe("");
    expect(stamp("not a time")).toBe("");
  });
});
