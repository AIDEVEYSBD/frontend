"use client";

import { useCallback, useState, type ReactNode } from "react";
import type { ConnectPage } from "@/lib/api/connect";
import { absoluteTime } from "../kit/metaText";
import { Chip, Segmented } from "../kit/primitives";
import { Connect } from "./connect";
import { AppRecords, type RecordsView } from "./records";

type View = "connect" | RecordsView;
const VIEWS: { value: View; label: string }[] = [
  { value: "connect", label: "Connect" },
  { value: "runs", label: "Runs" },
  { value: "findings", label: "Findings" },
  { value: "cost", label: "Cost" },
];

/** The person's name; the email only without one. */
export const blockedBy = (b: NonNullable<ConnectPage["blocked"]>): string => b.by_name || b.by;

/** An app's own page: how it connects, and what it did. An app people only sign in to runs nothing, so it has the first part alone. */
export function AppPage({ reference, name, more, onRead }: { reference: string; name: string; /** What the screen around it adds to the details. */ more?: ReactNode; onRead?: (page: ConnectPage) => void }) {
  const [view, setView] = useState<View>("connect");
  const [page, setPage] = useState<ConnectPage | null>(null);
  const read = useCallback((p: ConnectPage) => (setPage(p), onRead?.(p)), [onRead]);
  const b = page?.blocked;
  const by = b && blockedBy(b);
  const works = !reference.startsWith("app:");
  return (
    <>
      {b && (
        <p role="status" data-blocked={reference} style={{ margin: 0, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, fontSize: 12.5 }}>
          <Chip tone="err">Blocked</Chip>
          <span style={{ overflowWrap: "anywhere" }}>
            {[by && `By ${by}`, b.at && absoluteTime(b.at)].filter(Boolean).join(", ")}
            {b.reason ? `: ${b.reason}` : ""}
          </span>
        </p>
      )}
      {works && (
        <div>
          <Segmented label={`Parts of ${name}`} size="filter" value={view} onChange={setView} options={VIEWS} />
        </div>
      )}
      {!works || view === "connect" ? <Connect reference={reference} more={more} onRead={read} /> : <AppRecords key={view} reference={reference} id={reference} name={name} view={view} />}
    </>
  );
}
