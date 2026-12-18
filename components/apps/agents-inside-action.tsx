"use client";

import { useState } from "react";
import { Button } from "../kit/primitives";
import { AgentsInsideModal } from "../agents-inside";
import { insideOf } from "./agents-inside-of";
import type { AppRow } from "./rows";

/** "Agents inside" on a workload's or an agent's record: the agents within it, with their calls, models and cost, in a modal. */
export function AgentsInsideAction({ row }: { row: AppRow }) {
  const [open, setOpen] = useState(false);
  const of = insideOf(row);
  if (!of) return null;
  return (
    <>
      <Button variant="secondary" h={32} onClick={() => setOpen(true)}>
        Agents inside
      </Button>
      {open && <AgentsInsideModal of={of} onClose={() => setOpen(false)} />}
    </>
  );
}
