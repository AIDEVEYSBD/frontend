"use client";

import { useState } from "react";
import { useResource } from "@/components/shell/resource";
import { PickSome } from "../pick/pick";
import { Part, RadioCards, WizardModal } from "../pick/wizard";
import { Button } from "../ui";

/**
 * A deployment control that names tool servers (`safety_tool_servers`, `ot_tool_servers`): which of them reach a safety
 * system, or operational technology. Empty is "Not set": nobody has said, and the console says so. "none" says that none does.
 */

const KEYS = new Set(["safety_tool_servers", "ot_tool_servers"]);
export const isServerList = (key: string): boolean => KEYS.has(key);

const NONE = "none";
const namesOf = (value: string): string[] => value.split(",").map((n) => n.trim()).filter((n) => n && n !== NONE);

/** The control's value in words. */
export function serverListWords(value: string): string {
  if (!value.trim()) return "Not set";
  return namesOf(value).join(", ") || "None";
}

export function ServerListControl({ label, value, disabled, title, onChange }: { label: string; value: string; disabled: boolean; title?: string; onChange: (value: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="flex max-w-full shrink-0 flex-wrap items-center gap-2" data-server-list="">
      <span className={`text-[12px] ${value.trim() ? "text-fg" : "text-warn"}`}>{serverListWords(value)}</span>
      <Button size="sm" variant="solid" tone="neutral" disabled={disabled} title={title} onClick={() => setOpen(true)}>
        Choose
      </Button>
      {open && (
        <ServerListDialog
          label={label}
          value={value}
          onClose={() => setOpen(false)}
          onPick={(v) => {
            onChange(v);
            setOpen(false);
          }}
        />
      )}
    </span>
  );
}

function ServerListDialog({ label, value, onClose, onPick }: { label: string; value: string; onClose: () => void; onPick: (value: string) => void }) {
  const [which, setWhich] = useState<"" | "none" | "some">(!value.trim() ? "" : namesOf(value).length ? "some" : "none");
  const [names, setNames] = useState(namesOf(value));
  const read = useResource("/api/mcp", (b) => ((b as { servers?: { id: string; label?: string; status?: string }[] }).servers ?? []));
  const known = new Set((read.data ?? []).map((s) => s.id));
  const options = read.data
    ? [...read.data.map((s) => ({ key: s.id, title: s.label || s.id, sub: s.status ?? "" })), ...names.filter((n) => !known.has(n)).map((n) => ({ key: n, title: n, sub: "Not registered" }))]
    : null;
  const ready = which === "none" || (which === "some" && names.length > 0);
  return (
    <WizardModal
      title={label}
      steps={["Choose"]}
      at={0}
      size="md"
      onClose={onClose}
      primary={{ label: "Use this", disabled: !ready, title: ready ? undefined : "Choose first", onClick: () => onPick(which === "none" ? NONE : names.join(", ")) }}
    >
      <RadioCards
        label={label}
        value={which}
        onPick={setWhich}
        options={[
          { id: "some", name: "These servers", gloss: "Chosen below" },
          { id: "none", name: "None", gloss: "No tool server reaches such a system" },
        ]}
      />
      {which === "some" && (
        <Part label="Tool servers">
          <PickSome label="Tool servers" options={options} failed={read.data ? null : (read.error?.text ?? null)} value={names} onChange={setNames} empty="No tool server is registered yet." moreTitle="Choose tool servers" />
        </Part>
      )}
    </WizardModal>
  );
}
