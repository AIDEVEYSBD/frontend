import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { AREAS } from "@/components/shell/nav";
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
  it("W3-access-ui-10: each Identity and access page draws the navigation's label as a literal the shell's check reads", () => {
    for (const [href, file] of [
      ["/access/users", "components/access/manage/people-page.tsx"],
      ["/access/scopes", "components/access/manage/scopes-page.tsx"],
      ["/access/machines", "components/access/machines-page.tsx"],
      ["/access/apps", "components/access/apps/page.tsx"],
      ["/access/roles", "components/access/roles-page.tsx"],
      ["/access/sign-in", "components/access/sso-page.tsx"],
    ]) {
      const m = readFileSync(path.join(ROOT, file), "utf-8").match(LITERAL);
      expect(m?.[1], file).toBe(label(href));
    }
  });
  it("W3-access-ui-10: /explore keeps two titles, each the label of its tab", () => {
    expect(exploreTitle("all")).toBe("Activity");
    expect(exploreTitle("security" as never)).toBe("Security events");
  });
});
