import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/lib/use-session", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/use-session")>();
  return { ...real, useSession: () => ({ session: null, loaded: true, failure: null, can: () => true, signOut: async () => {} }) };
});

import { ComeBackActions, ComeBackDialog } from "@/components/apps/come-back";
import { retiredRows } from "@/components/apps/retired-names";
import { Named } from "@/components/named";
import { rowsFor, waitingApproval, type AppRow } from "@/components/apps/rows";
import { workloadName } from "@/components/finding-marks";
import { cameBackOf, nameOfRow, namesOf } from "@/lib/api/names";
import { rowOf } from "@/lib/api/onboarding";
import { holdNames, labelInPath, nameOf, titleOf } from "@/lib/names";

const row = (o: Record<string, unknown>) => nameOfRow({ kind: "agent", state: "live", ...o });
const OLD = row({ id: "triage", name: "triage", title: "Triage", label: "triage (retired 18 Dec)", title_label: "Triage (retired 18 Dec)", state: "name_given_away", why: "over", held_by: { id: "triage.2", kind: "agent", name: "Triage" } });
const NEW = row({ id: "triage.2", name: "triage", title: "Triage", label: "triage", title_label: "Triage" });
const APP = row({ id: "app-1", name: "Help", title: "Help", label: "Help", title_label: "Help", kind: "application" });
const HELD = row({ id: "scan", name: "scan", title: "Scan", label: "scan (retired 19 Dec)", title_label: "Scan (retired 19 Dec)", state: "retired", burned: true, why: "replaced", by: "ada@x.test" });

afterEach(() => holdNames([]));

describe("which one a record belongs to", () => {
  it("two holders of one name never read alike, wherever an id is shown", () => {
    holdNames([OLD, NEW, APP]);
    expect(nameOf("triage")).toBe("triage (retired 18 Dec)");
    expect(nameOf("triage.2")).toBe("triage");
    expect(renderToStaticMarkup(createElement(Named, { id: "triage.2" }))).toBe("triage");
    expect(workloadName("triage")).toBe("Triage (retired 18 Dec)");
    expect(workloadName("triage.2")).toBe("Triage");
  });
  it("an id the names do not hold, a live application's, and names not read yet stay as they are", () => {
    expect(nameOf("triage")).toBe("triage");
    holdNames([APP]);
    expect([nameOf("saved-agent"), nameOf("app-1"), titleOf("app-1"), titleOf("saved-agent")]).toEqual(["saved-agent", "app-1", null, null]);
  });
});

describe("an audit row", () => {
  it("names which one its address is about, and nothing for an address about none", () => {
    const names = new Map([OLD, NEW].map((n) => [n.id, n]));
    expect(labelInPath(names, "/api/workloads/register/triage/retire")).toBe("triage (retired 18 Dec)");
    expect(labelInPath(names, "/api/workloads/register/triage.2/approve")).toBe("triage");
    expect(labelInPath(names, "/api/attached?id=triage")).toBe("triage (retired 18 Dec)");
    expect([labelInPath(names, "/api/settings"), labelInPath(names, "/api/%E0%A4%A")]).toEqual(["", ""]);
  });
});

describe("the retired list", () => {
  it("holds the retired ones only, narrowed by name, reason or who", () => {
    const all = [OLD, NEW, APP, HELD];
    expect(retiredRows(all, "").map((n) => n.id)).toEqual(["triage", "scan"]);
    expect(retiredRows(all, "REPLACED").map((n) => n.id)).toEqual(["scan"]);
    expect(retiredRows(all, "ada").map((n) => n.id)).toEqual(["scan"]);
  });
  it("an answer it cannot read is a failure, never an empty list", () => {
    expect(() => namesOf({})).toThrow();
    expect(() => cameBackOf({ key: "k" })).toThrow();
    expect(cameBackOf({ key: "k", workload: { state: "proposed" } })).toEqual({ key: "k", approved: false, warning: "" });
  });
});

describe("what a record offers", () => {
  const reg = (o: Record<string, unknown>) => rowOf({ id: "a", kind: "agent", name: "A", ...o });
  const html = (o: Record<string, unknown>) => renderToStaticMarkup(createElement(ComeBackActions, { row: reg(o), onChanged: () => {} }));
  it("Disconnect while connected; who, why and Reconnect while not", () => {
    expect(html({})).toContain(">Disconnect</button>");
    const off = html({ disconnected: { reason: "moving", by: "ada@x.test", at: "2026-12-20T10:00:00Z" } });
    expect(off).toContain("by ada@x.test: moving");
    expect(off).toContain(">Reconnect</button>");
    expect(off).not.toContain(">Disconnect</button>");
  });
  it("nothing for a declared workload, which holds no key, or a retired one", () => {
    expect(html({ kind: "declared" })).toBe("");
    expect(html({ retired: { reason: "x" } })).toBe("");
  });
  it("a disconnected one is not listed as waiting for approval", () => {
    const r = { id: "a", name: "A", owner: "", kind: "agent", register: reg({ approval: { state: "awaiting" }, disconnected: { reason: "x" } }) } as unknown as AppRow;
    expect(waitingApproval(r)).toBe(false);
    expect(rowsFor([r], "retired")).toEqual([]);
  });
});

describe("a name that was given away", () => {
  const dialog = (kind: string) => renderToStaticMarkup(createElement(ComeBackDialog, { n: row({ ...{ id: "pentest", name: "pentest", title: "Pentest", label: "pentest (retired 22 Dec)", title_label: "Pentest (retired 22 Dec)", state: "name_given_away" }, held_by: { id: "pentest.2", kind, name: "Penetration testing" } }), onClose: () => {}, onDone: () => {} }));
  it("an empty card does not stand in the way; another agent does", () => {
    expect(dialog("agent")).toContain("has this name now. Retire it first");
    expect(dialog("declared")).not.toContain("Retire it first");
  });
});
