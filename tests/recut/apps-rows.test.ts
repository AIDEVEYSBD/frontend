import { describe, expect, it } from "vitest";
import { filterOf, halfLine, joinRows, rowsFor, tabsFor, waitingAcceptance, applicationTarget } from "@/components/apps/rows";
import { withQuery } from "@/components/apps/page";
import type { RegisterRow } from "@/lib/api/onboarding";
import type { Application } from "@/lib/api/l4";
import type { AttachedAgent } from "@/lib/attached";
import type { App } from "@/lib/api/access-ui";
import type { Acceptance } from "@/lib/api/pending";

const reg = (id: string, kind: string, extra: Partial<RegisterRow> = {}): RegisterRow => ({ id, kind, name: id, owner: "o", approval: { state: "approved", digest: "", by: "", at: "", basis: "", proposed_by: [] }, use_case: null, key: null, last_run: null, ...extra } as unknown as RegisterRow);
const app = (id: string, cls: Application["class"], extra: Partial<Application> = {}): Application => ({ id, name: id, class: cls, source: "application", owner: "o", removed_at: null, blocked: false, activity: null, ...extra } as unknown as Application);
const att = (id: string): AttachedAgent => ({ id, name: id, owner: "o", blocked: false } as unknown as AttachedAgent);
const authz = (name: string, workloadId: string | null): App => ({ name, id: null, label: null, workloadId, builtIn: false, actions: [], roles: [], scopes: [] });

describe("Apps and agents: every onboarded thing once, joined by id", () => {
  it("joins the register, the applications, the attached agents and the access apps without listing anything twice", () => {
    const rows = joinRows(
      { rows: [reg("bot", "application"), reg("helper", "agent"), reg("sast", "declared")] },
      { rows: [app("bot", "chatbot"), app("docs", "rag")] },
      { rows: [att("helper")] },
      { rows: [authz("bot-signin", "bot"), authz("case-desk", null), authz("saros", null)] },
      [{ use_case: "bot", status: "in_test" } as unknown as Acceptance],
    );
    expect(rows.map((r) => [r.id, r.kind])).toEqual([["bot", "chatbot"], ["helper", "agent"], ["sast", "declared"], ["docs", "rag"], ["app:case-desk", "signin"]]);
    expect(rows.find((r) => r.id === "bot")!.app?.name).toBe("bot-signin");
    expect(waitingAcceptance(rows[0])).toBe(true);
    expect(rowsFor(rows, "acceptance").map((r) => r.id)).toEqual(["bot"]);
  });
  it("says why a half is missing: no record, not read, or hidden from this reader", () => {
    const none = joinRows({ rows: [] }, { rows: [app("docs", "rag")] }, { rows: [] }, { rows: null }, null)[0];
    expect(none.halves.register).toBe("none");
    expect(halfLine(none)).toMatch(/Not on the register yet/);
    const hidden = joinRows({ rows: [], scoped: true }, { rows: [app("docs", "rag")] }, { rows: [] }, { rows: null }, null)[0];
    expect(halfLine(hidden)).toMatch(/not among the workloads you may see/);
    const unread = joinRows({ rows: [reg("bot", "application")] }, { rows: null }, { rows: [] }, { rows: null }, null)[0];
    expect(unread.halves.policy).toBe("unread");
    expect(halfLine(unread)).toMatch(/could not be read/);
    const noPolicy = joinRows({ rows: [reg("helper", "agent")] }, { rows: [] }, { rows: [] }, { rows: null }, null)[0];
    expect(halfLine(noPolicy)).toBe("Its agent policy is not recorded yet.");
  });
  it("shows only the tabs that apply to each kind", () => {
    const rows = joinRows({ rows: [reg("bot", "application"), reg("helper", "agent"), reg("sast", "declared")] }, { rows: [app("bot", "chatbot")] }, { rows: [att("helper")] }, { rows: [authz("case-desk", null)] }, null);
    const tabs = Object.fromEntries(rows.map((r) => [r.id, tabsFor(r)]));
    expect(tabs.bot).toEqual(["overview", "policy", "connect", "access", "keys", "approvals"]);
    expect(tabs.helper).toEqual(["overview", "policy", "connect", "access", "keys", "approvals"]);
    expect(tabs.sast).toEqual(["overview", "access", "approvals"]);
    expect(tabs["app:case-desk"]).toEqual(["overview", "connect", "access"]);
  });
  it("reads the filter from ?tab=, older plural words included, and keeps the rest of the address", () => {
    expect(filterOf("acceptance")).toBe("acceptance");
    expect(filterOf("agents")).toBe("agent");
    expect(filterOf("application")).toBe("chatbot");
    expect(filterOf("nonsense")).toBe("all");
    expect(withQuery("/workloads", "tab=agent&open=x", { open: null, rec: "keys" })).toBe("/workloads?tab=agent&rec=keys");
    expect(applicationTarget("a b")).toBe("/workloads?open=a%20b");
  });
});

describe("Apps and agents: the review's corrections", () => {
  it("finds the acceptance record by the workload the use case belongs to", () => {
    const bound = reg("helper", "agent", { use_case: { id: "uc-9", name: "Triage", state: "approved", workload: "triage-main" } } as Partial<RegisterRow>);
    const rows = joinRows({ rows: [bound] }, { rows: [] }, { rows: [att("helper")] }, { rows: null }, [{ use_case: "triage-main", status: "not_started" } as unknown as Acceptance]);
    expect(rows[0].acceptance?.status).toBe("not_started");
  });
  it("says sign-in and roles were not read, rather than that there are none", () => {
    const [unread] = joinRows({ rows: [reg("bot", "application")] }, { rows: [app("bot", "chatbot")] }, { rows: [] }, { rows: null }, null);
    expect(unread.halves.access).toBe("unread");
    const [none] = joinRows({ rows: [reg("bot", "application")] }, { rows: [app("bot", "chatbot")] }, { rows: [] }, { rows: [] }, null);
    expect(none.halves.access).toBe("none");
  });
  it("keeps a scope value that holds spaces whole", async () => {
    const { scopesOf } = await import("@/components/onboarding/logic");
    expect(scopesOf("country:Germany DE, division:Motion")).toEqual(["country:Germany DE", "division:Motion"]);
    expect(scopesOf("business_unit:motion region:eu")).toEqual(["business_unit:motion", "region:eu"]);
  });
});
