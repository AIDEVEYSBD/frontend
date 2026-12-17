import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";
import { IdentityRoster, NO_FILTER } from "@/components/identity-roster";
import { groupOf, identityEntry, kindLabel, kindMeta, type Identity } from "@/components/identity-shared";

/* Wave 3 (wave3/work/access-ui.md) W3-access-ui-01: People and agents draws every kind the register answers. */

const root = path.join(__dirname, "..", "..");
const fixture = JSON.parse(readFileSync(path.join(root, "tests/access-ui/fixtures/register-answers.json"), "utf8"));
const text = (node: ReturnType<typeof createElement>) => renderToStaticMarkup(node).replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

describe("W3-access-ui-01: the roster draws an application and a kind the console does not know", () => {
  const recorded = fixture.register.body.identities as Identity[];
  // The recorded register (identity/register.py KINDS) plus one kind no console release knows yet: the service may add kinds.
  const future = { ...recorded[0], kind: "robot_arm", id: "arm-1", name: "Arm one" } as unknown as Identity;
  const entries = [...recorded, future].map(identityEntry);

  it("the recorded register holds an application", () => {
    expect(recorded.some((i) => i.kind === "application")).toBe(true);
  });

  it("every row is drawn, the application labelled Application, the unknown kind by its own name", () => {
    const html = text(
      createElement(IdentityRoster, {
        entries, findingsOf: new Map(), now: Date.parse("2026-12-11T12:00:00Z"), loading: false, filter: NO_FILTER,
        onFilter: () => undefined, meSub: "", onOpen: () => undefined, onAssignOwner: () => undefined, ownerStoreDown: false,
      }),
    );
    for (const i of [...recorded, future]) expect(html).toContain(i.name || i.id);
    expect(html).toContain("Application");
    expect(html).toContain("robot_arm");
  });

  it("labels: application is Application and sits with the agents; an unknown kind reads its raw name and does not throw", () => {
    const app = entries.find((e) => e.type === "identity" && e.identity.kind === "application")!;
    expect(kindLabel(app)).toBe("Application");
    expect(groupOf(app)).toBe("agents");
    expect(kindLabel(entries[entries.length - 1])).toBe("robot_arm");
    expect(kindMeta("robot_arm").plural).toBe("robot_arm");
  });
});

describe("W3-access-ui-01 (j9 IAM): every drill-down on /iam carries Go to page", () => {
  it("W3-access-ui-01: a posture tile's filtered roster goes to /iam with that filter, and the page reads it back", async () => {
    const { rosterHref, rosterFilterOf, NO_FILTER } = await import("@/components/identity-roster");
    const f = { ...NO_FILTER, groups: ["people" as const], statuses: ["signed in"] };
    const href = rosterHref(f);
    expect(href).toBe("/access/machines?groups=people&statuses=signed+in#roster");
    expect(rosterFilterOf(new URL(href, "http://x").searchParams)).toEqual(f);
    expect(rosterHref(NO_FILTER)).toBe("/access/machines#roster");
    expect(rosterFilterOf(new URLSearchParams("groups=people,nonsense")).groups).toEqual(["people"]);
  });
  it("W3-access-ui-01: the tile, findings and row modals pass href; the IAP card sits below the roster", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../../components/iam.tsx", import.meta.url), "utf-8");
    expect(src).toContain("href={rosterHref(rosterView.filter)}");
    expect(src).toContain('href="/iam#findings"');
    expect(src).toContain("useState<RosterFilter>(() => rosterFilterOf(params))");
    expect(src.indexOf('<Card id="roster"')).toBeLessThan(src.indexOf("<IapAccess />"));
  });
});
