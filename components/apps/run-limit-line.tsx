"use client";

import { useState } from "react";
import type { DailyLimit } from "@/lib/daily-limit";
import { limitsOf, type LimitView } from "@/lib/api/security-ui";
import { getJson } from "@/lib/api/shell";
import { LimitEditModal } from "../security/limits";
import { Button } from "../ui";

/** The daily limit that is set under Run limits, where a policy is shown or edited: the figure, and that same limit's own editor. */
export function RunLimitLine({ daily, onChanged }: { daily: DailyLimit; onChanged: () => void }) {
  const [limit, setLimit] = useState<LimitView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const open = async () => {
    setBusy(true);
    setError("");
    try {
      const found = limitsOf(await getJson<unknown>("/api/limits"))?.items.find((l) => l.id === daily.limit_id);
      if (!found) throw new Error("it is not among the limits you can see.");
      setLimit(found);
    } catch (e) {
      setError(`The limit could not be opened: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="flex flex-wrap items-center gap-2 text-[12.5px]" data-run-limit={daily.limit_id ?? ""}>
      <span>
        ${daily.amount_usd.toLocaleString("en-GB", { maximumFractionDigits: 6 })} a {daily.per}, {daily.default ? "filled in by Saros" : "set under Run limits"}
      </span>
      {daily.limit_id && (
        <Button size="sm" variant="solid" tone="neutral" permission="configure" loading={busy} onClick={() => void open()}>
          Edit this limit
        </Button>
      )}
      {error && <span className="text-[11.5px] text-err">{error}</span>}
      {limit && (
        <LimitEditModal
          limit={limit}
          onClose={() => setLimit(null)}
          onSaved={() => {
            setLimit(null);
            onChanged();
          }}
        />
      )}
    </span>
  );
}
