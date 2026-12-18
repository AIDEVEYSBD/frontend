"use client";

import { consoleLinkOf } from "@/lib/console-link";

/**
 * The workload's own console, where a run of it is set up, as the register records it: opened in a new tab beside the
 * in-console set-up. Nothing when the register records none; an address that is not http(s) is said, not linked.
 */
export function OwnConsole({ url }: { url: string | undefined }) {
  const c = consoleLinkOf(url);
  if (c.kind === "none") return null;
  if (c.kind === "refused")
    return (
      <span className="text-[12px] text-warn" title={c.raw}>
        Its console address is not linked: {c.why}.
      </span>
    );
  return (
    <a href={c.href} target="_blank" rel="noopener noreferrer" className="ar-btn" data-v="secondary" style={{ height: 32, textDecoration: "none" }} title={`Opens its own console in a new tab: ${c.host}`}>
      Open its console ↗
    </a>
  );
}
