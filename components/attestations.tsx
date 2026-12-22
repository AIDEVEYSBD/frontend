"use client";
import { Failure } from "./pending";
import { Named } from "./named";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Button, Status, Tag } from "./ui";
import { Banner } from "./overlays";
import { Field, Textarea } from "./forms";
import { Pick } from "./select";
import { DigestChip } from "./digest-chip";
import { SpecDiffView } from "./versions";
import { Figures, Section } from "./section";
import { GroupHeader } from "./page-tabs";
import { WorkloadStandingsView } from "./attestations-workloads";
import { DrillModal } from "./drill";
import { attestHref } from "@/lib/api/l5";
import { readWorkloadStandings, type WorkloadStandings } from "@/lib/api/workload-ceremony";
import { soon } from "@/lib/soon";
import { useSession } from "@/lib/use-session";
import type { AgentSummary } from "@/lib/api/l2";
import { AgentsNote } from "./access/agent-pick";
import { attestAgent, listAttestations, listStandings, type Attestation, type AttestationList, type Standing, type Standings } from "@/lib/api/l9";
import { attestationLine, deployedNote, diffLine, dueLine, mayAttest, ownerLine, standingState } from "@/lib/attestations";
import { whenText } from "@/lib/lifecycle";
import { isPlatformAdmin } from "@/lib/permissions";
import { diffSections, type VersionView } from "@/lib/versions";
import { readAgents, readVersions, type Read } from "@/lib/api/access-ui";
import { ReadNote } from "./access/parts";

/**
 * Owner attestations (phase 8). An agent's owner says, on the record, that it
 * still does what was approved. Each attestation names the version and carries
 * what changed in the definition since the last one, so the owner reads a diff
 * rather than a blank form. Deployed agents fall due on the period the
 * deployment sets (ATTESTATION_PERIOD_DAYS, 90 days unless set otherwise); an
 * L5 tier requires one within 30 days before a production deploy. Overdue ones
 * are listed first. Only the owner or a platform admin attests. The doors are
 * lib/api/l9.ts, the words lib/attestations.ts. The agents and applications on the register come first
 * (attestations-workloads.tsx): each is attested on its own record. The saved agents' half shows only where there are any.
 */

const standingHref = (agent: string) => `/attestations?agent=${encodeURIComponent(agent)}`;

/** A left click with no modifier: the only click a drill-down takes over; any other opens the link as a link. */
const plainClick = (e: React.MouseEvent) => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

