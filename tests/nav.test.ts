import { describe, expect, it, vi } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { AREAS, DETAILS, FRAMELESS, OUTSIDE, REDIRECTS, iamTarget, keptQuery, resolve, visibleAreas } from "@/components/shell/nav";
import { PAGE_GROUPS } from "@/lib/page-groups";

/**
 * The wave 2 navigation (W-shell-12, 13, 14, 15, 18, 20): every page under app/ has exactly one place, every link
 * lands, and no entry points at a native page the integrator unmounts at I-05.
 */

const ROOT = join(__dirname, "..");
const APP = join(ROOT, "app");

/** Every page route under app/, as written there (`/workloads/[id]`). */
function appPages(): string[] {
  const out: string[] = [];
  const walk = (dir: string, at: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p, `${at}/${name}`);
      else if (name === "page.tsx") out.push(at || "/");
    }
  };
  walk(APP, "");
  return out.sort();
}

const pathOf = (href: string) => href.split(/[?#]/)[0];
const label = (path: string, query = "") => {
  const h = resolve(path, new URLSearchParams(query), "");
  return h.kind === "area" ? `${h.area.label} › ${h.page.label}` : h.kind === "outside" ? `outside › ${h.label}` : "none";
};

/** The native pages whose backend routers I-05 unmounts (agents.py, templates.py, canary.py, native lifecycle.py), deleted in Wave 3 (W3-shell-04). */
const I05_PAGES = ["/agents", "/agent", "/templates", "/lifecycle"];

describe("every page has one place (W-shell-12, W-shell-15)", () => {
  const areaPaths = new Set(AREAS.flatMap((a) => a.pages.flatMap((p) => [p.href, ...(p.also ?? [])].map(pathOf))));
  const places: Record<string, Set<string>> = {
    area: areaPaths,
    outside: new Set(OUTSIDE.map((o) => o.path)),
    redirect: new Set(REDIRECTS.map((o) => o.path)),
    frameless: new Set(FRAMELESS),
    detail: new Set(DETAILS),
  };

  it("each page under app/ is in exactly one list: an area tab, OUTSIDE, REDIRECTS, FRAMELESS or DETAILS", () => {
    const wrong = appPages()
      .filter((p) => p !== "/")
      .map((p) => ({ p, in: Object.entries(places).filter(([, s]) => s.has(p)).map(([k]) => k) }))
      .filter((x) => x.in.length !== 1)
      .map((x) => `${x.p}: ${x.in.join(", ") || "nowhere"}`);
    expect(wrong).toEqual([]);
  });

  it("every href and listed path is a page that exists", () => {
    const pages = new Set(appPages());
    const named = [...Object.values(places).flatMap((s) => [...s]), ...REDIRECTS.map((r) => pathOf(r.to))];
    expect(named.filter((p) => !pages.has(p))).toEqual([]);
  });

  it("a detail route sits beneath an area tab, and its breadcrumb is that tab", () => {
    expect(label("/workloads/sast")).toBe("Apps and agents › Apps and agents");
    // An application's old address is a redirect to its record on Apps and agents.
    expect(REDIRECTS.find((r) => r.path === "/applications/[id]")?.to).toBe("/workloads");
    // The onboarding status page sits under Apps and agents: /onboarding itself is a redirect to the Onboard wizard there.
    expect(label("/onboarding/agent/a-1")).toBe("Apps and agents › Apps and agents");
  });

  it("each redirect's page calls redirect()", () => {
    for (const r of REDIRECTS) expect(readFileSync(join(APP, r.path, "page.tsx"), "utf8"), r.path).toMatch(/redirect\(/);
  });

  it("no area tab and no OUTSIDE entry points at a page I-05 unmounts; each is a redirect to the Workloads register", () => {
    for (const p of I05_PAGES) {
      expect(places.area.has(p) || places.outside.has(p), p).toBe(false);
      expect(REDIRECTS.find((r) => r.path === p)?.to, p).toBe("/workloads");
    }
  });
});

describe("the new pages' lines (W-shell-12, W-shell-13)", () => {
  it("security-ui's pages, with the ids SECURITY_PAGES uses", () => {
    expect(label("/guardrails/in-force")).toBe("Security › In force");
    expect(label("/observability/controls")).toBe("Security › In force");
    expect(label("/guardrails/detections")).toBe("Security › Detections");
    expect(label("/explore", "view=security")).toBe("Security › Detections");
    expect(label("/guardrails/alerts")).toBe("Security › Alerts");
    expect(label("/guardrails/screening")).toBe("Security › Screening modes");
    expect(label("/guardrails/watch")).toBe("Security › Guardrail watch");
    expect(label("/guardrails")).toBe("Security › Controls");
    const ids = AREAS.find((a) => a.id === "security")!.pages.map((p) => p.id);
    for (const id of ["screening", "detections", "alerts", "watch", "inforce"]) expect(ids).toContain(id);
  });

  it("Identity and access is one page per subject, each needing identity; the retired addresses land on them", () => {
    const access = AREAS.find((a) => a.id === "access")!.pages;
    expect(access.map((p) => p.label)).toEqual(["Users and access", "Apps", "Scopes", "Agents and API keys", "Roles and permissions", "Single sign-on"]);
    for (const p of access) expect(p.needs, p.href).toBe("identity");
    expect(label("/iam/data")).toBe("Identity and access › Users and access");
    const to = (path: string) => REDIRECTS.find((r) => r.path === path)?.to;
    expect(to("/iam")).toBe("/access/users");
    expect(to("/access/grants")).toBe("/access/users");
    expect(to("/access/reviews")).toBe("/access/users?filter=review");
    expect(to("/access/scopes")).toBeUndefined(); // its own page again
    expect(to("/access/directory")).toBe("/access/sign-in?tab=directory");
    expect(to("/iam/sign-in")).toBe("/access/sign-in?tab=saros");
    expect(to("/authorization")).toBe("/access/machines?tab=issuers");
    expect(to("/access")).toBe("/audit-log?view=opened");
    expect(to("/access/decisions")).toBe("/audit-log?view=checks");
    expect(to("/ledger")).toBe("/evidence?tab=record");
    expect(to("/access/me")).toBe("/overview?me=access");
  });

  it("an /iam link lands by what it names: a person on Users and access, anything else on Agents and API keys", () => {
    expect(iamTarget({})).toBe("/access/users");
    expect(iamTarget({ identity: "person:s-1" })).toBe("/access/users?person=s-1");
    expect(iamTarget({ identity: "api_key:k-1" })).toBe("/access/machines?identity=api_key%3Ak-1");
  });

  it("onboarding is the Onboard wizard on Apps and agents", () => {
    expect(REDIRECTS.find((r) => r.path === "/onboarding")?.to).toBe("/workloads?onboard=1");
    expect(AREAS.flatMap((a) => a.pages).some((p) => p.href === "/onboarding")).toBe(false);
  });
});

describe("Dashboards and Chat are in the navigation (W-shell-14)", () => {
  it("each inside an area, open to anyone holding view (chat's own page asks for run before a turn)", () => {
    expect(label("/dashboards")).toBe("Overview › Dashboards");
    expect(label("/chat")).toBe("Apps and agents › Chat");
    for (const p of ["/dashboards", "/chat"]) {
      const page = AREAS.flatMap((a) => a.pages).find((x) => x.href === p)!;
      expect(page.needs).toBeUndefined();
      expect(visibleAreas((q) => q === "view").flatMap((a) => a.pages).some((x) => x.href === p)).toBe(true);
    }
  });
});

describe("/settings lands on Settings (W-shell-18)", () => {
  it("redirects to /configuration?tab=deployment keeping the incoming query, and the nav places it under Settings", async () => {
    expect(keptQuery("/configuration?tab=deployment", { focus: "controls", x: ["1", "2"] })).toBe("/configuration?tab=deployment&focus=controls&x=1&x=2");
    expect(keptQuery("/configuration?tab=deployment", { tab: "models" })).toBe("/configuration?tab=deployment");
    expect(keptQuery("/configuration?tab=deployment", {})).toBe("/configuration?tab=deployment");
    const redirect = vi.fn((to: string) => {
      throw Object.assign(new Error("NEXT_REDIRECT"), { to });
    });
    vi.doMock("next/navigation", () => ({ redirect }));
    const { default: SettingsPage } = await import("@/app/settings/page");
    await expect(SettingsPage({ searchParams: Promise.resolve({ q: "a b" }) })).rejects.toMatchObject({ to: "/configuration?tab=deployment&q=a+b" });
    vi.doUnmock("next/navigation");
    expect(label("/configuration", "tab=deployment&q=a+b")).toBe("Settings › Settings");
  });
});

/** The title a page component draws, when it is a literal: PageHeader / ShellPageHeader / GroupHeader title, or a raw <h1>. */
function drawnTitle(source: string): { kind: "literal"; title: string } | { kind: "group"; group: string } | null {
  const lit = source.match(/<(?:Shell)?PageHeader\s+title="([^"]+)"/) ?? source.match(/<GroupHeader[^>]*?\stitle="([^"]+)"/) ?? source.match(/<h1[^>]*>([^<{]+)<\/h1>/);
  if (lit) return { kind: "literal", title: lit[1].trim() };
  const group = source.match(/<GroupHeader[\s\S]*?group="([a-z-]+)"/);
  return group ? { kind: "group", group: group[1] } : null;
}

/** The component file a page renders: the first `@/components/...` import of app/<path>/page.tsx. */
function componentOf(path: string): string | null {
  const page = readFileSync(join(APP, path, "page.tsx"), "utf8");
  const m = page.match(/from "@\/components\/([^"]+)"/);
  if (!m) return null;
  for (const ext of [".tsx", ".ts", "/index.tsx"]) if (existsSync(join(ROOT, "components", m[1] + ext))) return join(ROOT, "components", m[1] + ext);
  return null;
}

/**
 * Titles that still disagree with the tab, each owned by another team and sent as a patch request (reports/w2-shell.md):
 * the page's heading is theirs to change.
 */
export const TITLE_PATCHES: Record<string, string> = {
  // Re-checked on the I2 tree (W3-shell-06): /guardian ("Run limits"), /iam and /explore now match their labels and left the
  // list; /finops/catalogue ("Models and routing") and /datasets ("Datasets") match the lines W3-shell-06 added.
  // /onboarding matches its line since I3 (components/onboarding/wizard.tsx) and left the list.
};

describe("a page's heading matches its tab or breadcrumb label (W-shell-20)", () => {
  it("0 mismatches outside the listed patch requests, and the list holds only real mismatches", () => {
    const entries: { path: string; want: string; inArea: boolean }[] = [
      ...AREAS.flatMap((a) => a.pages.filter((p) => !p.href.includes("?")).map((p) => ({ path: p.href, want: p.label, inArea: true }))),
      ...OUTSIDE.map((o) => ({ path: o.path, want: o.label, inArea: false })),
    ];
    const mismatched: string[] = [];
    for (const e of entries) {
      const file = componentOf(e.path);
      if (!file) continue;
      const t = drawnTitle(readFileSync(file, "utf8"));
      if (!t) continue;
      const got = t.kind === "literal" ? t.title : e.inArea ? e.want : PAGE_GROUPS[t.group as keyof typeof PAGE_GROUPS]?.title;
      if (got !== e.want) mismatched.push(e.path);
    }
    expect(mismatched.filter((p) => !(p in TITLE_PATCHES))).toEqual([]);
    expect(Object.keys(TITLE_PATCHES).filter((p) => !mismatched.includes(p))).toEqual([]);
  });
});

describe("one page header in shell-owned pages (W-shell-21)", () => {
  it("no raw <h1> in them; ShellPageHeader draws the heading (the landing page, outside the frame, is the one exception)", () => {
    const files = ["components/agent-header.tsx", "components/templates.tsx", "components/application-dashboard.tsx", "components/ask-page.tsx", "app/not-found.tsx", "components/shell/app-shell.tsx", "components/overview.tsx", "components/configuration.tsx", "components/dashboards.tsx", "components/chat.tsx"];
    for (const f of files) expect(readFileSync(join(ROOT, f), "utf8"), f).not.toMatch(/<h1[\s>]/);
    // The landing page is the pre-sign-in page outside the frame: its hero heading is its own (no shell header there).
    expect(readFileSync(join(ROOT, "components/landing.tsx"), "utf8")).toMatch(/<h1[\s>]/);
  });
});
