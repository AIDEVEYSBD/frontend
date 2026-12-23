import { expect, it } from "vitest";
import { accessRows } from "@/components/access/people-logic";
import type { Grant, User } from "@/lib/api/access-ui";

const now = Date.parse("2026-12-23T06:00:00Z");
const grant = (id: string, reviewDueAt: string | null) => ({ id, principal: { kind: "user", id: "u1", label: "" }, app: "desk", role: "r", scopes: [], state: "live", reviewDueAt }) as unknown as Grant;
const row = (g: Grant, flag = false) => accessRows([{ id: "u1", name: "Ana", reviewFlag: flag } as User], [], [g], { due: [g], flagged: [], expiring: [] }, now)[0];

it("only a review whose date has passed is due; one ahead says its date, and a person to check says that", () => {
  expect(row(grant("a", "2026-12-20T00:00:00Z"))).toMatchObject({ reviewDue: true, reviewBy: null, toCheck: false });
  expect(row(grant("a", "2027-01-10T00:00:00Z"))).toMatchObject({ reviewDue: false, reviewBy: "2027-01-10T00:00:00Z" });
  const added = accessRows([{ id: "u1", name: "Ana", reviewFlag: true } as User], [], [], null, now)[0];
  expect(added).toMatchObject({ reviewDue: false, toCheck: true });
});
