"use client";

import { useState } from "react";
import { Button, Mono, Status } from "../../ui";
import { DrillModal } from "../../drill";
import {
  checkDirectory,
  readDirectoryCensus,
  readDirectoryMapping,
  readDirectoryStatus,
  runDirectoryNow,
  unavailableText,
  type CheckLine,
  type DirectoryRun,
  type DirectoryStatus,
  type Read,
} from "@/lib/api/access-ui";
import { whenText } from "@/lib/lifecycle";
import { AccessPage, Answered, Fact, Notice, Problem, useRead } from "../parts";
import { ReasonField, useReason } from "../editor/reason";
import { MappingCard } from "./mapping";
import { ImportDialog } from "./import";
import { MovesCard } from "./moves";

/**
 * Directory: the Entra sync's state as the service answers it (api/directory.md `GET /api/directory/status`): configured or
 * not, the credential's kind (never the secret), whether anything runs it (`scheduled`), the last round and when the next is due.
 * While nothing runs it, the page says so: no interval, no next round, and "Run now" is off. Once something does, "Run now" asks
 * for a round (`POST /api/directory/run`, 202) and its result shows here when it ends. Nothing is drawn that the service did not answer; not configured is the service's own sentence.
 */
export function DirectoryView() {
  const { read, reload } = useRead(() => readDirectoryStatus());
  const mapping = useRead(() => readDirectoryMapping());
  const census = useRead(() => readDirectoryCensus());
  const [asking, setAsking] = useState(false);
  const [checking, setChecking] = useState(false);
  const [importing, setImporting] = useState(false);
  const [notice, setNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const status = read?.state === "ok" ? read.data : null;
  const off = runNowOff(read);
  return (
    <AccessPage
      title="Directory"
      line="The connection to Entra, what is read from it, and the last round."
      actions={
        <span className="flex flex-wrap gap-2">
          <Button size="sm" variant="solid" tone="neutral" permission="iam" disabled={!status} onClick={() => setChecking(true)}>
            {status && !status.configured ? "Connect the directory" : "Check connection"}
          </Button>
          <Button size="sm" variant="solid" tone="neutral" permission="iam" disabled={!status?.configured} title={status && !status.configured ? "Connect the directory first." : undefined} onClick={() => setImporting(true)}>
            Import scope values
          </Button>
          <Button size="sm" variant="solid" tone="ink" permission="iam" disabled={off !== null} title={off ?? undefined} onClick={() => setAsking(true)}>
            Run now
          </Button>
        </span>
      }
    >
      <Notice notice={notice} onDismiss={() => setNotice(null)} />
      <Answered read={read} what="The directory sync's status could not be read">
        {(s) => <StatusCard s={s} />}
      </Answered>
      {status && (
        <MappingCard
          read={mapping.read}
          census={census.read}
          onSaved={(text) => {
            setNotice({ tone: "ok", text });
            mapping.reload();
            census.reload();
          }}
        />
      )}
      {status && <MovesCard onChanged={(text) => setNotice({ tone: "ok", text })} />}
      {checking && <CheckDialog onClose={() => setChecking(false)} />}
      {importing && (
        <ImportDialog
          onClose={() => setImporting(false)}
          onApplied={(text) => setNotice({ tone: "ok", text })}
        />
      )}
      {asking && status && (
        <RunNowDialog
          onClose={() => setAsking(false)}
          onDone={(text) => {
            setAsking(false);
            setNotice({ tone: "ok", text });
            reload();
          }}
        />
      )}
    </AccessPage>
  );
}

/** What the page says while no part of the deployment runs the sync. */
export const NOTHING_RUNS_IT = "Nothing on this deployment runs the sync yet.";

/** Why Run now is off, or null when it may be asked. */
export function runNowOff(read: Read<DirectoryStatus> | null): string | null {
  if (!read) return "Reading the sync's status…";
  if (read.state === "unavailable") return unavailableText(read);
  if (read.state === "error") return read.message;
  if (!read.data.configured) return read.data.reason ?? "The directory sync is not configured.";
  if (!read.data.scheduled) return NOTHING_RUNS_IT;
  if (read.data.running) return "A round is running now; its result shows here when it ends.";
  return null;
}

const CREDENTIAL: Record<string, string> = {
  "google-workload-identity": "federated (Google workload identity)",
  secret: "client secret, held in the vault",
};

/**
 * Where each status value comes from. The directory sync reads these only from the deployment's environment (agentfactory/directory/
 * config.py), so the console shows them locked with their setting, never as something to edit here (addenda/sso-broker.md section 10).
 */
export const SOURCES = {
  schedule: "ENTRA_SYNC_MINUTES",
  credential: "ENTRA_SYNC_CREDENTIAL",
  tenant: "ENTRA_SYNC_TENANT_ID, else the sign-in's tenant",
  client: "ENTRA_SYNC_CLIENT_ID, else the sign-in's client",
} as const;

/** A note's lead: the words before its first bracket or colon ("the Graph stand-in only"); the rest is on hover. */
export function leadOf(text: string): string {
  const cut = text.search(/ \(|:/);
  return cut > 0 ? text.slice(0, cut) : text;
}

/** A value the deployment sets: locked, with its source on hover. */
export function DeploymentSet({ source }: { source: string }) {
  return (
    <span className="cursor-help text-[11.5px] text-faint underline decoration-dotted underline-offset-2" data-locked={source.split(",")[0]} title={`Setting: ${source}`}>
      Set by your deployment
    </span>
  );
}

export function StatusCard({ s }: { s: DirectoryStatus }) {
  return (
    <section className="flex flex-col gap-4 rounded-lg border border-line bg-surface px-5 py-4 elev-1" data-directory-status={s.configured ? "configured" : "not-configured"}>
      <div className="flex flex-wrap items-center gap-3">
        <Status tone={!s.configured ? "neutral" : !s.scheduled || s.stale ? "warn" : "ok"}>{!s.configured ? "Not configured" : !s.scheduled ? "Not running" : s.stale ? "Behind" : "In step"}</Status>
        {s.running && <Status tone="run">Running</Status>}
        {s.proven_against && (
          <span className="text-[11.5px] text-faint" title={`Proven against ${s.proven_against}`}>
            Proven against {leadOf(s.proven_against)}
          </span>
        )}
      </div>
      {!s.scheduled && (
        <p className="text-[12.5px] text-fg" data-not-running>
          {NOTHING_RUNS_IT} Turning someone off in Entra does not reach Saros through it: hold them out under Users and access.
        </p>
      )}
      {!s.configured && s.reason && (
        // The service's sentence names the deployment's settings: one short line on the page, the sentence a click away.
        <details className="text-[12.5px]" data-not-configured>
          <summary className="focusable cursor-pointer text-fg">
            Not set up on this deployment. <span className="text-dim underline decoration-dotted underline-offset-2">What to set</span>
          </summary>
          <p className="mt-1.5 max-w-[90ch] text-[12px] leading-[1.55] text-dim">{s.reason}</p>
        </details>
      )}
      {s.last_admin_kept && (
        <p className="text-[12.5px] text-warn" data-last-admin-kept>
          Entra shows the last platform admin leaving (<Mono className="text-[11.5px]">{s.last_admin_kept}</Mono>). Saros keeps them active until someone else can administer.
        </p>
      )}
      <div className="grid gap-x-8 sm:grid-cols-2">
        <div>
          {s.configured && (
            <Fact k="Credential">
              {s.credential ? CREDENTIAL[s.credential] : "—"} <DeploymentSet source={SOURCES.credential} />
            </Fact>
          )}
          {s.configured && (
            <Fact k="Tenant">
              {s.tenant_id ? <Mono className="text-[11.5px]">{s.tenant_id}</Mono> : "—"} <DeploymentSet source={SOURCES.tenant} />
            </Fact>
          )}
          {s.configured && (
            <Fact k="App ID">
              {s.client_id ? <Mono className="text-[11.5px]">{s.client_id}</Mono> : "—"} <DeploymentSet source={SOURCES.client} />
            </Fact>
          )}
          <Fact k="Schedule">
            {!s.scheduled ? (
              "Not running"
            ) : (
              <>
                {s.schedule_minutes === null ? "—" : s.schedule_minutes === 0 ? "off (Run now still works)" : `every ${s.schedule_minutes} minutes`} <DeploymentSet source={SOURCES.schedule} />
              </>
            )}
          </Fact>
        </div>
        <div>
          <Fact k="Next round">{!s.scheduled ? "None" : s.run_requested_at ? `asked for at ${whenText(s.run_requested_at)}` : s.next_due_at ? whenText(s.next_due_at) : "None due"}</Fact>
          <Fact k="Last success">{s.last_success_at ? whenText(s.last_success_at) : "Never"}</Fact>
        </div>
      </div>
      {s.last_run ? <LastRun r={s.last_run} /> : <p className="text-[12px] text-dim">No round has run yet.</p>}
    </section>
  );
}

const OUTCOME: Record<DirectoryRun["outcome"], { tone: "ok" | "err" | "run" | "warn"; label: string }> = {
  ok: { tone: "ok", label: "Succeeded" },
  failed: { tone: "err", label: "Failed" },
  running: { tone: "run", label: "Running" },
  stopped: { tone: "warn", label: "Stopped" },
};

/** The counts a round reports, in the order an administrator reads them. */
export function countsText(c: DirectoryRun["counts"]): string {
  return `${c.seen} seen · ${c.created} created · ${c.updated} updated · ${c.disabled} disabled · ${c.flagged} flagged`;
}

/** Who started the round. */
export function byText(r: DirectoryRun): string {
  return r.actor === "service" ? (r.trigger === "run_now" ? "Run now, by the service" : "the schedule") : `Run now, by ${r.actor.name || r.actor.user_id}`;
}

function LastRun({ r }: { r: DirectoryRun }) {
  const o = OUTCOME[r.outcome] ?? { tone: "warn" as const, label: r.outcome };
  return (
    <div className="flex flex-col gap-1.5 border-t border-line pt-3" data-last-run={r.outcome}>
      <span className="flex flex-wrap items-center gap-3 text-[12.5px]">
        <span className="font-medium text-fg">Last round</span>
        <Status tone={o.tone}>{o.label}</Status>
        <span className="text-dim">{whenText(r.finished_at ?? r.started_at)}</span>
        <span className="text-dim">{byText(r)}</span>
      </span>
      <span className="font-mono text-[11.5px] text-dim">{countsText(r.counts)}</span>
      {r.throttled_wait_s !== null && r.throttled_wait_s > 0 && (
        <span className="text-[12px] text-dim" data-throttled>Graph asked Saros to wait (429): {r.throttled_wait_s} s in all.</span>
      )}
      {r.reason && <span className="text-[12.5px] text-err">{r.reason}</span>}
    </div>
  );
}

/** Run now: asks for a round with the page's reason; the service's refusal (a round already running) is shown as it said it. */
export function RunNowDialog({ onClose, onDone }: { onClose: () => void; onDone: (text: string) => void }) {
  const { reason, used } = useReason();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const go = async () => {
    setBusy(true);
    setProblem("");
    const r = await runDirectoryNow(reason);
    setBusy(false);
    if (r.state === "ok") {
      used();
      onDone(`A round was asked for at ${whenText(r.data.run_requested_at)}. It runs in the background; its result shows here when it ends.`);
    } else setProblem(r.state === "unavailable" ? unavailableText(r) : r.message);
  };
  return (
    <DrillModal title="Run the directory sync now" subtitle="One round, read from Entra in the background." size="md" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4">
        <ReasonField />
        {problem && <Problem message={problem} />}
        <span className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" variant="solid" tone="ink" permission="iam" loading={busy} onClick={go}>
            Run now
          </Button>
        </span>
      </div>
    </DrillModal>
  );
}

/** Check connection (`POST /api/directory/check`): one line per check, with what to fix when it fails. */
export function CheckDialog({ onClose }: { onClose: () => void }) {
  const { read } = useRead(() => checkDirectory());
  return (
    <DrillModal title="Check the directory connection" subtitle="Settings, credential, Graph permission, clock." size="md" onClose={onClose}>
      <div className="flex flex-col gap-2 p-4">
        <Answered read={read} what="The check could not be run" compact>
          {(c) => <CheckLines lines={c.lines} />}
        </Answered>
      </div>
    </DrillModal>
  );
}

export function CheckLines({ lines }: { lines: CheckLine[] }) {
  return (
    <ul className="flex flex-col gap-2" data-check-lines>
      {lines.map((l) => (
        <li key={l.name} className="flex flex-col gap-0.5 text-[12.5px]" data-check={l.ok ? "ok" : "failed"}>
          <span className="flex items-center gap-2">
            <Status tone={l.ok ? "ok" : "err"}>{l.ok ? "OK" : "Failed"}</Status>
            <span className="font-medium text-fg">{l.name}</span>
          </span>
          <span className="text-dim">{l.said}</span>
          {!l.ok && l.fix && l.fix !== l.said && <span className="text-fg">Fix: {l.fix}</span>}
        </li>
      ))}
    </ul>
  );
}
