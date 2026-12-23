"use client";

import { useState } from "react";
import type { ConnectPage } from "@/lib/api/connect";
import { Segmented } from "../kit/primitives";
import { Connect } from "./connect";
import { AppRecords, type RecordsView } from "./records";

type View = "connect" | RecordsView;
const VIEWS: { value: View; label: string }[] = [
  { value: "connect", label: "Connect" },
  { value: "runs", label: "Runs" },
  { value: "findings", label: "Findings" },
  { value: "cost", label: "Cost" },
];

/** An app's own page: how it connects, and what it did. An app people only sign in to runs nothing, so it has the first part alone. */
export function AppPage({ reference, name, onRead }: { reference: string; name: string; onRead?: (page: ConnectPage) => void }) {
  const [view, setView] = useState<View>("connect");
  const works = !reference.startsWith("app:");
  return (
    <>
      {works && (
        <div>
          <Segmented label={`Parts of ${name}`} size="filter" value={view} onChange={setView} options={VIEWS} />
        </div>
      )}
      {!works || view === "connect" ? <Connect reference={reference} onRead={onRead} /> : <AppRecords key={view} reference={reference} id={reference} name={name} view={view} />}
    </>
  );
}
