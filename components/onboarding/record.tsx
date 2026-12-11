"use client";

import { useState } from "react";
import Link from "next/link";
import { Mono, Status, TableScroll, Button } from "../ui";
import { CopyButton } from "../code";
import { DrillModal } from "../drill";
import { Field, Input } from "../forms";
import { EmptyState } from "../overlays";
import { Failure } from "../pending";
import { PageHeader } from "../section";
import { NavIcon } from "../nav-icons";
import { useResource, type Resource } from "@/lib/data/resource";
import { useSession } from "@/lib/use-session";
import { controlsPath, pageOf, recordPath, rotateKey, workloadControlsOf, type ControlInForce, type Rotated, type WorkloadControls, type WorkloadPage } from "@/lib/api/onboarding";
import { familyLabel } from "@/lib/api/security-ui";
import { utc } from "./logic";
import { RecordAction, RecordRows, Row } from "./register";

/**
 * A workload's own page (`/workloads/{id}`, console-ia.md section 3): its record from the register
 * (`GET /api/workloads/register/{id}`), with its digests, keys, approved versions and worker identities; the controls in
 * force for it and where each value comes from (`GET /api/controls/workload/{id}`, contracts/16 section 11.20); and key
 * rotation (`POST .../keys/rotate`, api/workloads.md section 4), the one way to a working key once the key shown at
 * submission is gone. When the service does not serve an address, one line says so; a workload the register does not
 * hold says that.
 */

const short = (d: string): string => (d ? `${d.slice(0, 19)}…` : "");
const th = "px-3 py-2 font-medium";

export function WorkloadRecordPage({ id }: { id: string }) {
  const record = useResource<WorkloadPage>(recordPath(id), pageOf);
  const controls = useResource<WorkloadControls>(record.data ? controlsPath(id) : null, (b) => workloadControlsOf(b, (f) => familyLabel(f)));
  const [rotating, setRotating] = useState(false);
  const w = record.data ?? null;
  const missing = record.status === "error" && record.error?.status === 404;

  return (
    <div className="mx-auto flex w-full max-w-[1100px] flex-col gap-4 px-5 py-7">
      <div className="flex flex-col gap-2">
        <Link href="/workloads" className="focusable flex w-fit items-center gap-1.5 rounded-sm text-[12px] font-medium text-dim hover:text-fg max-sm:min-h-8">
          <NavIcon name="chevron-right" size={12} className="rotate-180" />
          Workloads
        </Link>
        <PageHeader
          title={w?.name ?? id}
          action={
            <span className="flex flex-wrap items-center gap-2">
              {w && <RecordAction w={w} />}
              {w && w.kind !== "declared" && !w.retired && (
                <Button size="sm" variant="solid" tone="ink" permission="configure" onClick={() => setRotating(true)}>
                  Rotate key
                </Button>
              )}
              <Button size="sm" variant="solid" tone="neutral" onClick={record.reload}>
                Refresh
              </Button>
            </span>
          }
        >
          {w ? (
            <span className="flex flex-wrap items-center gap-2">
              <Mono className="text-[12px]">{w.id}</Mono>
              {w.line && <span>{w.line}</span>}
            </span>
          ) : null}
        </PageHeader>
      </div>
      {record.status === "loading" && <p className="text-[12px] text-faint">Reading the workload…</p>}
      {record.status === "unavailable" && (
        <p className="flex flex-wrap items-center gap-2 text-[12px] text-dim">
          <Status tone="neutral">record</Status>A workload&apos;s own page is not available on this service yet ({record.error?.text}).
        </p>
      )}
      {record.status === "error" && !missing && <Failure what="The workload could not be read" message={record.error?.text ?? ""} />}
      {missing && <EmptyState title="No such workload" detail={`There is no workload ${id}.`} />}
      {w && <RecordBody w={w} controls={controls} />}
      {rotating && w && <RotateDialog w={w} onClose={() => setRotating(false)} onDone={record.reload} />}
    </div>
  );
}

