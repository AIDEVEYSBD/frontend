"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Mono, Status, TableScroll, Button } from "../ui";
import { EmptyState } from "../overlays";
import { Failure } from "../pending";
import { PageHeader } from "../section";
import { NavIcon } from "../nav-icons";
import { NotServed, readWorkload, type WorkloadPage } from "@/lib/api/onboarding";
import { utc } from "./logic";
import { RecordAction, RecordRows, Row } from "./register";

/**
 * A workload's own page (`/workloads/{id}`, console-ia.md section 3): its record from the register
 * (`GET /api/workloads/register/{id}`), with its digests, keys and approved versions. When the service does not serve
 * the register, one line says so; a workload the register does not hold says that.
 */

type Read = { state: "loading" } | { state: "ok"; w: WorkloadPage } | { state: "none" } | { state: "off"; why: string } | { state: "error"; message: string };

const short = (d: string): string => (d ? `${d.slice(0, 19)}…` : "");
const th = "px-3 py-2 font-medium";

export function WorkloadRecordPage({ id }: { id: string }) {
  const [read, setRead] = useState<Read>({ state: "loading" });
  const load = useCallback(() => {
    readWorkload(id)
      .then((w) => setRead(w ? { state: "ok", w } : { state: "none" }))
      .catch((e: Error) => setRead(e instanceof NotServed ? { state: "off", why: e.message } : { state: "error", message: e.message }));
  }, [id]);
  useEffect(load, [load]);
  const w = read.state === "ok" ? read.w : null;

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
              <Button size="sm" variant="solid" tone="neutral" onClick={load}>
                Refresh
              </Button>
            </span>
          }
        >
          {w ? w.line || <Mono className="text-[12px]">{w.id}</Mono> : null}
        </PageHeader>
      </div>
      {read.state === "loading" && <p className="text-[12px] text-faint">Reading the workload…</p>}
      {read.state === "off" && (
        <p className="flex flex-wrap items-center gap-2 text-[12px] text-dim">
          <Status tone="neutral">record</Status>A workload&apos;s own page is {read.why}.
        </p>
      )}
      {read.state === "error" && <Failure what="The workload could not be read" message={read.message} />}
      {read.state === "none" && <EmptyState title="No such workload" detail={`The register holds nothing called "${id}".`} />}
      {w && (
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
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableScroll>
            )}
          </section>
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
      )}
    </div>
  );
}
