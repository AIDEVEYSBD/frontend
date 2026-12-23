import { expect, it } from "vitest";
import { roleLine } from "@/components/access/people-logic";

it("one short line per role: whom a Saros role is for, the first things an app's own role may do", () => {
  expect(roleLine({ name: "saros", actions: [] }, { name: "operator", actions: ["view", "run", "approve", "deploy"] })).toBe("For teams that add and run their own apps");
  expect(roleLine({ name: "desk", actions: [] }, { name: "editor", actions: ["read", "write", "close", "send"] })).toBe("May: Read, Write, and 2 more");
});
