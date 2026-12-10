"use client";

import { Mono, TableScroll } from "../ui";
import { Pick } from "../select";
import { DATA_CLASSES, TOOL_RISKS, type PinnedToolFact, type ToolDecision } from "./model";

const RISK_TEXT: Record<string, string> = {
  read: "read: reads only",
  write: "write: changes something",
  risky: "risky",
  destructive: "destructive: a platform admin approves every call",
};

/**
 * What a platform admin decides when approving a pinned tool list from the inbox, as on the tool server's own page:
 * each tool's risk (unset counts as destructive), whether a read tool sends data outside (a tool at write or above
 * already counts as sending), and the most sensitive class of data the server may be sent.
 */
export function ToolRisks({ tools, value, onChange, disabled }: { tools: PinnedToolFact[]; value: ToolDecision; onChange: (d: ToolDecision) => void; disabled: boolean }) {
  return (
    <div className="flex flex-col gap-2">
      <TableScroll stack className="rounded-sm border border-line">
        <table className="w-full min-w-[560px] border-collapse text-[11.5px]">
          <thead>
            <tr className="border-b border-line bg-raise/60 text-left text-[10.5px] text-faint">
              <th className="px-3 py-1.5 font-medium">Tool</th>
              <th className="px-3 py-1.5 font-medium">Risk</th>
              <th className="px-3 py-1.5 font-medium">Sends data outside</th>
            </tr>
          </thead>
          <tbody>
            {tools.map((t) => {
              const read = value.risks[t.name] === "read";
              return (
                <tr key={t.name} className="border-b border-line align-top last:border-0">
                  <td data-label="" className="px-3 py-1.5">
                    <span className="flex flex-col gap-0.5">
                      <Mono className="text-[11px] text-fg">{t.name}</Mono>
                      {t.description && <span className="line-clamp-2 max-w-[44ch] text-[10.5px] text-faint">{t.description}</span>}
                      {t.risk_from_hints && <span className="text-[10px] text-faint">its hints say {t.risk_from_hints}</span>}
                    </span>
                  </td>
                  <td className="w-[230px] px-3 py-1.5">
                    <Pick
                      value={value.risks[t.name] ?? ""}
                      onChange={(v) => onChange({ ...value, risks: { ...value.risks, [t.name]: v } })}
                      aria-label={`Risk of ${t.name}`}
                      disabled={disabled}
                      options={[{ value: "", label: "Not set: destructive" }, ...TOOL_RISKS.map((r) => ({ value: r, label: RISK_TEXT[r] ?? r }))]}
                    />
                  </td>
                  <td className="w-[150px] px-3 py-1.5">
                    <label className={`inline-flex items-center gap-1.5 ${read && !disabled ? "cursor-pointer text-fg" : "cursor-not-allowed text-faint"}`}>
                      <input
                        type="checkbox"
                        checked={read ? value.outbound[t.name] === true : true}
                        disabled={!read || disabled}
                        onChange={(e) => onChange({ ...value, outbound: { ...value.outbound, [t.name]: e.target.checked } })}
                        aria-label={`${t.name} sends data outside`}
                        className="accent-[var(--t-fg)]"
                      />
                      <span className="text-[11px]">{read ? (value.outbound[t.name] ? "yes, marked" : "no") : "yes, by its risk"}</span>
                    </label>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableScroll>
      <span className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] text-dim">Most sensitive data it may be sent</span>
        <span className="block w-[170px]">
          <Pick value={value.max_data_class} onChange={(v) => onChange({ ...value, max_data_class: v })} disabled={disabled} aria-label="Most sensitive data the server may be sent" options={DATA_CLASSES.map((c) => ({ value: c, label: c }))} />
        </span>
      </span>
    </div>
  );
}
