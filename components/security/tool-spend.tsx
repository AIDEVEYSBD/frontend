"use client";

import { useState } from "react";
import {
  readOr,
  toolPriceWords,
  toolPricesOf,
  toolUsageOf,
  toolUsageWords,
  type ToolBudgetRule,
  type ToolPrice,
  type ToolUsage,
} from "@/lib/api/security-ui";
import { useResource } from "@/components/shell/resource";
import { DrillModal } from "../drill";
import { Field, Input } from "../forms";
import { Button, Mono } from "../ui";
import { ReadState } from "./area";

/**
 * Costs › tool prices and usage (board api/tools.md, tools' GET /api/tool-budgets and GET /api/tool-budgets/usage). Opened from
 * Costs, so the page's first load asks nothing for it. Prices are per call, by tool or pattern; a tool no pattern prices has no
 * price set (never $0). Usage is per workload, which the address requires; a rule whose spend is not known reads "unknown". Tool
 * budgets themselves are limits and are edited on Run limits (/guardian); prices are set by tools' PUT /api/tool-prices.
 */

const readPrices = readOr(toolPricesOf, "GET /api/tool-budgets", "a list of tool prices");
const readUsage = readOr(toolUsageOf, "GET /api/tool-budgets/usage", "a usage list");

export function ToolSpendButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="solid" tone="neutral" onClick={() => setOpen(true)}>
        Tool prices and usage
      </Button>
      {open && <ToolSpendModal onClose={() => setOpen(false)} />}
    </>
  );
}

export function ToolSpendModal({ onClose }: { onClose: () => void }) {
  return (
    <DrillModal title="Tool prices and usage" subtitle="Per call, by tool or pattern; usage per workload." size="lg" onClose={onClose}>
      <ToolSpendBody />
    </DrillModal>
  );
}

/** The modal's body: the prices, and one workload's usage read on request. Only GETs; no write control. */
export function ToolSpendBody() {
  const prices = useResource("/api/tool-budgets", readPrices);
  const [typed, setTyped] = useState("");
  const [workload, setWorkload] = useState("");
  const usage = useResource(workload ? `/api/tool-budgets/usage?workload=${encodeURIComponent(workload)}` : null, readUsage);
  const named = prices.data ? budgetWorkloads(prices.data.budgets) : [];
  return (
    <>
      {prices.status !== "ready" || !prices.data ? <ReadState resource={prices} what="The tool prices" rows={2} /> : <ToolPricesList prices={prices.data.prices} />}
      {/* A read-only filter (W3-security-ui-08): the field and its button only choose whose usage is read (one GET), so they
          sit in a role="search" region, this team's convention for filters that narrow a read and change nothing. */}
      <section role="search" aria-label="Usage of one workload" data-filters="tool-usage" className="flex flex-wrap items-end gap-2 border-t border-line px-4 py-3">
        <Field label="Workload" hint={named.length ? `Budgets name: ${named.join(", ")}` : "The workload whose tool budgets to read."}>
          <Input value={typed} onChange={setTyped} aria-label="Workload" mono />
        </Field>
        <Button size="sm" variant="solid" tone="neutral" disabled={!typed.trim()} onClick={() => setWorkload(typed.trim())}>
          Read its usage
        </Button>
      </section>
      {workload && (usage.status !== "ready" || !usage.data ? <ReadState resource={usage} what="The tool usage" rows={2} /> : <ToolUsageList usage={usage.data.usage} workload={usage.data.workload || workload} />)}
    </>
  );
}

/** The workloads the budget rules name, every-workload rules ("*") left out. */
export const budgetWorkloads = (budgets: ToolBudgetRule[]): string[] => [...new Set(budgets.map((b) => b.workload).filter((w) => w && w !== "*"))].sort();

export function ToolPricesList({ prices }: { prices: ToolPrice[] }) {
  if (prices.length === 0) return <p className="px-4 py-3 text-[12px] text-dim">No tool has a price set: a cost budget refuses calls to an unpriced tool.</p>;
  return (
    <table className="w-full border-collapse text-[12px]" aria-label="Tool prices">
      <thead>
        <tr className="border-b border-line text-left text-[10.5px] text-faint">
          <th className="px-4 py-1.5 font-medium">Tool or pattern</th>
          <th className="px-3 py-1.5 font-medium">Price</th>
          <th className="px-3 py-1.5 font-medium">Set by</th>
        </tr>
      </thead>
      <tbody>
        {prices.map((p) => (
          <tr key={p.tool} className="border-b border-line last:border-b-0" data-tool-price={p.tool}>
            <td className="px-4 py-1.5">
              <Mono className="text-[11.5px]">{p.tool}</Mono>
            </td>
            <td className={`px-3 py-1.5 ${p.usdPerCall === null ? "text-warn" : "text-fg"}`}>{toolPriceWords(p.usdPerCall)}</td>
            <td className="px-3 py-1.5 text-dim">
              {p.setBy || "not stated"}
              {p.setAt ? ` · ${p.setAt.slice(0, 10)}` : ""}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function ToolUsageList({ usage, workload }: { usage: ToolUsage[]; workload: string }) {
  if (usage.length === 0) return <p className="border-t border-line px-4 py-3 text-[12px] text-dim">No tool budget covers {workload}.</p>;
  return (
    <table className="w-full border-collapse border-t border-line text-[12px]" aria-label={`Tool usage of ${workload}`}>
      <thead>
        <tr className="border-b border-line text-left text-[10.5px] text-faint">
          <th className="px-4 py-1.5 font-medium">Tool</th>
          <th className="px-3 py-1.5 font-medium">Counts</th>
          <th className="px-3 py-1.5 font-medium">Now</th>
        </tr>
      </thead>
      <tbody>
        {usage.map((u) => (
          <tr key={u.budget.id} className="border-b border-line last:border-b-0" data-tool-usage={u.budget.id}>
            <td className="px-4 py-1.5">
              <Mono className="text-[11.5px]">{u.budget.tool || "*"}</Mono>
            </td>
            <td className="px-3 py-1.5 text-dim">
              {u.budget.metric.replace(/_/g, " ")}
              {u.budget.metric === "call_seconds" ? "" : ` per ${u.budget.window || "window not stated"}`} · {u.budget.action || "action not stated"}
            </td>
            <td className={`px-3 py-1.5 ${u.counted && (u.unknown || u.used === null) ? "text-warn" : "text-fg"}`}>{toolUsageWords(u)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
