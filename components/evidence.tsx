"use client";

import { FailureOrUnserved, failureText } from "./observability-shared";
import { Named } from "./named";
import { nameOf } from "@/lib/names";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Button, Mono, Status, TableScroll, Tag } from "./ui";
import { Banner } from "./overlays";
import { Field, Input } from "./forms";
import { Pick } from "./select";
import { ControlMark, ControlRef } from "./control-ref";
import { DigestChip } from "./digest-chip";
import { Section } from "./section";
import { GroupHeader } from "./page-tabs";
import { ChainStatus } from "./chain";
import { DrillLink, DrillModal } from "./drill";
import { soon } from "@/lib/soon";
import { stillChecking } from "@/lib/use-again";
import { useAgainWhenChecked } from "./screener-health";
import { AgentPick } from "./access/agent-pick";
import { getControls, saveFile, type CatalogueControl, type ControlsCatalogue } from "@/lib/api/l9";
import { downloadEvidence, listFrameworks, type FrameworkInfo } from "@/lib/api/assurance";
import { basisLabel, citedChain, gateOutcome, NOT_IN_FORMAT, packMoreOf, packSummary, readPack, type ShownPack } from "@/lib/evidence-pack";
import { controlPackHref, placeAsked } from "@/lib/evidence";
import { EMPTY_PACK_FORM, decisionLine, noFiringLine, packLine, packProblem, packQuery, periodLine, stampLine, type PackForm } from "@/lib/assurance-words";
import { whenText } from "@/lib/lifecycle";
import { WithheldLine } from "./access/withheld";
import { NONE_YOU_CAN_SEE } from "./shell/states";

/**
 * Evidence packs: what an assessor asks for. For a control or a framework's
 * controls, over a period, optionally for one agent: the firings, the signed
 * decisions on its gates (each digest checked again, each checked against the
 * chain), the gates an agent or app opened outside a run, every approval and
 * refusal of an agent's or app's policy, the definitions the cited runs ran and each control's enforcement as
 * read now, the identities that acted, and the chain of every run cited. The
 * pack reads here as JSON and downloads as a zip with a manifest and a SHA-256
 * per file; each cited run's journal is inside as stored, with every field its
 * hash covers, so a verifier can recompute the chain from the zip alone. A pack
 * is read on request, never polled. The doors are lib/api/assurance.ts.
 */

/**
 * A pack's table. It scrolls inside its card, never the page; below 1024px each row is a card of "label: value" lines
 * (TableScroll labels the cells from `head`), as the rows are long text an assessor reads whole, so the minimum width
 * holds only from 1024px up.
 */
