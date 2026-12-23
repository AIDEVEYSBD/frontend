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
  expect(outcomeLine("The new name was sent.", false, {})).toBe("The new name was saved.");
  expect(outcomeLine("The new name was sent.", true, { approvers: { you: false, names: ["Ana"] } })).toBe("The new name was sent. Waiting for another admin: Ana. Nothing changes until one of them approves.");
});

it("who may approve is what the service answered: other admins too, nobody yet, or you", () => {
  const said = (approvers: unknown) => outcomeLine("Bringing back desk was sent.", true, { approvers });
  expect(said({ you: false, names: ["Gov Admin", "Ops group"] })).toContain("Waiting for another admin: Gov Admin, Ops group.");
  expect(said({ you: false, names: [] })).toContain("there is none yet");
  expect(said({ you: true, names: [] })).toContain("approve it yourself");
  expect(said(undefined)).toContain("Waiting for another admin to approve it.");
});
