"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { Button } from "../kit/primitives";
import { DrillModal } from "../drill";
import { billOff, hasBill, nodeOf } from "./made-of-rows";
import type { AppRow } from "./rows";

/* Read when first opened: both pages' code is large, and most records are opened for something else. */
const Bill = dynamic(() => import("../bom").then((m) => m.WorkloadBomBody), { ssr: false, loading: () => <p className="m-0 text-[12.5px] text-faint">Reading the bill of materials…</p> });
const Node = dynamic(() => import("../dependencies").then((m) => m.DependencyNodeBody), { ssr: false, loading: () => <p className="m-0 p-4 text-[12.5px] text-faint">Reading the map…</p> });

/** "Bill of materials" and "Dependencies" on a record, each in a modal with Go to page. Only where the service has one to show. */
export function MadeOfActions({ row }: { row: AppRow }) {
  const [open, setOpen] = useState<"bill" | "map" | null>(null);
  const node = nodeOf(row);
  return (
    <>
      {hasBill(row) && (
        <Button variant={billOff(row) ? "disabled" : "secondary"} h={32} disabled={Boolean(billOff(row))} title={billOff(row) || undefined} onClick={() => setOpen("bill")}>
          Bill of materials
        </Button>
      )}
      {node && (
        <Button variant="secondary" h={32} onClick={() => setOpen("map")}>
          Dependencies
        </Button>
      )}
      {open === "bill" && (
        <DrillModal title={`Bill of materials · ${row.name}`} href={`/bom?workload=${encodeURIComponent(row.id)}`} size="xl" onClose={() => setOpen(null)}>
          <div className="flex flex-col gap-4 p-4">
            <Bill id={row.id} />
          </div>
        </DrillModal>
      )}
      {open === "map" && node && (
        <DrillModal title={`Dependencies · ${row.name}`} href={`/dependencies?node=${encodeURIComponent(node)}`} size="lg" onClose={() => setOpen(null)}>
          <Node node={node} />
        </DrillModal>
      )}
    </>
  );
}