function Rows({ head, children, min = 720 }: { head: string[]; children: React.ReactNode; min?: number }) {
  return (
    <TableScroll stack="md" className="af-list rounded-md border border-line">
      <table className="w-full border-collapse text-[11.5px] lg:min-w-(--rows-min)" style={{ "--rows-min": `${min}px` } as React.CSSProperties}>
        <thead>
          <tr className="border-b border-line bg-raise/40 text-left text-[10.5px] text-faint">
            {head.map((h) => (
              <th key={h} className="px-3 py-1.5 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </TableScroll>
  );
}

/** A recorded word as a label: its first letter capital ("pending" reads "Pending"). */
const cap = (s: string): string => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** A run, by id: a plain click opens its card over the page. With `entry`, its page opens on that journal entry, marked. */
const Run = ({ run, entry }: { run: string; entry?: string }) => (
  <span title={entry ? `${run}, at entry ${entry}` : run}>
    <DrillLink href={`/runs?id=${encodeURIComponent(run)}${entry ? `&entry=${encodeURIComponent(entry)}` : ""}`} className="focusable rounded-sm font-mono text-[10.5px] text-dim hover:underline">
      {run}
    </DrillLink>
  </span>
);

/** The pack as an assessor reads it. Presentational. */
export function EvidencePackView({ pack, withheld = false, scoped = false }: { pack: ShownPack; /** Firings' detail or gate notes were withheld (no replay.read): said once. */ withheld?: boolean; /** The pack was cut to the reader's scopes: an empty list reads "None you can see." */ scoped?: boolean }) {
  const p = pack;
  const chain = citedChain(p);
  // A pack read by the shared mapper alone says no more than a pack of format 1.
  const more = p.more ?? packMoreOf({ policy: { versions: p.policy.versions } });
  const ran = more.ran;
  const notBuilt = Object.entries(p.not_built);
  return (
    <div className="flex flex-col gap-4">
      <p className="text-[11px] text-faint">
        {p.more ? packSummary(p.counts, p.more) : packLine(p)} · {periodLine(p.pack)}
        {p.pack.agent ? ` · ${nameOf(p.pack.agent)}` : ""} · built by {p.pack.generated_by}
      </p>
      {withheld && <WithheldLine />}
      {p.pack.framework && !p.controls.length && (
        <Banner tone="warn" title={`No control is mapped to ${p.pack.framework}`} />
      )}
      <Banner tone={chain.tone} title={chain.title}>
        {chain.line || p.chain.broken.length ? (
          <>
            {chain.line}
            {p.chain.broken.map((b) => (
              <span key={b.run} className="mt-1 block font-mono text-[10.5px] break-words">
                {b.run}: {b.reason}
              </span>
            ))}
          </>
        ) : undefined}
      </Banner>
      {p.more?.empty && <Banner title={`${cap(p.more.empty_says || "no records in this period")}.`}>Approvals and policy changes are listed whatever the control.</Banner>}
      {p.truncated && (
        <Banner tone="warn" title="This pack lists only the first firings">
          Narrow the period or name an agent to list the rest.
        </Banner>
      )}

      {p.controls.length > 0 && (
        <Section title="Controls" hue="control" meta={`${p.controls.length} in the pack`}>
          <ul className="flex flex-col gap-2">
            {p.controls.map((c) => {
              const enforced = p.policy.platform.find((x) => x.control === c.id);
              return (
                <li key={c.id} className="flex flex-col gap-0.5">
                  <span className="flex flex-wrap items-center gap-2">
                    <ControlRef control={c.id} />
                    <span className="text-[12px] font-semibold text-fg">{c.title}</span>
                    {enforced && (
                      <span className="inline-flex">
                        <Tag tone={enforced.state === "enforced" ? "ok" : enforced.state === "partly" ? "warn" : !enforced.state || enforced.state === "unknown" ? "neutral" : "err"}>{enforced.state ? cap(enforced.state.replace("_", " ")) : "Enforcement unknown"}</Tag>
                      </span>
                    )}
                  </span>
                  <span className="text-[11.5px] leading-[1.5] text-dim">{c.statement}</span>
                  {enforced?.childSafety && <span className={`text-[11.5px] leading-[1.5] ${enforced.childSafety.checked ? "text-dim" : "text-warn"}`} data-child-safety>{enforced.childSafety.said}</span>}
                  {enforced && enforced.state !== "enforced" && enforced.why && (
                    <details className="text-[11px] leading-[1.5] text-faint">
                      <summary className="focusable w-fit cursor-pointer rounded-sm">Why</summary>
                      <span className="break-words">{enforced.why}</span>
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
          {p.policy.platform_as_of && <p className="text-[10.5px] text-faint">Enforcement is {p.policy.platform_as_of}.</p>}
        </Section>
      )}

      <Section title="Firings" hue="control" meta={Object.entries(p.counts.by_key).map(([k, n]) => `${k} ${n}`).join(" · ") || "None"}>
        {p.firings.length ? (
          <Rows head={["When", "Run", "Control", "What", "Detail"]}>
            {p.firings.map((f, i) => (
              <tr key={`${f.entry || `${f.at}:${i}`}:${f.key}`} className="border-b border-line align-top last:border-0">
                <td className="px-3 py-1.5 whitespace-nowrap text-faint">{whenText(f.at)}</td>
                <td data-label="" className="px-3 py-1.5">
                  <span className="block text-fg"><Named id={f.agent} /></span>
                  {f.run ? <Run run={f.run} entry={f.entry} /> : <span className="text-[10.5px] text-faint">outside a run</span>}
                  {!f.entry && <span className="block text-[10.5px] text-faint">not on the chain</span>}
                </td>
                <td className="px-3 py-1.5">
                  <span className="flex flex-wrap gap-1">{f.control_ids.length ? f.control_ids.map((c) => <ControlRef key={c} control={c} />) : <ControlMark control={f.key} />}</span>
                </td>
                <td className="px-3 py-1.5 text-fg">
                  {f.title}
                  <span className="block font-mono text-[10px] text-ghost">
                    {f.kind}
                    {f.node ? ` · ${f.node}` : ""}
                  </span>
                </td>
                <td className="px-3 lg:max-w-[420px] py-1.5 leading-[1.5] break-words text-dim">{f.detail}</td>
              </tr>
            ))}
          </Rows>
        ) : (
          <p className="text-[12px] text-faint">{scoped ? NONE_YOU_CAN_SEE : noFiringLine(p)}</p>
        )}
      </Section>

      <Section title="Gate decisions" hue="approvals" meta="gates of these controls answered in the period">
        {p.decisions.length ? (
          <Rows head={["Run", "Decision", "Controls", "Record"]}>
            {p.decisions.map((d) => (
              <tr key={`${d.run}:${d.entry || d.digest}:${d.record}`} className="border-b border-line align-top last:border-0">
                <td data-label="" className="px-3 py-1.5">
                  <span className="block text-fg"><Named id={d.agent} /></span>
                  <Run run={d.run} entry={d.entry || d.gate} />
                </td>
                <td className="px-3 lg:max-w-[420px] py-1.5 leading-[1.5] text-dim">{decisionLine(d)}</td>
                <td className="px-3 py-1.5">
                  <span className="flex flex-wrap gap-1">{d.control_ids.length ? d.control_ids.map((c) => <ControlRef key={c} control={c} />) : d.controls.map((c) => <Tag key={c}>{c}</Tag>)}</span>
                </td>
                <td className="px-3 py-1.5">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <Tag tone={d.chained && d.checked ? "neutral" : "err"}>{!d.chained ? "Not on the chain" : d.checked ? "On the chain" : "Chain broken"}</Tag>
                    {d.record === "missing" ? (
                      <Tag tone="err">Copy missing</Tag>
                    ) : d.disagrees.length > 0 ? (
                      <Tag tone="err">Copy differs</Tag>
                    ) : (
                      d.chained && <Tag tone={d.digest_holds ? "neutral" : "err"}>{d.digest_holds ? "Digest matches" : "Digest does not match"}</Tag>
                    )}
                    {d.digest && <DigestChip digest={d.digest} label="Digest of the run's own copy" />}
                  </span>
                  <span className={`mt-0.5 block text-[10.5px] ${d.chained && d.checked && !d.disagrees.length && d.record !== "missing" ? "text-ghost" : "text-err"}`}>{stampLine(d)}</span>
                </td>
              </tr>
            ))}
          </Rows>
        ) : (
          <p className="text-[12px] text-faint">{scoped ? NONE_YOU_CAN_SEE : "No gate of these controls was answered in the period."}</p>
        )}
      </Section>

      {more.requests && more.requests.rows.length > 0 && (
        <Section title="Gates outside a run" hue="approvals" meta="opened by an agent or app, closed in the period; not on the chain">
          <Rows head={["Agent or app", "Asked", "Opened by", "Outcome", "When"]}>
            {more.requests.rows.map((g) => (
              <tr key={g.id} className="border-b border-line align-top last:border-0">
                <td data-label="" className="px-3 py-1.5 text-fg">
                  {g.name}
                  {g.name !== g.workload && <span className="block font-mono text-[10.5px] text-faint">{g.workload}</span>}
                </td>
                <td className="px-3 lg:max-w-[360px] py-1.5 leading-[1.5] break-words text-dim">{g.prompt || "Not shown to you"}</td>
                <td className="px-3 py-1.5 text-dim">
                  {g.opened_by.endsWith(`:${g.workload}`) ? "Itself" : g.opened_by}
                  {g.requested_for && <span className="block text-[10.5px] text-faint">for {g.requested_for}</span>}
                </td>
                <td className="px-3 lg:max-w-[320px] py-1.5 leading-[1.5] break-words text-dim">
                  {gateOutcome(g)}
                  {g.note && <span className="block text-[10.5px] text-faint">{g.note}</span>}
                </td>
                <td className="px-3 py-1.5 whitespace-nowrap text-faint">{whenText(g.at)}</td>
              </tr>
            ))}
          </Rows>
          {more.requests.truncated && <p className="text-[11px] text-warn">Only the newest of {more.requests.count} are listed.</p>}
        </Section>
      )}

      <Section title="Agent and app approvals" hue="approvals" meta="policies approved or refused in the period; not on the chain">
        {!more.approvals ? (
          <p className="text-[12px] text-faint">{NOT_IN_FORMAT}</p>
        ) : more.approvals.rows.length ? (
          <Rows head={["Agent or app", "Decision", "Policy", "Proposed by", "Decided by", "When"]} min={820}>
            {more.approvals.rows.map((a) => (
              <tr key={a.id} className="border-b border-line align-top last:border-0">
                <td data-label="" className="px-3 py-1.5">
                  <span className="block text-fg">{a.name}</span>
                  <span className="block text-[10.5px] text-faint">{a.kind === "application" ? "App" : cap(a.kind)}</span>
                </td>
                <td className="px-3 lg:max-w-[300px] py-1.5 leading-[1.5] text-dim">
                  {a.refused ? "Refused" : "Approved"} {!a.refused && <Tag tone={a.single_admin ? "warn" : "neutral"}>{basisLabel(a)}</Tag>}
                  {a.reason && <span className="block text-[10.5px] break-words text-faint">{a.reason}</span>}
                </td>
                <td className="px-3 py-1.5 text-dim">
                  {a.version !== null && `Version ${a.version} `}
                  <DigestChip digest={a.digest} label="Policy digest" />
                </td>
                <td className="px-3 py-1.5 break-words text-dim">{a.proposed_by?.length ? a.proposed_by.join(", ") : "Not recorded"}</td>
                <td className="px-3 py-1.5 break-words text-dim">{a.by || "Not recorded"}</td>
                <td className="px-3 py-1.5 whitespace-nowrap text-faint">{whenText(a.at)}</td>
              </tr>
            ))}
          </Rows>
        ) : (
          <p className="text-[12px] text-faint">{scoped ? NONE_YOU_CAN_SEE : "No agent or app policy was approved or refused in the period."}</p>
        )}
        {more.approvals?.truncated && <p className="text-[11px] text-warn">Only the newest of {more.approvals.count} are listed.</p>}
      </Section>

      <Section title="What the runs ran" hue="guardrail" meta="definitions and approved policies; not on the chain">
        {ran.length ? (
          <Rows head={["Agent", "Version", "Digest", "Saved or approved"]} min={620}>
            {ran.map((v, i) => (
              <tr key={`${v.agent}:${v.digest}:${i}`} className="border-b border-line align-top last:border-0">
                <td className="px-3 py-1.5 text-fg">
                  <Named id={v.agent} />
                  <span className="block text-[10.5px] text-faint">{v.external === null ? "Kind not recorded in this pack format" : v.external ? "External" : "Platform-built"}</span>
                </td>
                <td className="px-3 py-1.5 text-dim">
                  {v.draft ? (v.external === null ? NOT_IN_FORMAT : "a draft, never saved as a version") : v.version !== null ? `${v.external ? "Policy version " : ""}${v.version}` : "Not recorded"}
                  {v.deployed && <span className="text-faint"> · deployed now</span>}
                </td>
                <td className="px-3 py-1.5">
                  {v.digest ? <DigestChip digest={v.digest} label={v.external ? "Approved policy digest" : "Definition digest"} /> : <span className="text-faint">Not recorded on the run</span>}
                </td>
                <td className="px-3 py-1.5 text-faint">
                  {v.external ? (
                    <>
                      {v.approved_at ? `${whenText(v.approved_at)} by ${v.approved_by || "someone not recorded"}` : "Approval not recorded on the run"}{" "}
                      {v.basis && <Tag tone={v.single_admin ? "warn" : "neutral"}>{basisLabel(v)}</Tag>}
                      {v.proposed_by.length > 0 && <span className="block text-[10.5px]">proposed by {v.proposed_by.join(", ")}</span>}
                    </>
                  ) : v.draft ? (
                    "—"
                  ) : (
                    `${whenText(v.saved_at)} by ${v.saved_by}`
                  )}
                </td>
              </tr>
            ))}
          </Rows>
        ) : (
          <p className="text-[12px] text-faint">No run is cited, so nothing was run.</p>
        )}
        {notBuilt.length > 0 && (
          <ul className="flex flex-col gap-0.5 text-[11px] leading-[1.5] text-faint">
            {notBuilt.map(([k]) => (
              <li key={k}>
                <Mono className="text-[10.5px]">{k}</Mono>: Not built
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Policy changes" hue="guardrail" meta="changes that moved in the period; not on the chain">
        {p.policy.changes.length > 0 ? (
          <Rows head={["Change", "Target", "State", "Proposed", "Approved", "Applied or ended"]} min={820}>
            {p.policy.changes.map((c) => (
              <tr key={c.id} className="border-b border-line align-top last:border-0">
                <td className="px-3 py-1.5">
                  <Mono className="text-[10.5px] text-fg">{c.id}</Mono>
                  {p.more?.single_admin_changes.includes(c.id) && <span className="ml-1"><Tag tone="warn">Single admin</Tag></span>}
                  {c.emergency && <span className="ml-1 text-[10.5px] text-warn">emergency</span>}
                  {c.rollback_of && <span className="block text-[10.5px] text-faint">rolls back {c.rollback_of}</span>}
                  {c.reason && <span className="block max-w-[40ch] text-[10.5px] text-faint">{c.reason}</span>}
                </td>
                <td className="px-3 py-1.5 text-dim">{c.target.id === "estate" ? "every agent" : `${c.target.kind} ${c.target.id}`}</td>
                <td className="px-3 py-1.5 text-dim">{cap(c.state.replace(/_/g, " "))}</td>
                <td className="px-3 py-1.5 text-faint">{whenText(c.proposed_at)}{c.proposed_by ? ` by ${c.proposed_by}` : ""}</td>
                <td className="px-3 py-1.5 text-faint">{c.approved_at ? `${whenText(c.approved_at)}${c.approved_by ? ` by ${c.approved_by}` : ""}` : c.rejected_at ? `rejected ${whenText(c.rejected_at)}${c.rejected_by ? ` by ${c.rejected_by}` : ""}` : "not approved"}</td>
                <td className="px-3 py-1.5 text-faint">{c.rolled_back_at ? `rolled back ${whenText(c.rolled_back_at)}` : c.applied_at ? `applied ${whenText(c.applied_at)}` : "not applied"}</td>
              </tr>
            ))}
          </Rows>
        ) : (
          <p className="text-[12px] text-faint">No policy change moved in the period.</p>
        )}
      </Section>

      <Section title="Deployments" hue="guardrail" meta="every deployment and rollback made in the period; not on the chain">
        {p.policy.deployments.length > 0 ? (
          <Rows head={["Agent", "Version", "Kind", "By", "Gate conditions"]} min={760}>
            {p.policy.deployments.map((d) => (
              <tr key={d.id} className="border-b border-line align-top last:border-0">
                <td className="px-3 py-1.5 text-fg">
                  <Named id={d.agent} />
                  <span className="block text-[10.5px] text-faint">{d.environment}</span>
                </td>
                <td className="px-3 py-1.5 text-dim">
                  {d.version ?? "not recorded"} {d.digest && <DigestChip digest={d.digest} label="Definition digest" />}
                </td>
                <td className="px-3 py-1.5 text-dim">
                  {d.kind}
                  {d.reason && <span className="block max-w-[34ch] text-[10.5px] text-faint">{d.reason}</span>}
                </td>
                <td className="px-3 py-1.5 text-faint">{d.by || "not recorded"}, {whenText(d.at)}</td>
                <td className="px-3 py-1.5 text-faint">
                  {d.conditions.length
                    ? d.conditions.map((c) => `${c.condition}: ${c.holds === true ? "held" : c.holds === false ? "did not hold" : "not judged"}`).join("; ")
                    : "none recorded"}
                </td>
              </tr>
            ))}
          </Rows>
        ) : (
          <p className="text-[12px] text-faint">No deployment or rollback was made in the period.</p>
        )}
        {p.policy.truncated && <p className="text-[11px] text-warn">Only the newest are listed.</p>}
      </Section>

      <Section title="Identities" hue="identity" meta="who acted, as what; only answers in a run are on the chain">
        {p.identities.length ? (
          <ul className="flex flex-col gap-1">
            {p.identities.map((i) => (
              <li key={i.identity} className="flex flex-wrap items-center gap-2 text-[11.5px]">
                <span className="font-medium text-fg">{i.identity}</span>
                <span className="text-dim">{i.acted_as.join(", ")}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[12px] text-faint">Nobody acted on this in the period.</p>
        )}
      </Section>

      <Section title="Runs cited" hue="ledger" meta="state and start time are not on the chain">
        {p.runs.length ? (
          <Rows head={["Run", "State", "Chain", "Last hash", "Started"]}>
            {p.runs.map((r) => (
              <tr key={r.id} className="border-b border-line align-top last:border-0">
                <td data-label="" className="px-3 py-1.5">
                  <span className="block text-fg"><Named id={r.agent} /></span>
                  <Run run={r.id} />
                </td>
                <td className="px-3 py-1.5 text-dim">{cap(r.state)}</td>
                <td className="px-3 py-1.5 lg:max-w-[360px]">
                  <ChainStatus verdict={r.chain === "broken" ? "broken" : (p.more?.verdicts[r.id] ?? "no_break")} />
                  {r.chain === "broken" && r.reason && <span className="block text-[10.5px] leading-[1.5] break-words text-faint">{r.reason}</span>}
                </td>
                <td className="px-3 py-1.5">{r.anchor ? <DigestChip digest={r.anchor} label="Last hash" /> : <span className="text-[11px] text-ghost">—</span>}</td>
                <td className="px-3 py-1.5 whitespace-nowrap text-faint">{whenText(r.started_at)}</td>
              </tr>
            ))}
          </Rows>
        ) : (
          <p className="text-[12px] text-faint">No run is cited.</p>
        )}
      </Section>
    </div>
  );
}

/**
 * A pack drawn in a modal: the read and the zip the Evidence page makes for the same form, so its
 * "Go to page" (the page with that form filled in) builds the same pack.
 */
export function EvidencePackPanel({ form }: { form: PackForm }) {
  const [shown, setShown] = useState<{ pack: ShownPack; withheld: boolean; scoped: boolean } | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState("");
  const [saveError, setSaveError] = useState("");
  const query = JSON.stringify(packQuery(form));
  useEffect(() => {
    let stop = false;
    const cancel = soon(() =>
      readPack(JSON.parse(query))
        .then((p) => !stop && setShown(p))
        .catch((e) => !stop && setError(failureText(e, "GET", "/api/evidence"))),
    );
    return () => {
      stop = true;
      cancel();
    };
  }, [query]);
  useAgainWhenChecked(shown, stillChecking(shown), () => void readPack(JSON.parse(query)).then(setShown, (e) => setError(failureText(e, "GET", "/api/evidence"))));
  const download = async () => {
    setSaving(true);
    setSaveError("");
    try {
      const f = await downloadEvidence(JSON.parse(query));
      saveFile(f);
      setSaved(f.sha256 ? `Saved ${f.filename} · manifest SHA-256 ${f.sha256}` : `Saved ${f.filename}.`);
    } catch (e) {
      setSaveError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="flex flex-col gap-4 p-4">
      {error ? (
        <FailureOrUnserved what="The pack could not be built" message={error} />
      ) : shown ? (
        <>
          <span className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="solid" tone="ink" loading={saving} onClick={download}>
              Download zip
            </Button>
            {saved && <Mono className="text-[10.5px] break-all text-faint">{saved}</Mono>}
            {saveError && <span className="text-[11.5px] text-err">The zip was not saved: {saveError}</span>}
          </span>
          <EvidencePackView pack={shown.pack} withheld={shown.withheld} scoped={shown.scoped} />
        </>
      ) : (
        <p className="text-[12px] text-faint">Building the pack…</p>
      )}
    </div>
  );
}

/**
 * What a control's evidence basis says, in one short line: how many journal entries name it, or that it is read from the
 * platform now (it acts outside a run). The catalogue's full sentence, with its keys and addresses, is the row's hover.
 */
export function evidenceLead(text: string): string {
  const named = /^(\d+) journal entr(?:y|ies) on record name it/.exec(text);
  const readNow = /read now:/.test(text);
  if (named) {
    const n = Number(named[1]);
    return `${n === 0 ? "No" : n} journal ${n === 1 ? "entry" : "entries"} on record${readNow ? "; also read from the platform now" : ""}`;
  }
  if (/^it acts outside a run/.test(text)) return "Acts outside a run: read from the platform when the pack is built";
  const cut = text.search(/ \(|;/);
  return cut > 0 ? text.slice(0, cut) : text;
}

/**
 * The catalogue's controls as a list (W3-access-ui-18): a row builds that control's pack over the last 30 days in a modal,
 * without leaving the page; the modal's "Go to page" is this page with the control asked for.
 */
export function ControlPacks({ controls }: { controls: CatalogueControl[] }) {
  const [open, setOpen] = useState<CatalogueControl | null>(null);
  return (
    <Section title="Packs by control" hue="control" meta={`${controls.length} control${controls.length === 1 ? "" : "s"} · the last 30 days`}>
      {controls.length ? (
        <ul className="flex flex-col divide-y divide-line overflow-hidden rounded-md border border-line" data-control-packs>
          {controls.map((c) => (
            <li key={c.id}>
              <button type="button" className="focusable flex w-full flex-col gap-0.5 px-3 py-2 text-left hover:bg-raise/40" onClick={() => setOpen(c)}>
                <span className="flex flex-wrap items-baseline gap-2">
                  <Mono className="text-[10.5px] text-dim">{c.id}</Mono>
                  <span className="text-[12px] font-semibold text-fg">{c.title}</span>
                </span>
                {c.evidence && (
                  <span className="text-[11px] leading-[1.5] text-faint" title={c.evidence}>
                    {evidenceLead(c.evidence)}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[12px] text-faint">The catalogue lists no control.</p>
      )}
      {open && <ControlPackModal control={open} onClose={() => setOpen(null)} />}
    </Section>
  );
}

/** One control's pack in the shared modal, with "Go to page" to the Evidence page asking for it. */
export function ControlPackModal({ control, onClose }: { control: Pick<CatalogueControl, "id" | "title">; onClose: () => void }) {
  return (
    <DrillModal title={`Evidence pack · ${control.id}`} subtitle={control.title} href={controlPackHref(control.id)} onClose={onClose}>
      <EvidencePackPanel form={{ ...EMPTY_PACK_FORM, control: control.id }} />
    </DrillModal>
  );
}

function EvidencePage() {
  const params = useSearchParams();
  const [catalogue, setCatalogue] = useState<ControlsCatalogue | null>(null);
  const [frameworkList, setFrameworkList] = useState<FrameworkInfo[] | null>(null);
  const [form, setForm] = useState<PackForm>(() => ({ ...EMPTY_PACK_FORM, control: params.get("control") ?? "", framework: params.get("framework") ?? "", agent: params.get("agent") ?? "" }));
  const [pack, setPack] = useState<{ pack: ShownPack; withheld: boolean; scoped: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState("");
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const edit = (patch: Partial<PackForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    setSaved("");
  };
  const problem = packProblem(form);
  // The form the shown pack was built from: the fields may have moved since.
  const built = useRef<PackForm | null>(null);
  const build = useCallback((f: PackForm) => {
    built.current = f;
    setBusy(true);
    setError("");
    readPack(packQuery(f))
      .then(setPack)
      .catch((e) => {
        setPack(null);
        setError((e as Error).message);
      })
      .finally(() => setBusy(false));
  }, []);
  useEffect(() => {
    getControls()
      .then((c) => {
        setCatalogue(c);
        setForm((f) => placeAsked(f, c.controls.map((x) => x.id)));
      })
      .catch((e) => setLoadError((e as Error).message));
    listFrameworks()
      .then(setFrameworkList)
      .catch((e) => setLoadError((e as Error).message));
  }, []);
  useAgainWhenChecked(pack, stillChecking(pack), () => built.current && build(built.current));
  // A link names what it wants: read it once.
  useEffect(() => {
    if (!packProblem(form)) return soon(() => build(form));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const download = async () => {
    setSaving(true);
    setError("");
    try {
      const f = await downloadEvidence(packQuery(form));
      saveFile(f);
      setSaved(f.sha256 ? `Saved ${f.filename} · manifest SHA-256 ${f.sha256}` : `Saved ${f.filename}.`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const controls = useMemo(() => [{ value: "", label: "No single control" }, ...(catalogue?.controls ?? []).map((c) => ({ value: c.id, label: `${c.id} · ${c.title}` }))], [catalogue]);
  const frameworks = useMemo(() => [{ value: "", label: "No framework" }, ...(frameworkList ?? []).map((f) => ({ value: f.id, label: f.short }))], [frameworkList]);
  const picked = frameworkList?.find((f) => f.id === form.framework);
  // A catalogue that did not answer: the failure is shown above, and the form says it was not read.
  const quietDown = Boolean(loadError) && !catalogue;
  return (
    <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-4 px-5 py-7">
      <GroupHeader group="assurance" tab="evidence">
        An assessor&rsquo;s pack for a control or framework over a period.
      </GroupHeader>
      {loadError && (
        <Banner tone="err" title="Could not read the controls or the frameworks">
          {loadError}
        </Banner>
      )}
      <>
      <Section title="Build a pack" hue="control" meta={catalogue ? `${catalogue.count} controls · ${frameworkList ? `${frameworkList.length} frameworks` : "frameworks not read"}` : quietDown ? "the catalogue was not read" : "reading the catalogue…"}>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          <Field label="Control">
            <Pick value={form.control} onChange={(v) => edit({ control: v })} options={controls} />
          </Field>
          <Field label="Or a control key" hint="a journal key the catalogue does not map">
            <Input mono value={form.key} onChange={(v) => edit({ key: v })} />
          </Field>
          <Field label="Framework" hint={picked && !picked.obligations.length ? "No controls are mapped to it." : undefined}>
            <Pick value={form.framework} onChange={(v) => edit({ framework: v })} options={frameworks} />
          </Field>
          <Field label="From" hint="default: 30 days back">
            <Input type="datetime-local" value={form.from} onChange={(v) => edit({ from: v })} />
          </Field>
          <Field label="To" hint="up to, not including; default: now">
            <Input type="datetime-local" value={form.to} onChange={(v) => edit({ to: v })} />
          </Field>
          <AgentPick value={form.agent} onChange={(v) => edit({ agent: v })} all="The whole estate" />
        </div>
        <span className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="solid" tone="ink" disabled={Boolean(problem)} loading={busy} onClick={() => build(form)}>
            Build pack
          </Button>
          <Button size="sm" variant="solid" tone="neutral" disabled={Boolean(problem)} loading={saving} onClick={download}>
            Download zip
          </Button>
          {problem && <span className="text-[11px] text-faint">{problem}</span>}
          {saved && <Mono className="text-[10.5px] break-all text-faint">{saved}</Mono>}
          {error && (<span className="text-[11.5px] text-err">{error}</span>)}
        </span>
      </Section>
      {pack ? (
        <EvidencePackView pack={pack.pack} withheld={pack.withheld} scoped={pack.scoped} />
      ) : (
        !busy && !error && (
          <>{catalogue && <ControlPacks controls={catalogue.controls} />}</>
        )
      )}
      </>
    </div>
  );
}

export function EvidenceView() {
  return (
    <Suspense>
      <EvidencePage />
    </Suspense>
  );
}

