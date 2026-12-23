import { expect, it } from "vitest";
import { giveLine, outcomeLine } from "@/components/access/people-logic";
import { readEffect, waitsOf } from "@/lib/api/access-ui";

it("an access change says whether it applies with nobody to approve it", () => {
  const none = { people: 0, groups: 0, machines: 0 };
  const body = { counts: { gains: none, loses: none }, rows: [], more: 0, notes: [] };
  expect(readEffect({ ...body, at_once: true }).atOnce).toBe(true);
  expect(readEffect(body).atOnce).toBe(false);
  expect(readEffect({ ...body, why: "This takes two admins: it makes Ana a platform admin." }).why).toContain("makes Ana a platform admin");
  expect(readEffect({ ...body, at_once: true, only_admin: true }).onlyAdmin).toBe(true);
});

it("the only admin is told so only where nobody else could approve it", () => {
  expect(giveLine({ atOnce: true, onlyAdmin: true }, ["Ana"])).toContain("You are the only admin");
  expect(giveLine({ atOnce: true, onlyAdmin: false }, ["Ana"])).toBe("It applies at once.");
  expect(giveLine({ atOnce: false }, ["Ana"])).toBe("Another platform admin approves it before it applies: Ana.");
});

it("a change says it is saved when it is made, and who it waits for when it waits", () => {
  expect(waitsOf({ waiting: true, pending: [{ request_id: "r-1" }] })).toBe(true);
  expect(waitsOf({ app: "desk", client_id: "sso_1" })).toBe(false);
  expect(outcomeLine("The new name was sent.", false, ["Ana"])).toBe("The new name was saved.");
  expect(outcomeLine("The new name was sent.", true, ["Ana"])).toContain("was sent. Waiting for another platform admin: Ana.");
});
