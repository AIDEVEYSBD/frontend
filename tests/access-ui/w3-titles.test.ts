import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { AREAS } from "@/components/shell/nav";
import { IAM_TITLE } from "@/components/iam";
import { exploreTitle } from "@/components/explore";
import { ROOT } from "./owned";

/**
 * W3-access-ui-10: the /iam heading is a literal the shell's title check reads. The regex is nav.test.ts's own
 * `drawnTitle` literal pattern (tests/nav.test.ts:148), so a page that names its title through an expression, which
 * that check skips rather than checks, fails here.
 */
const LITERAL = /<(?:Shell)?PageHeader\s+title="([^"]+)"/;
const label = (href: string) => AREAS.flatMap((a) => a.pages).find((p) => p.href === href)?.label;

describe("W3-access-ui-10: page titles match the navigation", () => {
  it("W3-access-ui-10: /iam draws the navigation's label as a literal the shell's check reads", () => {
    const m = readFileSync(path.join(ROOT, "components/iam.tsx"), "utf-8").match(LITERAL);
    expect(m?.[1]).toBe("People and agents");
    expect(label("/iam")).toBe(m?.[1]);
    expect(IAM_TITLE).toBe(m?.[1]);
  });
  it("W3-access-ui-10: /explore keeps two titles, each the label of its tab", () => {
    expect(exploreTitle("all")).toBe("Activity");
    expect(exploreTitle("security" as never)).toBe("Security events");
  });
});
