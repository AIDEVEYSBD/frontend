"use client";

import { useResource } from "@/lib/data/resource";
import { dailyLimitOf, dailyLimitProblem, dailyLimitWords, noPriceLine, type DailyLimit } from "@/lib/daily-limit";
import { Field, Input } from "../forms";

/** The daily limit in an approval: shown as it is when the requester set it, editable when it was filled in by default. */
export function DailyLimitField({ limit, typed, onTyped, disabled }: { limit: DailyLimit; typed: string | null; onTyped: (v: string) => void; disabled: boolean }) {
  if (!limit.editable) return <p className="text-[12px] text-dim" data-daily-limit>Spending limit: {dailyLimitWords(limit)}.</p>;
  const value = typed ?? String(limit.amount_usd);
  return (
    <div data-daily-limit>
      <Field label="Dollars a day" htmlFor="approve-daily-limit" hint={`${limit.default ? "Filled in by default; you" : "You"} can change it. Alert at 80%.`} error={dailyLimitProblem(value) || undefined}>
        <Input id="approve-daily-limit" value={value} onChange={onTyped} mono disabled={disabled} />
      </Field>
      {noPriceLine(limit) && <p className="pt-1 text-[12px] text-warn">{noPriceLine(limit)}</p>}
    </div>
  );
}

/** The same limit as one line, read from the workload's record: for an approval given outside the inbox. */
export function DailyLimitLine({ id }: { id: string }) {
  const { data } = useResource(`/api/workloads/register/${encodeURIComponent(id)}`, (b) => dailyLimitOf((b as { daily_limit?: unknown } | null)?.daily_limit));
  if (!data) return null;
  return (
    <p className="px-4 pt-4 text-[12.5px] text-dim" data-daily-limit>
      Spending limit: {dailyLimitWords(data)}.{data.editable ? " To change it, approve from Approvals." : ""}{noPriceLine(data) && ` ${noPriceLine(data)}`}
    </p>
  );
}
