"use client";

import { useWaits, waitsWords } from "@/lib/use-waits";
import { useState } from "react";
import { Button, Mono } from "../ui";
import { DrillModal } from "../drill";
import { Field, Textarea } from "../forms";
import { useResource, type Resource } from "@/lib/data/resource";
import { useSession } from "@/lib/use-session";
import { EGRESS_HOSTS_PATH, egressHostsOf, hostsOf, NotServed, Refused, saveEgressHosts, type EgressHosts } from "@/lib/api/onboarding";
import { utc } from "./logic";
import { waits } from "@/components/inbox/waiting";

/**
 * The hosts tool calls may reach (`GET|PUT /api/tools/egress-hosts`, `configure`; contracts/16 section 9): the list as
 * the service holds it, and an edit in a modal that sends the whole list. The service audits every change. A person
 * without `configure` sees the list and a disabled Edit. A refusal shows the service's sentence and the field it names.
 */
export const COST_LINE = "Cost: none.";

/** What the panel says when the list could not be read: the service's own words, or that it does not serve the address. */
export function unreadLine(r: Pick<Resource<EgressHosts>, "status" | "error">): string {
  if (r.status === "unavailable") return "This service does not list the allowed egress hosts.";
  return r.error?.message ?? "The allowed egress hosts could not be read.";
}

/** The panel as it renders, from the read and whether this person may edit. */
export function EgressHostsView({ read, mayEdit, onEdit }: { read: Pick<Resource<EgressHosts>, "status" | "data" | "error">; mayEdit: boolean; onEdit: () => void }) {
  const hosts = read.status === "ready" ? read.data : undefined;
  return (
    <section className="flex flex-col border-b border-line" data-panel="egress-hosts">
      <header className="flex flex-wrap items-center gap-2 bg-raise/55 px-4 py-2">
        <span className="text-[12px] font-semibold">Allowed egress hosts</span>
        <span className="text-[11px] text-faint">{COST_LINE}</span>
        <span className="grow" />
        <Button size="sm" variant="solid" tone="neutral" permission="configure" disabled={!mayEdit || !hosts} title={!hosts && read.status !== "loading" ? "The list could not be read, so it cannot be edited here." : undefined} onClick={onEdit}>
          Edit hosts
        </Button>
      </header>
      {read.status === "loading" && <p className="px-4 py-2 text-[11.5px] text-faint">Reading the allowed hosts…</p>}
      {(read.status === "error" || read.status === "unavailable") && (
        <p className="px-4 py-2 text-[11.5px] text-faint" role={read.status === "error" ? "alert" : undefined}>
          {unreadLine(read)}
        </p>
      )}
      {hosts && (
        <div className="flex flex-col gap-1 px-4 py-2">
          {hosts.hosts.length === 0 ? (
            <span className="text-[11.5px] text-faint">No host is allowed: tool calls reach no outside address.</span>
          ) : (
            <ul className="flex flex-wrap gap-1.5" aria-label="Allowed egress hosts">
              {hosts.hosts.map((h) => (
                <li key={h} data-host={h}>
                  <Mono className="rounded-[3px] border border-line bg-surface px-1 py-px text-[11px] text-dim">{h}</Mono>
                </li>
              ))}
            </ul>
          )}
          {sourceLine(hosts) && (
            <span className="text-[10.5px] text-faint" title={hosts.source === "environment" ? "The deployment's EGRESS_HOSTS setting" : undefined}>
              {sourceLine(hosts)}
            </span>
          )}
        </div>
      )}
    </section>
  );
}

/** Where the list in force comes from, in one line; "" when the service does not say. */
export function sourceLine(h: EgressHosts): string {
  if (h.source === "environment") return "Set by your deployment: no list is stored yet.";
  if (h.source !== "stored") return "";
  return `Stored${h.set_by ? ` by ${h.set_by}` : ""}${h.set_at ? ` at ${utc(h.set_at)}` : ""}; it wins over the deployment's setting.`;
}

/** A refusal in one line: the service's sentence, and the field it names. */
export function refusalLine(e: unknown): string {
  if (e instanceof Refused) return e.field ? `${e.message} (field: ${e.field})` : e.message;
  if (e instanceof NotServed) return `This service does not take changes to the allowed hosts (it answered ${e.status}).`;
  return e instanceof Error ? e.message : String(e);
}

/** The edit modal's body: one host per line, the save, and the service's refusal when it refuses. Cancel beside Save when the modal passes one; the modal's own Close always dismisses it. */
export function EgressHostsEdit({ text, onText, error, busy, mayEdit, onSave, onCancel }: { text: string; onText: (v: string) => void; error: string; busy: boolean; mayEdit: boolean; onSave: () => void; onCancel?: () => void }) {
  const n = hostsOf(text).length;
  const waits = useWaits("loosen");
  return (
    <div className="flex flex-col gap-3 p-4">
      <Field label="Allowed hosts" htmlFor="egress-hosts-text" hint={waits === false ? "One host per line." : `One host per line. Removing hosts acts at once; a new host ${waitsWords(waits)}.`}>
        <Textarea id="egress-hosts-text" value={text} onChange={onText} rows={8} mono disabled={!mayEdit || busy} invalid={Boolean(error)} />
      </Field>
      {error && (
        <p className="text-[12px] text-err" role="alert">
          {error}
        </p>
      )}
      <span className="flex flex-wrap items-center justify-end gap-2">
        <span className="mr-auto text-[11px] text-faint">
          {n} host{n === 1 ? "" : "s"} · {COST_LINE}
        </span>
        {onCancel && (
          <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button size="sm" variant="solid" tone="ink" permission="configure" loading={busy} disabled={!mayEdit} onClick={onSave}>
          Save hosts
        </Button>
      </span>
    </div>
  );
}

/** The panel, mounted in the Tools area (components/tool-servers.tsx). */
export function EgressHostsPanel() {
  const read = useResource(EGRESS_HOSTS_PATH, egressHostsOf);
  const { can, loaded } = useSession();
  const mayEdit = loaded && can("configure");
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const open = () => {
    setText((read.data?.hosts ?? []).join("\n"));
    setError("");
    setEditing(true);
  };
  const save = async () => {
    setBusy(true);
    setError("");
    try {
      waits((await saveEgressHosts(hostsOf(text))).waiting);
      setEditing(false);
      read.reload();
    } catch (e) {
      setError(refusalLine(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <EgressHostsView read={read} mayEdit={mayEdit} onEdit={open} />
      {editing && (
        <DrillModal title="Edit the allowed egress hosts" size="md" onClose={() => !busy && setEditing(false)}>
          <EgressHostsEdit text={text} onText={setText} error={error} busy={busy} mayEdit={mayEdit} onSave={() => void save()} onCancel={() => setEditing(false)} />
        </DrillModal>
      )}
    </>
  );
}
