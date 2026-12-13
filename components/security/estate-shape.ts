import type { Win } from "@/components/window-pick";

/**
 * The windows the estate answer (GET /api/control) carries figures for, in the window picker's order
 * (components/window-pick.tsx WINDOWS; a test keeps the two equal). Kept here, with no React and no "use client", so the
 * shape check below loads without the control room's import graph (W3-security-ui-06).
 */
export const ESTATE_WINDOWS: readonly Win[] = ["24h", "7d", "30d", "90d", "all"];

/**
 * What the estate answer lacks for the page to draw it, as one sentence; "" when it carries every window's figures, overall
 * and per agent. A short answer is said in a line, never crashed on.
 */
export function estateShapeError(x: unknown): string {
  if (!x || typeof x !== "object") return "GET /api/control answered with something that is not the estate";
  const d = x as { windows?: unknown; agents?: unknown };
  const windows = d.windows && typeof d.windows === "object" ? (d.windows as Record<string, unknown>) : null;
  const missing = ESTATE_WINDOWS.filter((w) => !windows || !windows[w] || typeof windows[w] !== "object");
  if (missing.length) return `GET /api/control answered without the figures for ${missing.join(", ")}`;
  if (!Array.isArray(d.agents)) return "GET /api/control answered without its list of agents";
  const short = (d.agents as { id?: unknown; byWindow?: Record<string, unknown> }[]).filter(
    (a) => !a || !a.byWindow || ESTATE_WINDOWS.some((w) => !a.byWindow![w] || typeof a.byWindow![w] !== "object"),
  );
  if (short.length) return `GET /api/control answered without every window's figures for ${short.length} agent${short.length === 1 ? "" : "s"}`;
  return "";
}
