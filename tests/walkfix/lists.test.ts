import { describe, expect, it } from "vitest";
import { joinRows } from "@/components/apps/rows";
import { readApp } from "@/lib/api/access-ui";

const none = { rows: [] };

describe("lists say what they hold", () => {
  it("a web app keeps its owner once approved", () => {
    const app = readApp({ name: "desk", id: "1", label: "Desk", owner: "Ana Lopez", roles: [], actions: [], scopes: [] });
    expect(joinRows(none, none, none, { rows: [app] }, null)[0].owner).toBe("Ana Lopez");
    expect(joinRows(none, none, none, { rows: [readApp({ name: "d", roles: [], actions: [], scopes: [] })] }, null)[0].owner).toBe("");
  });
});