/** Everything the record page shows of a workload it has read: rows, digests, keys, versions, workers and controls. */
export function RecordBody({ w, controls }: { w: WorkloadPage; controls: Resource<WorkloadControls> }) {
  return (
    <>
      <section className="flex flex-col rounded-md border border-line bg-surface px-4 py-2">
        <RecordRows w={w} />
        <Row k="Policy digest">{w.policy_digest ? <Mono className="text-[11px]">{short(w.policy_digest)}</Mono> : <span className="text-faint">none</span>}</Row>
        <Row k="Approved digest">
          {w.approved_digest ? <Mono className="text-[11px]">{short(w.approved_digest)}</Mono> : <span className="text-faint">none approved</span>}
          {w.approved_digest && w.policy_digest && w.approved_digest !== w.policy_digest && <span className="text-warn"> · the policy changed since</span>}
        </Row>
        {w.runner && <Row k="Run by">{w.runner}</Row>}
      </section>
      <ControlsInForce controls={controls} />
      <section className="flex flex-col rounded-md border border-line bg-surface">
        <header className="border-b border-line bg-raise/55 px-3 py-1.5 text-[12px] font-semibold">Keys</header>
        {w.keys.length === 0 ? (
          <p className="px-3 py-2 text-[12px] text-faint">{w.kind === "declared" ? "A declared workload has no keys." : "It has no keys."}</p>
        ) : (
          <TableScroll>
            <table className="w-full text-left text-[12px]">
              <thead className="text-[11px] text-faint">
                <tr>
                  <th className={th}>Prefix</th>
                  <th className={th}>State</th>
                  <th className={th}>Created</th>
                  <th className={th}>Expires</th>
                  <th className={th}>Last used</th>
                  <th className={th}>Environment</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {w.keys.map((k) => (
                  <tr key={`${k.prefix}:${k.created_at}`}>
                    <td className="px-3 py-2">
                      <Mono className="text-[11px]">{k.prefix}…</Mono>
                    </td>
                    <td className="px-3 py-2">
                      <Status tone={k.state === "live" ? "ok" : k.state === "overlap" ? "warn" : "neutral"}>{k.state || "unknown"}</Status>
                    </td>
                    <td className="px-3 py-2 text-dim">{[utc(k.created_at), k.created_by].filter(Boolean).join(" · ")}</td>
                    <td className="px-3 py-2 text-dim">{utc(k.expires_at) || <span className="text-faint">never</span>}</td>
                    <td className="px-3 py-2 text-dim">{utc(k.last_used_at) || <span className="text-faint">not used</span>}</td>
                    <td className="px-3 py-2 text-faint">not verified</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </section>
      {w.issuers.length > 0 && (
        <section className="flex flex-col rounded-md border border-line bg-surface">
          <header className="border-b border-line bg-raise/55 px-3 py-1.5 text-[12px] font-semibold">Worker identities</header>
          <ul className="flex flex-col divide-y divide-line">
            {w.issuers.map((x) => (
              <li key={x.subject} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2 text-[12px]">
                <span className="font-medium text-fg">{x.label || "no label"}</span>
                <Mono className="text-[11px]">{x.subject}</Mono>
                <span className="text-dim">{x.environment && x.environment !== "any" ? `${x.environment}-risk environment` : "any environment"}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="flex flex-col rounded-md border border-line bg-surface">
        <header className="border-b border-line bg-raise/55 px-3 py-1.5 text-[12px] font-semibold">Approved versions</header>
        {w.versions.length === 0 ? (
          <p className="px-3 py-2 text-[12px] text-faint">No version is approved.</p>
        ) : (
          <ol className="flex flex-col divide-y divide-line">
            {w.versions.map((v) => (
              <li key={v.digest} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2 text-[12px]">
                <span className="w-[40px] font-medium text-fg">{v.number === null ? "" : `v${v.number}`}</span>
                <Mono className="text-[11px]">{short(v.digest)}</Mono>
                <span className="text-dim">{[v.approved_by && `by ${v.approved_by}`, utc(v.approved_at), v.basis.replace("_", " ")].filter(Boolean).join(" · ")}</span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </>
  );
}

/** The groups of the controls table, in the order the door answers them. */
const groupsOf = (c: WorkloadControls): [string, ControlInForce[]][] =>
  ([
    ["Screening", [...(c.mode ? [c.mode] : []), ...c.families]],
    ["Its policy", c.policy],
    ["Deployment controls", c.controls],
  ] as [string, ControlInForce[]][]).filter(([, rows]) => rows.length > 0);

/** The controls in force for the workload (refused_tool_result among them), read only, with where each value comes from. */
export function ControlsInForce({ controls }: { controls: Resource<WorkloadControls> }) {
  const groups = controls.data ? groupsOf(controls.data) : [];
  return (
    <section className="flex flex-col rounded-md border border-line bg-surface">
      <header className="flex items-center gap-2 border-b border-line bg-raise/55 px-3 py-1.5 text-[12px] font-semibold">
        Controls in force
        <span className="grow" />
        <span className="text-[11px] font-normal text-faint">read only; changed on Configuration › Controls or in its policy</span>
      </header>
      {controls.status === "loading" && <p className="px-3 py-2 text-[12px] text-faint">Reading the controls…</p>}
      {controls.status === "unavailable" && <p className="px-3 py-2 text-[12px] text-dim">Not available on this service yet ({controls.error?.text}).</p>}
      {controls.status === "error" && <Failure inline className="px-3 py-2" what="The controls could not be read" message={controls.error?.text ?? ""} />}
      {controls.data && groups.length === 0 && <p className="px-3 py-2 text-[12px] text-dim">The service names no control for this workload.</p>}
      {groups.length > 0 && (
        <TableScroll>
          <table className="w-full text-left text-[12px]">
            <thead className="text-[11px] text-faint">
              <tr>
                <th className={th}>Control</th>
                <th className={th}>Value</th>
                <th className={th}>From</th>
              </tr>
            </thead>
            {groups.map(([group, rows]) => (
              <tbody key={group} className="divide-y divide-line border-t border-line" data-group={group}>
                <tr>
                  <th scope="rowgroup" colSpan={3} className="bg-raise/35 px-3 py-1 text-[11px] font-semibold text-dim">
                    {group}
                  </th>
                </tr>
                {rows.map((c) => (
                  <tr key={c.key} data-control={c.key}>
                    <td className="px-3 py-2 text-fg">
                      {c.label} <Mono className="text-[10.5px] text-faint">{c.key}</Mono>
                    </td>
                    <td className="px-3 py-2">
                      <Mono className="text-[11px] break-all">{c.value || "unset"}</Mono>
                    </td>
                    <td className="px-3 py-2 text-dim">{c.source || "not said"}</td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </TableScroll>
      )}
    </section>
  );
}

/** Rotate the workload's key: a new key, shown once, and the overlap during which the old keys keep working. */
export function RotateDialog({ w, onClose, onDone }: { w: WorkloadPage; onClose: () => void; onDone: () => void }) {
  const { can, loaded } = useSession();
  const [hours, setHours] = useState("24");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [made, setMade] = useState<Rotated | null>(null);
  const n = /^\d+$/.test(hours.trim()) ? Number(hours.trim()) : Number.NaN;
  const bad = !(n >= 0 && n <= 168) ? "Whole hours from 0 to 168." : "";
  const go = async () => {
    setBusy(true);
    setError("");
    try {
      setMade(await rotateKey(w.id, n));
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <DrillModal title={`Rotate the key of ${w.name}`} size="md" onClose={() => !busy && onClose()}>
      <RotateBody made={made} hours={hours} onHours={setHours} bad={bad} error={error} busy={busy} mayRotate={loaded && can("configure")} onRotate={() => void go()} />
    </DrillModal>
  );
}

/** The rotation dialog's body: before, the overlap and the one action; after, the new key once and when the old ones stop. */
export function RotateBody({ made, hours, onHours, bad, error, busy, mayRotate, onRotate }: { made: Rotated | null; hours: string; onHours: (v: string) => void; bad: string; error: string; busy: boolean; mayRotate: boolean; onRotate: () => void }) {
  if (made) {
    return (
      <div className="flex flex-col gap-3 p-4">
        <section className="flex flex-wrap items-center gap-3 rounded-md border border-line bg-surface px-3 py-2.5">
          <Status tone="neutral">new key</Status>
          <Mono className="break-all text-[11.5px] text-fg">{made.key}</Mono>
          <CopyButton text={made.key} />
          <span className="basis-full text-[11.5px] text-dim">Shown once; closing this loses it. {made.overlapUntil ? `The keys it replaces work until ${utc(made.overlapUntil)}.` : "No other key was live."}</span>
        </section>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3 p-4">
      <Field label="Old keys keep working for (hours)" htmlFor="ob-overlap" hint="0 to 168; both keys work until then, so callers can switch." error={bad || undefined}>
        <Input id="ob-overlap" value={hours} onChange={onHours} mono disabled={!mayRotate} />
      </Field>
      {!mayRotate && <p className="text-[12px] text-faint">Rotating needs the configure permission.</p>}
      {error && (
        <p className="text-[12px] text-err" role="alert">
          {error}
        </p>
      )}
      <span className="flex justify-end">
        <Button size="sm" variant="solid" tone="ink" permission="configure" loading={busy} disabled={Boolean(bad)} onClick={onRotate}>
          Rotate key
        </Button>
      </span>
    </div>
  );
}
