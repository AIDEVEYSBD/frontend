import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { AREAS, OUTSIDE, barredPage, configurationTab, mayAnswerAnything, resolve, visibleAreas } from "@/components/shell/nav";
import type { Permission } from "@/lib/permissions";

const at = (path: string, query = "", hash = "") => resolve(path, new URLSearchParams(query), hash);
const label = (path: string, query = "", hash = "") => {
  const h = at(path, query, hash);
  return h.kind === "area" ? `${h.area.label} › ${h.page.label}` : h.kind === "outside" ? `outside › ${h.label}` : "none";
};

describe("the navigation map", () => {
  it("has eleven areas, ids and page ids unique", () => {
    expect(AREAS).toHaveLength(11);
    expect(new Set(AREAS.map((a) => a.id)).size).toBe(11);
    const ids = AREAS.flatMap((a) => a.pages.map((p) => p.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("points every page and every outside route at a page that exists in app/", () => {
    const root = join(__dirname, "..", "app");
    for (const path of [...AREAS.flatMap((a) => a.pages.map((p) => p.href.split("?")[0])), ...OUTSIDE.map((o) => o.path)]) {
      expect(existsSync(join(root, path, "page.tsx")), path).toBe(true);
    }
  });

  it("resolves a path, a path beneath it, and the longest match", () => {
    expect(label("/runs")).toBe("Runs and activity › Runs");
    expect(label("/workloads/app-1")).toBe("Apps and agents › Apps and agents");
    expect(label("/observability/controls")).toBe("Security › In force");
    expect(label("/observability/health")).toBe("Runs and activity › Platform health");
    expect(label("/approvals")).toBe("Approvals › Approvals");
  });

  it("places Control under Overview, beside Overview and Dashboards, at its unchanged address /control", async () => {
    const { areaHref } = await import("@/components/shell/nav");
    expect(label("/control")).toBe("Overview › Control");
    const overview = AREAS.find((a) => a.id === "overview")!;
    expect(overview.pages.map((p) => p.id)).toEqual(["summary", "dashboards", "control"]);
    expect(overview.pages.find((p) => p.id === "control")!.href).toBe("/control");
    // Runs and activity no longer lists it, and both areas still land on their first page.
    const activity = AREAS.find((a) => a.id === "activity")!;
    expect(activity.pages.map((p) => p.id)).toEqual(["runs", "explore", "outcomes", "findings", "deliverables", "drift", "health"]);
    expect(areaHref(overview)).toBe("/overview");
    expect(areaHref(activity)).toBe("/runs");
  });

  it("lists Workloads (/use-cases) under Apps and agents, after the list it does not live beneath", async () => {
    const { areaHref } = await import("@/components/shell/nav");
    expect(label("/use-cases")).toBe("Apps and agents › Workloads");
    const apps = AREAS.find((a) => a.id === "workloads")!;
    expect(apps.pages.map((p) => [p.id, p.href])).toEqual([["workloads", "/workloads"], ["use-cases", "/use-cases"], ["chat", "/chat"], ["bom", "/bom"], ["dependencies", "/dependencies"]]);
    // /workloads and its records stay Apps and agents: the new page is not beneath them.
    expect(label("/workloads")).toBe("Apps and agents › Apps and agents");
    expect(label("/workloads/app-1")).toBe("Apps and agents › Apps and agents");
    expect(areaHref(apps)).toBe("/workloads");
  });

  it("does not take a path for its prefix", () => {
    expect(label("/evals")).toBe("outside › Quality");
    expect(label("/evalsx")).toBe("none");
    expect(label("/accessibility")).toBe("none");
  });

  it("matches a query view and lets it win over the bare path", () => {
    expect(label("/explore")).toBe("Runs and activity › Activity");
    expect(label("/explore", "view=tools")).toBe("Runs and activity › Activity");
    expect(label("/explore", "view=security&window=all")).toBe("Security › Detections");
  });

  it("places each Configuration tab in its area, from ?tab= or the hash", () => {
    expect(label("/configuration")).toBe("Models and cost › Models");
    expect(label("/configuration", "tab=models")).toBe("Models and cost › Models");
    expect(label("/configuration", "tab=tools")).toBe("Tools › Tool servers");
    // Attached agents are on Apps and agents; the Configuration tab forwards there and is in no area.
    expect(label("/configuration", "tab=connections")).toBe("none");
    // API keys and stored credentials moved to Agents and API keys; the tab that keeps ingress and gates sits under Settings.
    expect(label("/configuration", "tab=access")).toBe("Settings › Settings");
    expect(label("/configuration", "tab=deployment")).toBe("Settings › Settings");
    expect(label("/configuration", "tab=sources")).toBe("Tools › Sources and peers");
    expect(label("/configuration", "", "#agents")).toBe("none");
    expect(label("/configuration", "", "#peers")).toBe("Tools › Sources and peers");
    expect(label("/configuration", "", "#peer-abc")).toBe("Tools › Sources and peers");
    expect(label("/configuration", "", "#egress")).toBe("Tools › Sources and peers");
    expect(label("/configuration", "", "#models")).toBe("Models and cost › Models");
    expect(label("/configuration", "", "#controls")).toBe("Settings › Settings");
    expect(configurationTab(new URLSearchParams("tab=tools"), "#peers")).toBe("tools");
  });

  it("keeps the keep-list pages out of the areas; native agent development is in no area either (its addresses redirect)", () => {
    expect(at("/evals").kind).toBe("outside");
    expect(label("/drift")).toBe("Runs and activity › Drift");
    for (const p of ["/builder", "/templates", "/lifecycle", "/agents"]) expect(at(p).kind, p).toBe("none");
  });

  it("shows only the pages a person may open, and names the one they may not", () => {
    const auditorWithoutIdentity = (p: Permission) => p === "view";
    const areas = visibleAreas(auditorWithoutIdentity);
    // Every Identity and access page needs `identity`: without it the area is not drawn (My access is in the user menu).
    expect(areas.find((a) => a.id === "access")).toBeUndefined();
    expect(barredPage("/access/users", null, "", auditorWithoutIdentity)?.label).toBe("Users and access");
    expect(barredPage("/runs", null, "", auditorWithoutIdentity)).toBeNull();
    // Unread session: everything shown; the service still decides each request.
    expect(visibleAreas(null)).toHaveLength(11);
  });
});

describe("approvals badge eligibility", () => {
  it("asks only for a person holding a write permission", () => {
    expect(mayAnswerAnything(["view", "identity"])).toBe(false);
    expect(mayAnswerAnything([])).toBe(false);
    expect(mayAnswerAnything(["view", "approve"])).toBe(true);
    expect(mayAnswerAnything(["view", "configure"])).toBe(true);
  });

  it("counts an approval permission held only at some scope", () => {
    expect(mayAnswerAnything(["view"], { approve: ["workload:sast"] })).toBe(true);
    expect(mayAnswerAnything(["view"], { approve: [] })).toBe(false);
    expect(mayAnswerAnything(["view"], { identity: ["org:abb"] })).toBe(false);
    expect(mayAnswerAnything(["view"], null)).toBe(false);
  });

  it("places each Identity and access page by its own path, and the audit log under Audit and evidence", () => {
    expect(label("/access/users")).toBe("Identity and access › Users and access");
    expect(label("/access/machines")).toBe("Identity and access › Agents and API keys");
    expect(label("/access/roles")).toBe("Identity and access › Roles and permissions");
    expect(label("/access/sign-in")).toBe("Identity and access › Single sign-on");
    expect(label("/audit-log")).toBe("Audit and evidence › Audit log");
  });
});

describe("the Security area after the merge (W3-shell-09)", () => {
  it("lists Alerts, Detections, Guardrail watch, Screening modes, Controls, Limits, In force, Policy, in that order, and lands on Alerts", async () => {
    const security = AREAS.find((a) => a.id === "security")!;
    expect(security.pages.map((p) => p.id)).toEqual(["alerts", "detections", "watch", "screening", "controls", "all-limits", "inforce", "policy"]);
    const { areaHref } = await import("@/components/shell/nav");
    expect(areaHref(security)).toBe("/guardrails/alerts");
  });

  it("uses security-ui's SECURITY_PAGES ids and addresses for every page it names, in SECURITY_PAGES' order", async () => {
    const { SECURITY_PAGES } = await import("@/components/security/pages");
    const pages = AREAS.find((a) => a.id === "security")!.pages;
    const theirs = Object.entries(SECURITY_PAGES);
    const ours = pages.filter((p) => p.id in SECURITY_PAGES);
    expect(ours.map((p) => p.id)).toEqual(theirs.map(([id]) => id));
    for (const p of ours) expect(p.href, p.id).toBe(SECURITY_PAGES[p.id as keyof typeof SECURITY_PAGES].href);
    // The three lines that are not security-ui tabs are named, so a fourth cannot slip in unnoticed.
    expect(pages.filter((p) => !(p.id in SECURITY_PAGES)).map((p) => p.id)).toEqual(["controls", "all-limits", "policy"]);
  });

  it("sends the Controls group's In force tab to /guardrails/in-force, not the per-agent /observability/controls", async () => {
    const { PAGE_GROUPS } = await import("@/lib/page-groups");
    expect(PAGE_GROUPS.controls.tabs.find((t) => t.id === "inforce")!.href).toBe("/guardrails/in-force");
    expect(label("/observability/controls")).toBe("Security › In force");
  });
});

describe("the Models area and the outside pages after the merge (W3-shell-06)", () => {
  it("places /finops/catalogue under Models and cost as \"Models and routing\", the page's own heading", () => {
    expect(label("/finops/catalogue")).toBe("Models and cost › Models and routing");
    expect(label("/finops")).toBe("Models and cost › Costs");
  });

  it("names /datasets \"Datasets\" in the breadcrumb", () => {
    expect(label("/datasets")).toBe("Knowledge › Datasets");
  });
});
