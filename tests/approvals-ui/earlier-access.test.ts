import { describe, expect, it } from "vitest";
import { createElement } from "react";

import { Facts } from "@/components/inbox/answer-dialog";
import { html, served, textOf } from "./support";

/* A request to give or renew access says when the earlier access came to its planned end (approvals/inbox.py `earlier_access`). */
const SAID = "The earlier access ended on 3 March 2027";
const shown = (subject: Record<string, unknown>, earlier?: string) =>
  textOf(html(createElement(Facts, { item: served("grant", "ar-g1", { detail: { subject, ...(earlier ? { earlier_access: earlier } : {}) } }) })));

describe("an access request whose earlier access ended", () => {
  for (const [name, subject] of [
    ["a grant", { op: "grant", grant_id: "g1" }],
    ["a longer end", { op: "change", call: "patch_grant", what: "keep it longer", args: ["g1", { expires_at: "2027-06-01T00:00:00Z" }] }],
    ["a workbook", { op: "change", call: "workbook", what: "a workbook", args: [{ changes: [] }] }],
  ] as const) {
    it(`${name}: says when, and nothing when it did not end`, () => {
      expect(shown(subject, SAID)).toContain(SAID);
      expect(shown(subject)).not.toContain("earlier access");
    });
  }
});
