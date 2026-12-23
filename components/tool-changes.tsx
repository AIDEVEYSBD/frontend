import { toolChangeRows, type ToolChanges } from "@/lib/tool-changes";

/** What changed in its tools since the last approval, and its tools as they stand: read before approving it. */
export function ToolChangeFacts({ changes }: { changes: ToolChanges | null }) {
  return toolChangeRows(changes).map(({ k, lines, warn }) => (
    <div key={k} data-fact={k} className="grid grid-cols-[140px_1fr] gap-3 border-b border-line py-1.5 text-[12px] max-sm:grid-cols-1 max-sm:gap-0.5">
      <span className="text-faint">{k}</span>
      <span className={`flex min-w-0 flex-col gap-0.5 break-words ${warn ? "text-warn" : "text-fg"}`}>
        {lines.map((l) => (
          <span key={l}>{l}</span>
        ))}
      </span>
    </div>
  ));
}
