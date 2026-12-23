"use client";

import { useEffect, useState } from "react";
import { DrillModal } from "../drill";
import { PickOne } from "../pick/pick";
import { Part } from "../pick/wizard";
import { Button } from "../ui";
import { TermsPanel } from "../onboarding/terms";
import { RollbackButton } from "./rollback";
import { readVersions, type Version } from "@/lib/api/workload-ceremony";
import type { Read } from "@/lib/api/access-ui";
import { NOT_KEPT, fieldWords, firstPair, personText, policyDiff, versionChoices, versionsLine, viewOf, whenText } from "@/lib/workload-ceremony";

/**
 * A workload's approved versions (GET /api/workloads/register/{id}/versions), and Compare: two versions picked, their
 * policies field by field. A version approved before the register kept policies is said as such, never as "no change".
 */
export function VersionDiff({ id, name, tick }: { id: string; name: string; tick: number }) {
  const [rolled, setRolled] = useState(0);
  const [read, setRead] = useState<{ for: string; read: Read<Version[]> } | null>(null);
  const [open, setOpen] = useState(false);
  const key = `${id}:${tick}:${rolled}`;
  useEffect(() => {
    let live = true;
    void readVersions(id).then((r) => live && setRead({ for: key, read: r }));
    return () => {
      live = false;
    };
  }, [id, key]);
  const view = viewOf(read?.for === key ? read.read : null);
  const kept = view.kind === "ok" ? view.data.filter((v) => v.policy !== null).length : 0;
  return (
    <>
    <TermsPanel id={id} name={name} tick={tick + rolled} />
    <section className="flex flex-col gap-2" data-section="versions">
      <span className="flex flex-wrap items-center gap-2">
        <h3 className="m-0 grow text-[13px] font-semibold">Approved versions</h3>
        {kept >= 2 && (
          <Button size="sm" variant="solid" tone="neutral" onClick={() => setOpen(true)}>
            Compare two versions
          </Button>
        )}
        {view.kind === "ok" && view.data.length >= 2 && <RollbackButton id={id} name={name} onDone={() => setRolled((n) => n + 1)} />}
      </span>
      {view.kind === "reading" && <p className="m-0 text-[12.5px] text-faint">Reading its versions…</p>}
      {view.kind === "failed" && <p className="m-0 text-[12.5px] text-err">Its versions could not be read: {view.text}</p>}
      {view.kind === "ok" && <p className="m-0 text-[12.5px] text-dim">{versionsLine(view.data)}</p>}
      {view.kind === "ok" &&
        view.data.map((v) => (
          <div key={v.number} className="flex flex-wrap items-baseline gap-x-3 rounded-lg border border-line px-3 py-2 text-[12.5px]">
            <span className="font-medium text-fg">Version {v.number}</span>
            <span className="text-dim">{[whenText(v.approvedAt), personText(v.approvedBy)].filter(Boolean).join(" · ")}</span>
            {v.policy === null && <span className="text-[11.5px] text-warn">{NOT_KEPT}</span>}
          </div>
        ))}
      {open && view.kind === "ok" && <CompareDialog name={name} versions={view.data} onClose={() => setOpen(false)} />}
    </section>
    </>
  );
}

const Value = ({ v }: { v: string }) => (v === "Not set" ? <span className="font-sans text-faint">{v}</span> : v);

function CompareDialog({ name, versions, onClose }: { name: string; versions: Version[]; onClose: () => void }) {
  const first = firstPair(versions);
  const [from, setFrom] = useState(first.from);
  const [to, setTo] = useState(first.to);
  const options = versionChoices(versions);
  const a = versions.find((v) => String(v.number) === from) ?? null;
  const b = versions.find((v) => String(v.number) === to) ?? null;
  const diff = a && b && a !== b ? policyDiff(a, b) : null;
  return (
    <DrillModal title={`Compare versions of ${name}`} subtitle="The approved policies, field by field." size="lg" onClose={onClose}>
      <div className="flex flex-col gap-4 p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Part label="From">
            <PickOne label="From" options={options} value={from} onChange={setFrom} moreTitle="Choose a version" />
          </Part>
          <Part label="To">
            <PickOne label="To" options={options} value={to} onChange={setTo} moreTitle="Choose a version" />
          </Part>
        </div>
        {(!a || !b) && <p className="m-0 text-[12.5px] text-dim">Pick two versions.</p>}
        {a && b && a === b && <p className="m-0 text-[12.5px] text-dim">Pick two different versions.</p>}
        {diff?.kind === "not_comparable" && (
          <p className="m-0 text-[12.5px] text-warn">
            Version {diff.versions.join(" and ")}: {NOT_KEPT}
          </p>
        )}
        {diff?.kind === "same" && <p className="m-0 text-[12.5px] text-dim">The two policies are the same.</p>}
        {diff?.kind === "diff" && (
          <div className="af-scroll-x">
            <table className="w-full border-collapse text-left text-[12px]">
              <thead>
                <tr className="border-b border-line text-[11px] text-dim">
                  <th className="px-2 py-1.5 font-semibold">Field</th>
                  <th className="px-2 py-1.5 font-semibold">Version {a?.number}</th>
                  <th className="px-2 py-1.5 font-semibold">Version {b?.number}</th>
                </tr>
              </thead>
              <tbody>
                {diff.rows.map((r) => (
                  <tr key={r.path} className="border-b border-line align-top last:border-b-0">
                    <td className="px-2 py-1.5 text-fg" title={r.path}>{fieldWords(r.path)}</td>
                    <td className="px-2 py-1.5 font-mono text-[11.5px] break-all text-dim">{r.change === "added" ? <span className="font-sans text-faint">Not set</span> : <Value v={r.before} />}</td>
                    <td className="px-2 py-1.5 font-mono text-[11.5px] break-all text-fg">
                      {r.change === "removed" ? <span className="font-sans text-faint">Not set</span> : <Value v={r.after} />}
                      {r.added?.length ? <span className="block font-sans text-[11px] text-dim">Added: {r.added.join(", ")}</span> : null}
                      {r.removed?.length ? <span className="block font-sans text-[11px] text-dim">Removed: {r.removed.join(", ")}</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </DrillModal>
  );
}
