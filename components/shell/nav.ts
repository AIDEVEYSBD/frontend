import type { Permission } from "@/lib/permissions";

/**
 * The console's navigation map: eleven areas, the pages of each in tab order,
 * and the routes that stay reachable but are outside the ABB navigation.
 *
 * The sidebar lists the areas with each area's pages beneath it; while the
 * sidebar is the icon rail, the shell header draws the open area's pages as
 * tabs under a breadcrumb (components/shell/). Routes are the console's
 * existing addresses: the map groups and names them and changes none, so
 * every link that already exists still lands. The spec other teams build
 * against is abb-tools/rebuild/api/console-ia.md on the board.
 */

export type AreaId = "overview" | "workloads" | "approvals" | "activity" | "security" | "models" | "knowledge" | "tools" | "access" | "audit" | "settings";

export type NavIconName =
  | "house" | "target" | "inbox" | "list-checks" | "shield" | "wallet" | "database" | "plug" | "key-round" | "badge-check" | "sliders-horizontal";

export interface NavPage {
  /** Unique within the map. */
  id: string;
  label: string;
  /** Where the tab goes: a path, with a query when the page is one view of a shared route. */
  href: string;
  /** The permission the page needs beyond `view`; without it the page leaves the tabs and says so when opened. */
  needs?: Permission;
  /** Other paths this page stands for (a detail route beneath another path, a retired address). */
  also?: string[];
  /** Match the href's path only, not the paths beneath it (another team's pages live there with their own needs). */
  exact?: boolean;
}

export interface Area {
  id: AreaId;
  label: string;
  icon: NavIconName;
  pages: NavPage[];
}

export const AREAS: Area[] = [
  {
    id: "overview",
    label: "Overview",
    icon: "house",
    pages: [
      { id: "summary", label: "Overview", href: "/overview" },
      // The three fixed boards (security posture, cost, workload results): a mandatory-current row (CONTRACTS §2.17).
      { id: "dashboards", label: "Dashboards", href: "/dashboards" },
    ],
  },
  {
    id: "workloads",
    label: "Workloads",
    icon: "target",
    pages: [
      { id: "workloads", label: "Workloads", href: "/workloads" },
      { id: "onboarding", label: "Onboarding", href: "/onboarding" },
      { id: "applications", label: "Applications", href: "/applications" },
      // The Configuration tab that holds the attached-agent register, on its own.
      { id: "attached", label: "Attached agents", href: "/configuration?tab=connections" },
      // Talking to a registered chatbot (starting a turn needs `run`; the page says so) or to a security workload.
      { id: "chat", label: "Chat", href: "/chat" },
      { id: "acceptance", label: "Acceptance", href: "/acceptance" },
    ],
  },
  {
    id: "approvals",
    label: "Approvals",
    icon: "inbox",
    pages: [{ id: "inbox", label: "Approvals", href: "/approvals" }],
  },
  {
    id: "activity",
    label: "Runs and activity",
    icon: "list-checks",
    pages: [
      { id: "runs", label: "Runs", href: "/runs" },
      { id: "control", label: "Control", href: "/control" },
      { id: "explore", label: "Activity", href: "/explore" },
      { id: "outcomes", label: "Results", href: "/outcomes" },
      { id: "findings", label: "Findings", href: "/findings" },
      { id: "deliverables", label: "Deliverables", href: "/deliverables" },
      { id: "health", label: "Platform health", href: "/observability/health" },
    ],
  },
  {
    id: "security",
    label: "Security",
    icon: "shield",
    pages: [
      // Order and ids as security-ui's SECURITY_PAGES (components/security/pages.ts) names them, Alerts first, so the
      // area lands on Alerts (contracts/12 §1). Controls and Policy are not security-ui tabs and close the list.
      { id: "alerts", label: "Alerts", href: "/guardrails/alerts" },
      // Replaces "Security events" (the Explore view stays reachable and is placed here).
      { id: "detections", label: "Detections", href: "/guardrails/detections", also: ["/explore?view=security"] },
      { id: "watch", label: "Guardrail watch", href: "/guardrails/watch" },
      { id: "screening", label: "Screening modes", href: "/guardrails/screening" },
      { id: "controls", label: "Controls", href: "/guardrails", exact: true },
      // Deployment-wide; the per-native-agent panel at /observability/controls is placed here too.
      { id: "inforce", label: "In force", href: "/guardrails/in-force", also: ["/observability/controls"] },
      { id: "policy", label: "Policy changes", href: "/policy" },
    ],
  },
  {
    id: "models",
    label: "Models and cost",
    icon: "wallet",
    pages: [
      { id: "providers", label: "Providers", href: "/configuration?tab=providers" },
      { id: "models", label: "Models", href: "/configuration?tab=models" },
      { id: "costs", label: "Costs", href: "/finops" },
      // security-ui's page; the label is the page's own heading.
      { id: "routing", label: "Models and routing", href: "/finops/catalogue" },
      { id: "limits", label: "Run limits", href: "/guardian" },
    ],
  },
  {
    id: "knowledge",
    label: "Knowledge",
    icon: "database",
    pages: [
      { id: "knowledge", label: "Knowledge", href: "/knowledge" },
      { id: "retrieval", label: "Retrieval access", href: "/retrieval-access" },
    ],
  },
  {
    id: "tools",
    label: "Tools",
    icon: "plug",
    pages: [
      { id: "servers", label: "Tool servers", href: "/configuration?tab=tools" },
      { id: "sources", label: "Sources and peers", href: "/configuration?tab=sources" },
      { id: "breakers", label: "Breakers", href: "/breakers" },
    ],
  },
  {
    id: "access",
    label: "Identity and access",
    icon: "key-round",
    pages: [
      { id: "iam", label: "People and agents", href: "/iam", needs: "identity", exact: true },
      { id: "iamdata", label: "Access data", href: "/iam/data", needs: "identity" },
      { id: "users", label: "Users", href: "/access/users", needs: "identity" },
      { id: "roles", label: "Apps and roles", href: "/access/roles", needs: "identity" },
      { id: "scopes", label: "Scopes", href: "/access/scopes", needs: "identity" },
      { id: "grants", label: "Grants", href: "/access/grants", needs: "identity" },
      { id: "reviews", label: "Reviews", href: "/access/reviews", needs: "identity" },
      { id: "decisions", label: "Decisions", href: "/access/decisions", needs: "identity" },
      { id: "machines", label: "Machine identities", href: "/access/machines", needs: "identity" },
      // The SSO broker's setup (I3): Saros's own sign-in with Entra, the use-case apps that sign in through Saros, the directory sync.
      { id: "signin", label: "Sign-in", href: "/iam/sign-in", needs: "identity" },
      { id: "appsignin", label: "App sign-in", href: "/access/sign-in", needs: "identity" },
      { id: "directory", label: "Directory", href: "/access/directory", needs: "identity" },
      // Any signed-in person: what they themselves may do.
      { id: "me", label: "My access", href: "/access/me" },
      { id: "sessions", label: "Sessions", href: "/sessions", needs: "identity" },
      { id: "authorization", label: "Authorization servers", href: "/authorization", needs: "identity" },
      // Exact: access-ui's /access/* pages (one of them, /access/me, needs nothing beyond view) enter by their own nav lines.
      { id: "accesslog", label: "Access log", href: "/access", needs: "identity", exact: true },
      { id: "keys", label: "Keys and credentials", href: "/configuration?tab=access" },
    ],
  },
  {
    id: "audit",
    label: "Audit and evidence",
    icon: "badge-check",
    pages: [
      { id: "evidence", label: "Evidence", href: "/evidence" },
      { id: "ledger", label: "Ledger", href: "/ledger" },
      { id: "attestations", label: "Attestations", href: "/attestations" },
      { id: "frameworks", label: "Frameworks", href: "/frameworks" },
      { id: "compliance", label: "Compliance", href: "/compliance" },
    ],
  },
  {
    id: "settings",
    label: "Settings",
    icon: "sliders-horizontal",
    pages: [{ id: "deployment", label: "Settings", href: "/configuration?tab=deployment" }],
  },
];

