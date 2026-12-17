"use client";

import { Suspense } from "react";
import { PageHeader } from "./section";
import { Embedded, ViewSwitch, useView } from "./shell/views";
import { EvidenceView } from "./evidence";
import { LedgerView } from "./chain";

/**
 * Evidence: the packs an assessor reads, and the check of the record they are built from (every run walked against its
 * hash chain, the audit trail's chain, and what retention removed).
 */
const VIEWS = [
  { value: "packs", label: "Evidence packs" },
  { value: "record", label: "Check the record" },
] as const;
type View = (typeof VIEWS)[number]["value"];
const IDS = VIEWS.map((v) => v.value) as View[];

export function EvidencePage() {
  return (
    <Suspense>
      <Body />
    </Suspense>
  );
}

function Body() {
  const [view, setView] = useView<View>(IDS);
  return (
    <div className="flex w-full flex-col">
      <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-3 px-5 pt-7">
        <PageHeader title="Evidence">The packs an assessor reads, and the check of the record behind them.</PageHeader>
        <ViewSwitch label="Evidence" views={[...VIEWS]} value={view} onChange={setView} />
      </div>
      <Embedded.Provider value>
        {view === "packs" && <EvidenceView />}
        {view === "record" && <LedgerView />}
      </Embedded.Provider>
    </div>
  );
}