/** Every deployed agent's standing. A plain click on an agent opens its attestations over the page (`onOpen`). */
export function StandingsTable({ rows, selected, onOpen }: { rows: Standing[]; selected?: string | null; onOpen?: (agent: string) => void }) {
  if (!rows.length) return <p className="text-[12px] text-faint">No agent is deployed. Choose any saved agent below to attest it.</p>;
  return (
    // Below 640px each agent is a card of "label: value" lines (app/globals.css af-stack); wider, the agent column stays in view while the rest scrolls.
    <div className="af-list af-list-tall af-stack af-sticky-first overflow-x-auto rounded-md border border-line">
      <table className="w-full border-collapse text-[11.5px] sm:min-w-[680px]">
        <thead>
          <tr className="border-b border-line bg-raise/40 text-left text-[10.5px] whitespace-nowrap text-faint">
            <th className="px-3 py-1.5 font-medium">Agent</th>
            <th className="px-3 py-1.5 font-medium">Standing</th>
            <th className="px-3 py-1.5 font-medium">Owner</th>
            <th className="px-3 py-1.5 font-medium">Last attested</th>
            <th className="px-3 py-1.5 font-medium">Due</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const s = standingState(r);
            return (
              <tr key={r.agent} className={`border-b border-line align-top last:border-0 ${selected === r.agent ? "bg-raise/50" : ""}`}>
                <td data-label="" className="px-3 py-1.5">
                  <Link
                    href={standingHref(r.agent)}
                    prefetch={onOpen ? false : undefined}
                    onClick={(e) => {
                      if (!onOpen || !plainClick(e)) return;
                      e.preventDefault();
                      onOpen(r.agent);
                    }}
                    className="focusable rounded-sm font-medium text-fg hover:underline"
                  >
                    <Named id={r.agent} />
                  </Link>
                  {r.deployed && <span className="block text-[10.5px] text-faint">production runs version&nbsp;{r.deployed.version ?? "?"}</span>}
                </td>
                <td data-label="Standing" className="px-3 py-1.5">
                  <Status tone={s.tone}>{s.label}</Status>
                </td>
                <td data-label="Owner" className="px-3 py-1.5 text-dim">{r.owner.owner || "none on record"}</td>
                <td data-label="Last attested" className="px-3 py-1.5 text-dim">{r.last ? <LastAttested a={r.last} /> : "never"}</td>
                <td data-label="Due" className="px-3 py-1.5 text-faint xl:whitespace-nowrap">
                  {whenText(r.due_at) || "not yet"} · every {r.period_days} d
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The last attestation in a standing's row; a click opens it. */
function LastAttested({ a }: { a: Attestation }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="focusable cursor-pointer rounded-sm text-left text-dim hover:text-fg hover:underline">
        {attestationLine(a)}
      </button>
      {open && <AttestationModal a={a} onClose={() => setOpen(false)} />}
    </>
  );
}

/** One attestation with what changed since the last. Presentational. */
export function AttestationRow({ a }: { a: Attestation }) {
  const note = deployedNote(a);
  const sections = useMemo(() => (a.diff ? diffSections(a.diff) : []), [a.diff]);
  return (
    <li className="flex flex-col gap-1.5 border-b border-line px-3 py-2.5 last:border-b-0">
      <span className="flex flex-wrap items-center gap-2">
        <span className="text-[12px] font-semibold text-fg">{attestationLine(a)}</span>
        <DigestChip digest={a.digest} label="Attested digest" />
        {note && <Tag tone={note.tone}>{note.text}</Tag>}
      </span>
      <p className="text-[12px] leading-[1.55] text-dim">{a.statement}</p>
      <p className="text-[11px] text-faint">{diffLine(a)}</p>
      {a.diff && !a.diff.same && (
        <div className="overflow-hidden rounded-md border border-line">
          <SpecDiffView fromLabel={`Version ${a.diff.from.version ?? "?"}`} toLabel={`Version ${a.diff.to.version ?? "?"}`} shown={{ diff: a.diff, error: "" }} sections={sections} />
        </div>
      )}
    </li>
  );
}

/** One attestation over the page: the statement, the digest attested and what changed in the definition since the one before. */
function AttestationModal({ a, onClose }: { a: Attestation; onClose: () => void }) {
  return (
    <DrillModal title={`${a.agent} · ${a.version !== null ? `version ${a.version}` : "attestation"}`} size="lg" onClose={onClose}>
      <ul className="flex flex-col py-1">
        <AttestationRow a={a} />
      </ul>
    </DrillModal>
  );
}

/** An attestation's line in an agent's record; a click opens it whole. */
function AttestationLine({ a }: { a: Attestation }) {
  const [open, setOpen] = useState(false);
  const note = deployedNote(a);
  return (
    <li className="border-b border-line last:border-b-0">
      <button type="button" onClick={() => setOpen(true)} className="focusable flex w-full cursor-pointer flex-col gap-0.5 px-3 py-2 text-left hover:bg-raise/40">
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-[12px] font-semibold text-fg">{attestationLine(a)}</span>
          {note && <Tag tone={note.tone}>{note.text}</Tag>}
        </span>
        <span className="line-clamp-1 text-[11.5px] text-dim">{a.statement}</span>
        <span className="text-[11px] text-faint">{diffLine(a).replace(/:$/, ".")}</span>
      </button>
      {open && <AttestationModal a={a} onClose={() => setOpen(false)} />}
    </li>
  );
}

function versionChoices(versions: VersionView[]): { value: string; label: string }[] {
  return [...versions].reverse().map((v) => ({ value: v.digest, label: `Version ${v.version}${v.deployed ? " (production)" : ""}` }));
}

/** The owner's word, as a dialog: a statement about one version. */
function AttestDialog({ agent, list, onClose, onDone }: { agent: string; list: AttestationList; onClose: () => void; onDone: (a: Attestation) => void }) {
  const { session } = useSession();
  /** The agent's versions to attest; the router's 404 (I-05 unmounts `agents.py`) reads as not available, Attest stays off. */
  const [versionsRead, setVersionsRead] = useState<Read<VersionView[]> | null>(null);
  const versions = useMemo(() => (versionsRead?.state === "ok" ? versionsRead.data : []), [versionsRead]);
  const [digest, setDigest] = useState("");
  const [statement, setStatement] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let stop = false;
    readVersions(agent).then((r) => !stop && setVersionsRead(r));
    return () => {
      stop = true;
    };
  }, [agent]);
  const choices = versionChoices(versions);
  const chosen = digest || versions.find((v) => v.deployed)?.digest || choices[0]?.value || "";
  // The platform lets a platform admin attest for the owner; the shared helper knows that role under an older name.
  const owner = mayAttest(session, list.owner);
  const may = owner.may || isPlatformAdmin(session?.appRoles);
  const why = owner.why;
  const attest = async () => {
    setBusy(true);
    setError("");
    try {
      const a = await attestAgent(agent, { statement: statement.trim(), digest: chosen });
      setStatement("");
      onDone(a);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <DrillModal title={`Attest ${agent}`} subtitle={`Owner: ${ownerLine(list.owner)}`} size="md" onClose={onClose}>
      <div className="flex flex-col gap-3 p-4">
        <Field label="Version">
          <Pick value={chosen} onChange={setDigest} options={choices} disabled={!choices.length} />
        </Field>
        <ReadNote read={versionsRead} />
        <Field label="Statement" hint="what you are attesting to; it stays on the record">
          <Textarea rows={3} value={statement} onChange={setStatement} disabled={!may} placeholder="It still does what was approved" />
        </Field>
        <span className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="solid" tone="ink" permission="deploy" disabled={!may || !chosen || !statement.trim()} loading={busy} onClick={attest}>
            Attest
          </Button>
          {!may && <span className="text-[11px] text-faint">{why}.</span>}
          {error && <span className="text-[11.5px] text-err">{error}</span>}
        </span>
      </div>
    </DrillModal>
  );
}

/** One agent's attestations, drawn in a modal: the record, what is due, and Attest. */
function AgentAttestations({ agent, onChanged }: { agent: string; onChanged: () => void }) {
  const { session } = useSession();
  const [list, setList] = useState<AttestationList | null>(null);
  const [error, setError] = useState("");
  const [attesting, setAttesting] = useState(false);
  const load = useCallback(() => {
    listAttestations(agent)
      .then((l) => {
        setList(l);
        setError("");
      })
      .catch((e) => setError((e as Error).message));
  }, [agent]);
  useEffect(() => soon(load), [load]);
  // The same rule the dialog applies, said before it is opened.
  const owner = list ? mayAttest(session, list.owner) : null;
  const may = Boolean(owner && (owner.may || isPlatformAdmin(session?.appRoles)));
  return (
    <div className="flex flex-col gap-3 p-4">
      {error && <Failure what="This agent's attestations could not be read" message={error} />}
      {!list && !error && <p className="text-[12px] text-faint">Reading…</p>}
      {list && (
        <>
          <span className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[11.5px] text-dim">
            <span>Owner: {ownerLine(list.owner)}</span>
            <span className={list.overdue ? "text-err" : ""}>{dueLine(list)}</span>
            <span className="text-faint">{list.count} on record</span>
            <span className="grow" />
            <Button size="sm" variant="solid" tone="ink" permission="deploy" disabled={!may} onClick={() => setAttesting(true)}>
              Attest
            </Button>
          </span>
          {!may && owner && <span className="text-[11px] text-faint">{owner.why}.</span>}
          {list.attestations.length ? (
            <ul className="flex flex-col overflow-hidden rounded-md border border-line">
              {list.attestations.map((a) => (
                <AttestationLine key={a.id} a={a} />
              ))}
            </ul>
          ) : (
            <p className="text-[12px] text-faint">Nobody has attested this agent yet.</p>
          )}
          {attesting && (
            <AttestDialog
              agent={agent}
              list={list}
              onClose={() => setAttesting(false)}
              onDone={() => {
                setAttesting(false);
                load();
                onChanged();
              }}
            />
          )}
        </>
      )}
    </div>
  );
}

function AttestationsPage() {
  const params = useSearchParams();
  const router = useRouter();
  // An address that names an agent (another page's "Attestations" button) opens its record over this page.
  const deep = params.get("agent");
  // One that names a registered workload goes on to its record, where its owner attests.
  const workload = params.get("workload");
  useEffect(() => {
    if (workload) router.replace(attestHref(workload));
  }, [workload, router]);
  const [registered, setRegistered] = useState<Read<WorkloadStandings> | null>(null);
  useEffect(() => {
    let stop = false;
    void readWorkloadStandings().then((r) => !stop && setRegistered(r));
    return () => {
      stop = true;
    };
  }, []);
  const [picked, setPicked] = useState("");
  const agent = picked || deep || "";
  const closeAgent = () => {
    setPicked("");
    if (deep) router.replace("/attestations", { scroll: false });
  };
  const [standings, setStandings] = useState<Standings | null>(null);
  /** The saved agents; a failure (or the router's 404 once I-05 unmounts `agents.py`) is said under the pick, never an empty list. */
  const [agentsRead, setAgentsRead] = useState<Read<AgentSummary[]> | null>(null);
  const agents = agentsRead?.state === "ok" ? agentsRead.data : [];
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(() => {
    listStandings()
      .then((s) => {
        setStandings(s);
        setError("");
      })
      .catch((e) => setError((e as Error).message));
  }, []);
  useEffect(() => soon(load), [load]);
  useEffect(() => {
    let stop = false;
    readAgents().then((r) => !stop && setAgentsRead(r));
    return () => {
      stop = true;
    };
  }, []);
  const rows = (standings?.agents ?? []).filter((r) => !overdueOnly || r.overdue);
  const never = (standings?.agents ?? []).filter((r) => !r.last).length;
  // The attestations door did not answer: the failure is shown once above, and every figure and table says it was not read.
  const quietDown = Boolean(error) && !standings;
  /** Saved agents, or a read of them that failed: the half below is drawn. With none, the register's table is the page. */
  const native = quietDown || Boolean(standings?.count) || agents.length > 0;
  const standing = standings?.agents.find((r) => r.agent === agent);
  return (
    <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-4 px-5 py-7">
      <GroupHeader group="assurance" tab="attestations">
        Owners confirm on a schedule that agents still do what was approved.
      </GroupHeader>
      {error && (
        <Banner tone="err" title="Could not read the attestations">
          {error}
        </Banner>
      )}
      <WorkloadStandingsView read={registered} overdueOnly={overdueOnly} onOverdueOnly={setOverdueOnly} />
      {native && (
      <>
      {quietDown && <Figures items={["Deployed agents", "Overdue", "Never attested"].map((k) => ({ k, v: <span className="flex h-[15px] items-center text-[12px] font-normal text-faint">Not read</span> }))} />}
      {standings && (
        <Figures
          items={[
            { k: "Deployed agents", v: standings.count },
            { k: "Overdue", v: standings.overdue },
            { k: "Never attested", v: never },
          ]}
        />
      )}
      <Section
        title="Agents built here"
        hue="approvals"
        meta="every deployed one, overdue first"
      >
        {standings ? (
          <StandingsTable rows={[...rows].sort((a, b) => Number(b.overdue) - Number(a.overdue))} selected={agent || null} onOpen={setPicked} />
        ) : quietDown ? (
          <>
            <p className="text-[12px] text-faint">Not read.</p>
          </>
        ) : (
          <p className="text-[12px] text-faint">Reading…</p>
        )}
      </Section>
      <Section title="Any agent" hue="approvals" meta="any saved agent, deployed or not">
        <div className="w-full max-w-sm">
          <Field label="Agent">
            <Pick value={agent} onChange={setPicked} disabled={agentsRead?.state === "unavailable"} options={[{ value: "", label: "Choose an agent" }, ...agents.map((a) => ({ value: a.id, label: a.name }))]} />
          </Field>
          <AgentsNote read={agentsRead} />
        </div>
      </Section>
      </>
      )}
      {agent && (
        <DrillModal key={agent} title={agents.find((a) => a.id === agent)?.name ?? agent} subtitle={standing ? [standingState(standing).label, standing.deployed ? `production runs version ${standing.deployed.version ?? "?"}` : ""].filter(Boolean).join(" · ") : "Owner attestations"} size="lg" onClose={closeAgent}>
          <AgentAttestations agent={agent} onChanged={load} />
        </DrillModal>
      )}
    </div>
  );
}

export function AttestationsView() {
  return (
    <Suspense>
      <AttestationsPage />
    </Suspense>
  );
}
