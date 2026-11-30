"use client";

import Link from "next/link";
import { useCallback, useState, type MouseEvent, type ReactNode } from "react";
import { resolveHref } from "@/lib/assistant-cards";
import { safeLink } from "@/lib/safe-link";
import { RecordModal, isRecordHref } from "./drill";

/**
 * A link whose address came from a model or a fetched document, drawn the one
 * safe way (lib/safe-link.ts decides): a console page as a client link in the
 * same tab, an https site in a new tab with no opener and no referrer, and
 * anything else as plain text that says it was not opened and why.
 *
 * A console page that names one record (a finding, a run, an agent or an
 * application, by its id) opens that record's card over the page on a plain
 * click, as the chatbot's cards do; the card's "Open page" goes there. The
 * href stays, so a middle or Cmd click still opens the page in a new tab.
 */
export function SafeLink({
  href,
  children,
  className,
  onClick,
}: {
  href: unknown;
  children: ReactNode;
  className?: string;
  onClick?: (e: MouseEvent<HTMLAnchorElement>) => void;
}) {
  const v = safeLink(href);
  if (v.kind === "page") {
    if (namesOneRecord(v.href)) {
      return (
        <RecordLink href={v.href} className={className} onClick={onClick}>
          {children}
        </RecordLink>
      );
    }
    return (
      <Link href={v.href} className={className} onClick={onClick}>
        {children}
      </Link>
    );
  }
  if (v.kind === "external") {
    return (
      <a href={v.href} target="_blank" rel="noopener noreferrer" className={className} onClick={onClick}>
        {children}
      </a>
    );
  }
  // The text keeps its place and size, not a link's look.
  const plain = (className ?? "").split(/\s+/).filter((c) => c && !/(^|:)(underline|decoration-\S+)$|^hover:/.test(c)).join(" ");
  return (
    <span data-link-refused="" className={plain || undefined} title={`Not opened: ${v.reason}. Address: ${v.raw}`}>
      {children}
      <span className="text-ghost"> (not opened: {v.brief})</span>
    </span>
  );
}

/** A record the chatbot's cards draw, named by its id. The bare /approvals and /workloads are pages in prose, and stay links. */
function namesOneRecord(href: string): boolean {
  return isRecordHref(href) && resolveHref(href).id !== "";
}

/** The link to one record: a plain left click opens its card in a modal; anything else is the link. */
function RecordLink({ href, className, onClick, children }: { href: string; className?: string; onClick?: (e: MouseEvent<HTMLAnchorElement>) => void; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      <Link
        href={href}
        className={className}
        prefetch={false}
        data-drill-link=""
        onClick={(e) => {
          onClick?.(e);
          // A handler of the caller's that took the click wins; a new-tab click is a link.
          if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          e.preventDefault();
          // No clickable row around the link hears the click that opened the card.
          e.stopPropagation();
          setOpen(true);
        }}
      >
        {children}
      </Link>
      {open && <RecordModal href={href} onClose={close} />}
    </>
  );
}