/**
 * Routes that stay reachable by address but are outside the ABB navigation: the assistant's full page, and the
 * CONTRACTS §2.17 keep-list pages (bill of materials, evaluations, drift, datasets, dependencies), which enter an area
 * once their owner's external half is built. The breadcrumb names them; their own group tabs (lib/page-groups.ts)
 * still draw.
 */
export const OUTSIDE: { path: string; label: string }[] = [
  { path: "/ask", label: "Assistant" },
  { path: "/bom", label: "Bill of materials" },
  { path: "/evals", label: "Quality" },
  { path: "/drift", label: "Quality" },
  { path: "/datasets", label: "Datasets" },
  { path: "/dependencies", label: "Resilience" },
];


/** Retired addresses that forward elsewhere (each keeps its query): app/<path>/page.tsx calls redirect(). */
export const REDIRECTS: { path: string; to: string }[] = [
  { path: "/settings", to: "/configuration?tab=deployment" },
  { path: "/peers", to: "/configuration#peers" },
  { path: "/roster", to: "/agents" },
  // Native agent development left the console in Wave 3 (CONTRACTS §8, §9.6): each address lands on the Workloads register.
  { path: "/agents", to: "/workloads" },
  { path: "/agent", to: "/workloads" },
  { path: "/templates", to: "/workloads" },
  { path: "/lifecycle", to: "/workloads" },
  { path: "/builder", to: "/workloads" },
  { path: "/design", to: "/workloads" },
  { path: "/workflows", to: "/workloads" },
  { path: "/observability", to: "/explore?view=tools" },
  { path: "/observability/activity", to: "/explore?view=activity" },
  { path: "/observability/security", to: "/explore?view=security" },
  { path: "/observability/tools", to: "/explore?view=tools" },
];

/** Pages drawn without the frame: signing in, the no-access sentence, and an emailed one-time answer link. */
export const FRAMELESS: string[] = ["/login", "/no-access", "/answer/[token]"];

/** Detail routes beneath a tab, reached by a drill-down's "Go to page", never a tab of their own. */
export const DETAILS: string[] = ["/applications/[id]", "/workloads/[id]", "/onboarding/[kind]/[id]"];

