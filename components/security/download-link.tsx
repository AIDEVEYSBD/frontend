import type { ReactNode } from "react";

/**
 * A download from an API address, drawn as the solid neutral Button. Not Button's `href`: that is a Next link, and a Next link
 * to an API address is prefetched as soon as it scrolls into view, which asks for the export unasked (W-security-ui-V2-07).
 */
export function DownloadLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      download
      className="focusable inline-flex h-7 cursor-pointer items-center justify-center gap-1.5 rounded-sm border border-line-strong bg-raise px-2.5 text-[12px] font-medium whitespace-nowrap text-fg select-none hover:brightness-[1.08] active:brightness-95 max-sm:h-8"
    >
      {children}
    </a>
  );
}
