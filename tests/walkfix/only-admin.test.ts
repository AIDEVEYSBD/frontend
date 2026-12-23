import { expect, it } from "vitest";
import { readEffect } from "@/lib/api/access-ui";

it("an access change says whether it applies with nobody to approve it", () => {
  const none = { people: 0, groups: 0, machines: 0 };
  const body = { counts: { gains: none, loses: none }, rows: [], more: 0, notes: [] };
  expect(readEffect({ ...body, at_once: true }).atOnce).toBe(true);
  expect(readEffect(body).atOnce).toBe(false);
});
