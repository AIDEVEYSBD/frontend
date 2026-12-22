"use client";

import { useState } from "react";
import { useResource } from "@/components/shell/resource";
import { useSession } from "@/lib/use-session";
import type { Permission } from "@/lib/permissions";
import { stamp } from "@/lib/when";
import { DrillModal } from "../drill";
import { Button, Mono, TableScroll } from "../ui";
import { Pick } from "../select";
import { ReadState } from "./area";

/**
 * Calls refused at the addresses agents and apps call (GET /api/callers/refusals, audit.read): when, which address of Saros, where
 * the call came from, the start of the key, and why. One line per hour, with how many. Never a key. The limits are on Configuration,
 * Controls.
 */
export interface RefusedCall {
  door: string;
  address: string;
  key_prefix: string;
  reason: string;
  status: number;
  times: number;
  first_at: string;
  last_at: string;
}
export interface RefusedCalls {
  items: RefusedCall[];
  more: boolean;
}

export function refusedCallsOf(body: unknown): RefusedCalls {
  const o = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  if (!Array.isArray(o.items)) throw new Error("GET /api/callers/refusals answered without a list");
  return { items: o.items as RefusedCall[], more: o.more === true };
}

const DOORS: [string, string][] = [
  ["/api/sdk", "Runs, checks and sign-in"],
  ["/api/a2a/gateway", "Agents' models"],
  ["/api/a2a/mcp", "Tools"],
  ["/api/gateway/v1", "Apps' models"],
  ["/api/authz/v1", "Permission checks"],
];
export const doorName = (door: string) => DOORS.find(([d]) => d === door)?.[1] ?? door;
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function RefusedCallsTable({ calls }: { calls: RefusedCalls }) {
  if (!calls.items.length) return <p className="px-[22px] py-6 text-[12.5px] text-faint">No call was refused in this time.</p>;
  return (
    <>
      <TableScroll>
        <table className="w-full text-left text-[12.5px]">
          <thead>
            <tr className="border-b border-line text-[11.5px] text-faint">
              {["Last", "Calls", "To", "From", "Key", "Why"].map((h) => (
                <th key={h} className="px-3 py-2 font-medium first:pl-[22px]">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {calls.items.map((c) => (
              <tr key={[c.last_at, c.door, c.address, c.key_prefix, c.reason, c.status].join("|")} className="border-b border-line align-top last:border-0">
                <td className="px-3 py-2 pl-[22px] whitespace-nowrap">{stamp(c.last_at) || c.last_at}</td>
                <td className="tnum px-3 py-2">{c.times.toLocaleString("en-GB")}</td>
                <td className="px-3 py-2" title={c.door}>{doorName(c.door)}</td>
                <td className="px-3 py-2"><Mono>{c.address}</Mono></td>
                <td className="px-3 py-2">{c.key_prefix.startsWith("af") ? <Mono>{c.key_prefix}…</Mono> : c.key_prefix ? sentence(c.key_prefix) : "None sent"}</td>
                <td className="px-3 py-2">{sentence(c.reason)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
      {calls.more && <p className="px-[22px] py-3 text-[11.5px] text-faint">The newest 200 lines. Pick a shorter time to see the rest.</p>}
    </>
  );
}

function RefusedCallsModal({ onClose }: { onClose: () => void }) {
  const [days, setDays] = useState("7");
  const calls = useResource(`/api/callers/refusals?days=${days}`, refusedCallsOf);
  return (
    <DrillModal
      title="Refused calls"
      subtitle="Agents and apps turned away: a wrong key, no key, or too many calls."
      onClose={onClose}
      actions={
        <>
          <Pick size="sm" aria-label="Time" value={days} onChange={setDays} options={[{ value: "1", label: "Last day" }, { value: "7", label: "Last 7 days" }, { value: "30", label: "Last 30 days" }]} />
          <Button size="sm" variant="solid" tone="neutral" onClick={calls.reload}>Refresh</Button>
        </>
      }
    >
      {calls.status === "ready" && calls.data ? <RefusedCallsTable calls={calls.data} /> : <div className="px-[22px] py-4"><ReadState resource={calls} what="Refused calls" /></div>}
    </DrillModal>
  );
}

/** The button that opens the list; absent for a person who may not read the audit records. */
export function RefusedCallsButton() {
  const [open, setOpen] = useState(false);
  const { can } = useSession();
  if (!can("audit.read" as Permission)) return null;
  return (
    <>
      <Button size="sm" variant="solid" tone="neutral" onClick={() => setOpen(true)}>Refused calls</Button>
      {open && <RefusedCallsModal onClose={() => setOpen(false)} />}
    </>
  );
}
