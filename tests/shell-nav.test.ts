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
    expect(label("/applications/app-1")).toBe("Workloads › Applications");
    expect(label("/observability/controls")).toBe("Security › In force");
    expect(label("/observability/health")).toBe("Runs and activity › Platform health");
    expect(label("/approvals")).toBe("Approvals › Approvals");
  });

  it("does not take a path for its prefix", () => {
    expect(label("/agents")).toBe("outside › Agents (retired)");
    expect(label("/agent")).toBe("outside › Agent configuration (retired)");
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
    expect(label("/configuration", "tab=connections")).toBe("Workloads › Attached agents");
    expect(label("/configuration", "tab=access")).toBe("Identity and access › Keys and credentials");
    expect(label("/configuration", "tab=deployment")).toBe("Settings › Settings");
    expect(label("/configuration", "tab=sources")).toBe("Tools › Sources and peers");
    expect(label("/configuration", "", "#agents")).toBe("Workloads › Attached agents");
    expect(label("/configuration", "", "#peers")).toBe("Tools › Sources and peers");
    expect(label("/configuration", "", "#peer-abc")).toBe("Tools › Sources and peers");
    expect(label("/configuration", "", "#egress")).toBe("Tools › Sources and peers");
    expect(label("/configuration", "", "#models")).toBe("Models and cost › Models");
    expect(label("/configuration", "", "#controls")).toBe("Settings › Settings");
    expect(configurationTab(new URLSearchParams("tab=tools"), "#peers")).toBe("tools");
  });

  it("keeps native agent development and the keep-list pages out of the areas", () => {
    for (const p of ["/builder", "/templates", "/evals", "/drift", "/lifecycle", "/bom", "/agents", "/datasets"]) expect(at(p).kind, p).toBe("outside");
  });

  it("shows only the pages a person may open, and names the one they may not", () => {
    const auditorWithoutIdentity = (p: Permission) => p === "view";
    const areas = visibleAreas(auditorWithoutIdentity);
    const access = areas.find((a) => a.id === "access");
    expect(access?.pages.map((p) => p.id)).toEqual(["me", "keys"]);
    expect(barredPage("/iam", null, "", auditorWithoutIdentity)?.label).toBe("People and agents");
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

  it("matches the Access log exactly, leaving pages beneath /access to their own nav lines", () => {
    expect(label("/access")).toBe("Identity and access › Access log");
    expect(label("/access/decisions")).toBe("Identity and access › Decisions");
    expect(label("/access/me")).toBe("Identity and access › My access");
    expect(barredPage("/access/me", null, "", () => false)).toBeNull();
  });
});
