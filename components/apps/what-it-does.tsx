"use client";

import { useState } from "react";
import { sendDoor, sentenceOf } from "@/lib/api/access-ui";
import type { RegisterRow } from "@/lib/api/onboarding";
import { useSession } from "@/lib/use-session";
import { TaskDialog, Text } from "../access/manage/parts";
import { Button } from "../kit/primitives";

const DOOR = "/api/workloads/register/{id}";
/** The register's own limit (workloads/register.py `change`). */
export const LINE_MAX = 300;

/** The register's sentence of what a workload does: changed here, on the record that shows it. */
export function ChangeWhatItDoes({ w, onChanged }: { w: RegisterRow; onChanged: () => void }) {
  const { can } = useSession();
  const [open, setOpen] = useState(false);
  if (!can("configure") || w.retired) return null;
  return (
    <>
      <Button variant="secondary" h={26} aria-label="Change what it does" onClick={() => setOpen(true)}>
        Change
      </Button>
      {open && <LineDialog w={w} onClose={() => setOpen(false)} onDone={() => (setOpen(false), onChanged())} />}
    </>
  );
}

function LineDialog({ w, onClose, onDone }: { w: RegisterRow; onClose: () => void; onDone: () => void }) {
  const [line, setLine] = useState(w.line);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const typed = line.trim();
  const save = async () => {
    if (typed.length > LINE_MAX) return setProblems([`At most ${LINE_MAX} characters; this is ${typed.length}.`]);
    setBusy(true);
    const r = await sendDoor("PATCH", DOOR, `/api/workloads/register/${encodeURIComponent(w.id)}`, { line: typed }, (b) => b);
    setBusy(false);
    if (r.state === "ok") onDone();
    else setProblems([sentenceOf(r)]);
  };
  return (
    <TaskDialog title="What it does" sub={w.name} go="Save" off={typed === w.line} onGo={() => void save()} onClose={onClose} busy={busy} problems={problems} width={520}>
      <Text label="In one sentence" hint="Shown on Apps and agents and on its record." value={line} onChange={(v) => (setLine(v), setProblems([]))} autoFocus />
    </TaskDialog>
  );
}
