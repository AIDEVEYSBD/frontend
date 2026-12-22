"use client";

import { useEffect, useState } from "react";
import { PickSome } from "./pick/pick";
import type { PickOption } from "./pick/logic";
import { Part, RadioCards, WizardModal } from "./pick/wizard";
import { putDatasetGrants, unavailableText } from "@/lib/api/access-ui";
import { readWorkloads, type RegisterRow } from "@/lib/api/onboarding";

/**
 * Who may read a dataset (`PUT /api/datasets/{id}/grants`, permission configure): any agent whose run names it, or the agents and
 * applications picked from the register. A grant by name is what lets an attached agent read it without its run naming it
 * (tools/builtins/datasets.py). The service takes no empty list, so "nobody" is not offered.
 */
type Mode = "any" | "named";

const KIND: Record<string, string> = { agent: "Agent", application: "Application" };

/** The register's live agents and applications, then any id already granted that the register does not list, so saving never drops it unseen. */
export function grantOptions(rows: readonly RegisterRow[], granted: readonly string[]): PickOption[] {
  const live = rows.filter((r) => (r.kind === "agent" || r.kind === "application") && !r.retired);
  const known = new Set(live.map((r) => r.id));
  return [
    ...live.map((r) => ({ key: r.id, title: r.name, sub: `${KIND[r.kind]} · ${r.id}` })),
    ...granted.filter((g) => g !== "*" && !known.has(g)).map((g) => ({ key: g, title: g, sub: "Granted now; not on the list of live agents" })),
  ];
}

/** What is sent, or null while nothing is chosen or nothing would change. */
export function grantsToSend(mode: Mode, picked: readonly string[], now: readonly string[]): string[] | null {
  const next = mode === "any" ? ["*"] : [...picked].sort();
  if (!next.length || next.join("\n") === [...now].sort().join("\n")) return null;
  return next;
}

export function DatasetGrantsDialog({ id, name, grants, onClose, onDone }: { id: string; name: string; grants: string[]; onClose: () => void; onDone: () => void }) {
  const [rows, setRows] = useState<RegisterRow[] | null>(null);
  const [failed, setFailed] = useState("");
  const [mode, setMode] = useState<Mode>(grants.includes("*") ? "any" : "named");
  const [picked, setPicked] = useState<string[]>(grants.filter((g) => g !== "*"));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    let live = true;
    readWorkloads().then(
      (r) => live && setRows(r),
      (e: Error) => live && setFailed(`The agents could not be read: ${e.message}`),
    );
    return () => {
      live = false;
    };
  }, []);
  const next = grantsToSend(mode, picked, grants);
  const save = async () => {
    if (!next) return;
    setBusy(true);
    setProblem("");
    const r = await putDatasetGrants(id, next);
    setBusy(false);
    if (r.state === "ok") onDone();
    else setProblem(r.state === "unavailable" ? unavailableText(r) : r.message);
  };
  return (
    <WizardModal
      title={`Who may read ${name}`}
      steps={["Who may read it"]}
      at={0}
      busy={busy}
      problems={problem ? [problem] : []}
      onClose={onClose}
      primary={{ label: "Save", onClick: () => void save(), disabled: !next, title: next ? undefined : mode === "named" && !picked.length ? "Pick at least one." : "Nothing has changed." }}
    >
      <RadioCards<Mode>
        label="Who may read it"
        value={mode}
        onPick={setMode}
        options={[
          { id: "any", name: "Any agent", gloss: "When its run is handed this dataset." },
          { id: "named", name: "Only the ones I pick", gloss: "They may read it in any of their runs." },
        ]}
      />
      {mode === "named" && (
        <Part label="Agents and applications">
          <PickSome label="Agents and applications" moreTitle="Choose who may read it" options={failed ? null : rows ? grantOptions(rows, grants) : null} failed={failed || null} empty="No agent or application is registered yet." value={picked} onChange={setPicked} />
        </Part>
      )}
    </WizardModal>
  );
}
