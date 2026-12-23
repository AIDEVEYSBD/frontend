"use client";

import { useState } from "react";
import { landingOf } from "@/lib/agent-link";
import { KIND_WORDS, rowNamed, type Tab } from "./rows";
import { RecordTabs } from "./record";
import { useAppRows } from "./use-rows";

/**
 * One onboarded thing's record as the body of a drill-down: what an agent's name opens over the page it is on
 * (components/agent-ref.tsx), with Go to page to `/workloads/{id}`. The same tabs the record has on Apps and agents.
 */
export function RecordDrillBody({ id, at = "overview", attest }: { id: string; at?: Tab; attest?: boolean }) {
  const { rows, error, reload } = useAppRows();
  const [tab, setTab] = useState<Tab>(at);
  const row = rows ? rowNamed(rows, id) : null;
  const landing = landingOf({ answered: Boolean(rows), error, found: Boolean(row) });
  if (landing === "reading") return <p className="m-0 px-[22px] py-4 text-[12.5px] text-faint">Reading its record…</p>;
  if (landing === "failed") return <p className="m-0 px-[22px] py-4 text-[12.5px] text-err">The register could not be read: {error}</p>;
  if (!row) return <p className="m-0 px-[22px] py-4 text-[12.5px] text-dim">Nothing onboarded has the id {id}.</p>;
  return (
    <>
      <p className="m-0 px-[22px] pt-3 text-[12px] text-dim">{[KIND_WORDS[row.kind], row.owner ? `owner ${row.owner}` : ""].filter(Boolean).join(" · ")}</p>
      <RecordTabs row={row} tab={tab} onTab={setTab} onChanged={reload} attest={attest} />
    </>
  );
}
