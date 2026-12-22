import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { readGrant, whereBody, type Scopes } from "@/lib/api/access-ui";
import { everywhereOf, sourceText } from "@/components/access/manage/everywhere";
import { emptyGive, giveProblems } from "@/components/access/give-access";
import { COMBINE_LINE, whereText } from "@/components/access/who-picker";

const raw = (id: string, kind: string, via: string) => ({ id, principal: { kind, id: `p-${id}`, label: `Holder ${id}` }, app: "sast", role: "viewer", scopes: [], global: true, granted_via: via, state: "live" });
const v = (type: string, value: string) => ({ id: `${type}-${value}`, type, value, label: null, parentId: null, ref: `${type}:${value}` });

describe("everywhere is picked, never assumed", () => {
  it("starts with no choice and refuses to go on without one", () => {
    expect(emptyGive().where).toBeNull();
    expect(giveProblems(2, emptyGive("user:u1", "sast"), 0)).toEqual(["Choose Everywhere, or pick where it applies."]);
    expect(readFileSync("components/access/grants.tsx", "utf8")).toContain("useState<Where | null>(null)");
  });
  it("sends the field only for the picked choice", () => {
    expect(whereBody("everywhere")).toEqual({ everywhere: true });
    expect(whereBody([])).toEqual({ scopes: [] });
    expect(whereBody(["region:EU"])).toEqual({ scopes: ["region:EU"] });
  });
  it("reads picked places as the service combines them", () => {
    const scopes: Scopes = { types: [{ name: "region", label: "Region" }, { name: "domain", label: "Domain" }], values: [v("region", "EU"), v("region", "US"), v("domain", "DLP")] };
    expect(whereText(["region:EU", "domain:DLP", "region:US"], scopes)).toBe("Region: EU or US, and Domain: DLP");
    expect(whereText("everywhere", scopes)).toBe("Everywhere");
    expect(whereText(null, scopes)).toBe("Not chosen");
    expect(COMBINE_LINE.length).toBeLessThan(130);
  });
  it("lists people, groups and machines apart, with the source of each", () => {
    const all = [raw("1", "user", "RITM1"), raw("2", "user", "gcp-iam"), raw("3", "machine", "env-seed"), raw("4", "group", "break_glass")].map(readGrant);
    expect(everywhereOf(all, "user", "", null).map((g) => g.id)).toEqual(["1", "2"]);
    expect(everywhereOf(all, "user", "google", null).map((g) => g.id)).toEqual(["2"]);
    expect(all.map(sourceText)).toEqual(["Ticket RITM1", "From Google Cloud IAM", "From the deployment's role map", "Break-glass"]);
  });
});
