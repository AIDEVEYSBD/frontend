/**
 * The Security pages and where `/observability/controls` goes, in a module with no "use client": the route
 * app/observability/controls/page.tsx is a server component and calls `inForceDestination` while it renders, which
 * Next.js refuses for a function exported from a client module (the page fell over with React error 441).
 */

/**
 * The Security pages, keyed by the tab ids this team asks shell to use for them (components/shell/nav.ts and
 * lib/page-groups.ts, patch request W-security-ui-22/59, W3-shell-09): Alerts lands the area (contracts/12 §1). Each title is the
 * tab's label, so the drawn heading equals the navigation (W3-security-ui-10).
 */
export const SECURITY_PAGES = {
  alerts: { title: "Alerts", href: "/guardrails/alerts" },
  detections: { title: "Detections", href: "/guardrails/detections" },
  watch: { title: "Guardrail watch", href: "/guardrails/watch" },
  screening: { title: "Screening modes", href: "/guardrails/screening" },
  inforce: { title: "In force", href: "/guardrails/in-force" },
} as const;

/**
 * Where `/observability/controls` goes (decision W-security-ui-22): with no `?agent=` it is the estate-wide page,
 * which `/guardrails/in-force` now is, so it redirects there; with `?agent=` it stays the per-agent panel that other
 * pages link to (one native agent's gates, grants, limits and the controls they map to). Null: stay.
 */
export function inForceDestination(agent: string | null | undefined): string | null {
  return agent ? null : SECURITY_PAGES.inforce.href;
}