/**
 * The Configuration page picks its tab from the address after `#` when no `?tab=` is given (the retired /settings
 * and /peers addresses land that way). The panels each tab holds, as components/configuration.tsx lays them out.
 */
const CONFIG_PANEL_TAB: Record<string, string> = {
  vertex: "providers", "model-connections": "providers", providers: "providers", models: "models",
  registry: "tools", tools: "tools", mcp: "tools",
  agents: "connections", sources: "sources", peers: "sources", egress: "sources",
  credentials: "access", ingress: "access", gates: "access",
  deployment: "deployment", controls: "deployment", appearance: "deployment",
};

/** The Configuration tab an address names: `?tab=`, else the panel after `#` (`#peer-<id>` is a row of Peers), else the page's default. */
export function configurationTab(search: URLSearchParams | null, hash: string): string {
  const asked = search?.get("tab");
  if (asked) return asked;
  const h = hash.replace(/^#/, "");
  const panel = h.startsWith("peer-") ? "peers" : h;
  return CONFIG_PANEL_TAB[panel] ?? "models";
}

/** Whether a path is this address or beneath it ("/agent" is not "/agents"). */
export function under(pathname: string, path: string): boolean {
  return pathname === path || pathname.startsWith(`${path}/`);
}

/** Where the person is in the map. */
export type Here =
  | { kind: "area"; area: Area; page: NavPage }
  | { kind: "outside"; label: string }
  | { kind: "none" };

/**
 * The area and page an address belongs to. A page matches its path and everything beneath it; a page whose href
 * carries a query matches only when the address carries the same values, and wins over a bare path. Among matches
 * the longest path wins (`/observability/controls` over `/observability`).
 */
export function resolve(pathname: string, search: URLSearchParams | null, hash = ""): Here {
  let best: { area: Area; page: NavPage; score: number } | null = null;
  for (const area of AREAS) {
    for (const page of area.pages) {
      for (const href of [page.href, ...(page.also ?? [])]) {
        const [path, query] = href.split("?");
        if (page.exact ? pathname !== path : !under(pathname, path)) continue;
        let score = path.length * 10;
        if (query) {
          const want = new URLSearchParams(query);
          let ok = true;
          for (const [k, v] of want) {
            const have = path === "/configuration" && k === "tab" ? configurationTab(search, hash) : search?.get(k);
            if (have !== v) ok = false;
          }
          if (!ok) continue;
          score += 5;
        }
        if (!best || score > best.score) best = { area, page, score };
      }
    }
  }
  if (best) return { kind: "area", area: best.area, page: best.page };
  const out = OUTSIDE.find((o) => under(pathname, o.path));
  return out ? { kind: "outside", label: out.label } : { kind: "none" };
}

/**
 * The areas a person sees, each with the pages they may open. `can` answers for a permission; while the session is
 * unread, or could not be read, every page is shown (the service still decides every request).
 */
export function visibleAreas(can: ((p: Permission) => boolean) | null): Area[] {
  return AREAS.map((a) => ({ ...a, pages: a.pages.filter((p) => !p.needs || !can || can(p.needs)) })).filter((a) => a.pages.length);
}

/** The page an address opens that the person may not: the first page of the map that matches and needs what they lack. */
export function barredPage(pathname: string, search: URLSearchParams | null, hash: string, can: (p: Permission) => boolean): NavPage | null {
  const here = resolve(pathname, search, hash);
  return here.kind === "area" && here.page.needs && !can(here.page.needs) ? here.page : null;
}

/** Where an area's link goes: its first page the person may open. */
export function areaHref(area: Area): string {
  return area.pages[0]?.href ?? "/overview";
}

/** Permissions that only read: a person holding nothing else can answer no inbox item (the badge is not asked). */
const READ_ONLY: readonly Permission[] = ["view", "identity"];

/**
 * Whether a person may answer any inbox item at all: they hold a write permission everywhere, or at some scope
 * (`scopedPermissions` from GET /api/auth/session: action -> the scopes it is held at, for actions held only there).
 */
export function mayAnswerAnything(permissions: readonly string[], scoped?: Readonly<Record<string, readonly string[]>> | null): boolean {
  const writes = (p: string) => !READ_ONLY.includes(p as Permission);
  if (permissions.some(writes)) return true;
  return Object.entries(scoped ?? {}).some(([action, scopes]) => writes(action) && Array.isArray(scopes) && scopes.length > 0);
}

/**
 * A retired address's target with the incoming query kept (repeated keys included). The target's own query values
 * win over the same keys in the incoming one.
 */
export function keptQuery(target: string, params: Record<string, string | string[] | undefined>): string {
  const [path, fixed = ""] = target.split("?");
  const query = new URLSearchParams(fixed);
  for (const [k, v] of Object.entries(params)) {
    if (query.has(k) && new URLSearchParams(fixed).has(k)) continue;
    for (const one of [v ?? []].flat()) query.append(k, one);
  }
  const qs = query.toString();
  return qs ? `${path}?${qs}` : path;
}
