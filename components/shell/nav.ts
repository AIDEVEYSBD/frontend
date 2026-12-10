import type { Permission } from "@/lib/permissions";

/**
 * The console's navigation map: eleven areas, the pages of each in tab order,
 * and the routes that stay reachable but are outside the ABB navigation.
 *
 * The sidebar lists the areas; the shell header draws the open area's pages
 * as tabs under a breadcrumb (components/shell/). Routes are the console's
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
    ],
  },
  {
    id: "workloads",
    label: "Workloads",
    icon: "target",
    pages: [
      { id: "workloads", label: "Workloads", href: "/workloads" },
      { id: "applications", label: "Applications", href: "/applications" },
      // The Configuration tab that holds the attached-agent register (it also holds sources, peers and allowed hosts
      // until the integrator splits that page).
      { id: "attached", label: "Attached agents", href: "/configuration?tab=connections" },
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
      { id: "controls", label: "Controls", href: "/guardrails" },
      { id: "inforce", label: "In force", href: "/observability/controls" },
      { id: "events", label: "Security events", href: "/explore?view=security" },
      { id: "policy", label: "Policy changes", href: "/policy" },
    ],
  },
  {
    id: "models",
    label: "Models and cost",
    icon: "wallet",
    pages: [
      { id: "models", label: "Models", href: "/configuration?tab=models" },
      { id: "costs", label: "Costs", href: "/finops" },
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
      { id: "breakers", label: "Breakers", href: "/breakers" },
    ],
  },
  {
    id: "access",
    label: "Identity and access",
    icon: "key-round",
    pages: [
      { id: "iam", label: "People and agents", href: "/iam", needs: "identity" },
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
 * Routes that stay reachable by address but are outside the ABB navigation: the native agent development pages
 * (out of scope), pages the contract retires (datasets, dependencies, chat, dashboards), and the assistant's full page
 * and the design workbench. The breadcrumb names them; their own
 * group tabs (lib/page-groups.ts) still draw.
 */
export const OUTSIDE: { path: string; label: string }[] = [
  { path: "/ask", label: "Assistant" },
  { path: "/agents", label: "Agents" },
  { path: "/agent", label: "Agent configuration" },
  { path: "/lifecycle", label: "Agent versions" },
  { path: "/bom", label: "Bill of materials" },
  { path: "/templates", label: "Templates" },
  { path: "/evals", label: "Evaluations" },
  { path: "/drift", label: "Drift" },
  { path: "/datasets", label: "Datasets" },
  { path: "/dependencies", label: "Dependencies" },
  { path: "/chat", label: "Chat" },
  { path: "/dashboards", label: "Dashboards" },
  { path: "/builder", label: "Builder" },
  { path: "/design", label: "Design workbench" },
];

/**
 * The Configuration page picks its tab from the address after `#` when no `?tab=` is given (the retired /settings
 * and /peers addresses land that way). The panels each tab holds, as components/configuration.tsx lays them out.
 */
const CONFIG_PANEL_TAB: Record<string, string> = {
  vertex: "models", "model-connections": "models", providers: "models", models: "models",
  registry: "tools", tools: "tools", mcp: "tools",
  sources: "connections", peers: "connections", agents: "connections", egress: "connections",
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
