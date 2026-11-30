"use client";

import { useState } from "react";
import { shortDigest } from "@/lib/digest";

/**
 * A content digest, short (lib/digest.ts): a tool server's pin or scan, a
 * sandbox's copy-in manifest. The full value is the hover title, and a click
 * copies it whole, so the short form never costs a reviewer the real one.
 */
export function DigestChip({ digest, label, text }: { digest: string; label?: string; /** Shown in place of the short digest, where the whole one is printed beside the chip. */ text?: string }) {
  const [copied, setCopied] = useState<"" | "copied" | "not copied">("");
  if (!digest) return <span className="text-[11px] text-ghost">none</span>;
  return (
    <button
      type="button"
      title={`${digest}\nClick to copy the full digest.`}
      aria-label={`${label ?? "Digest"} ${digest}, copy`}
      onClick={(e) => {
        e.stopPropagation();
        const done = (said: "copied" | "not copied") => {
          setCopied(said);
          setTimeout(() => setCopied(""), 1400);
        };
        // A refused copy (no permission, an insecure page) says so on the chip instead of failing silently.
        if (!navigator.clipboard) done("not copied");
        else navigator.clipboard.writeText(digest).then(() => done("copied"), () => done("not copied"));
      }}
      className="focusable relative inline-flex max-w-full cursor-pointer items-center gap-1 rounded-sm border border-line bg-raise px-1.5 py-px max-sm:before:absolute max-sm:before:inset-x-0 max-sm:before:-inset-y-1.5 max-sm:before:content-[''] font-mono text-[10.5px] text-fg transition-[filter] hover:brightness-[1.06]"
    >
      <span className="truncate">{copied || text || shortDigest(digest)}</span>
    </button>
  );
}
