"use client";
import { Failure } from "./pending";
import { Named } from "./named";

import { Suspense, useCallback, useEffect, useState, type MouseEvent, type ReactNode } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Button, Mono, Status, Tag } from "./ui";
import { Banner } from "./overlays";
import { GroupHeader } from "./page-tabs";
import { Field, Input } from "./forms";
import { Pick } from "./select";
import { DigestChip } from "./digest-chip";
import { useResource } from "./shell/resource";
import { DataState } from "./shell/states";
import { DrillLink, DrillModal } from "./drill";
import { hueFor } from "@/lib/hue";
import { soon } from "@/lib/soon";
import { DoorError, type Gate } from "@/lib/api/l5";
import { notBuiltDoorOf } from "@/lib/api/client";
import { readEveryAgent, type AgentChoice } from "@/lib/api/all-agents";
import {
  DELIVERABLE_STATES,
  downloadDeliverable,
  getDeliverable,
  listDeliverables,
  listRegisterItems,
  listRegisters,
  type DeliverableList,
  type DeliverableView,
  type RegisterItems,
  type RegisterList,
} from "@/lib/api/l8b";
// The console's one date format: "23 Nov 2026, 11:02 UTC".
import { stamp as whenText } from "@/lib/when";
import { shareDeliverable, shareOf, sharesOf, sharesPath, type Outcome, type ShareRecord, type ShareTarget } from "@/lib/api/approvals-ui";
import { NO_RUN, NOT_FOUND_LINE } from "./finding-marks";
import {
  deliverableLine,
  deliverableQuery,
  deliverableStateMeta,
  fileLine,
  fileName,
  downloadNotice,
  gateDeliverableLine,
  type DownloadNotice,
  historyLine,
  registerItemLine,
  registerLine,
  reportGateNote,
  sinkOfAsk,
  statesLine,
} from "@/lib/deliverables";

/**
 * Deliverables and registers (phase L8, second round).
 *
 * What runs write, as first-class records: every document a run wrote (a
 * report, a contract, a register export), with its state (draft, reviewed
 * at the report gate, published through the sink the gate held, or
 * withdrawn), its history step by step (who reviewed it, which sink
 * published it, a move another run tried and that was kept, not applied),
 * and its file, served only from the outbox, only with the digest it was
 * written with, never for a run an attached agent reported. Beside them, the
 * registers a records backend wrote to, each item with its state and every
 * run that wrote it. Filters by state, agent and run (`?state=&agent=&run=`,
 * so a run's page can link here). A deliverable and a register open in a
 * modal over the lists, the address unchanged; `?id=` and `?register=` open
 * one on arrival. Reviewing is the report gate's answer in
 * the inbox (components/approve.tsx), not a button here. The doors are the
 * backend's (lib/api/l8b.ts); the words lib/deliverables.ts's.
 */

const TONE = (state: string) => deliverableStateMeta(state).tone;

/** A left click with no modifier: the one a modal takes over. Any other click opens the link as a link. */
const plainClick = (e: MouseEvent) => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

export const deliverableHref = (id: string) => `/deliverables?id=${encodeURIComponent(id)}`;

function Section({ title, meta, children }: { title: string; meta?: string; children: React.ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col overflow-hidden rounded-md border border-line bg-surface">
      <div data-hue={hueFor(title.toLowerCase())} className="flex flex-wrap items-center gap-2 border-b border-line bg-raise/55 px-4 py-2">
        <span className="text-[12.5px] font-semibold text-fg">{title}</span>
        {meta && <span className="text-[11px] text-faint">{meta}</span>}
      </div>
      <div className="flex flex-col gap-3 p-4">{children}</div>
    </section>
  );
}

/**
 * Download a deliverable's file: fetched from its door, so a refusal (gone
 * from disk, changed since it was written, a reported run's) is said in
 * words rather than opened as a page, then handed to the browser to save.
 */
export function DeliverableDownload({ id, download, label = "Download" }: { id: string; download: string | null; label?: string }) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<DownloadNotice | null>(null);
  if (!download) return null;
  const fetchFile = async (path: string) => {
    setBusy(true);
    setNotice(null);
    try {
      const f = await downloadDeliverable(id, path);
      const url = URL.createObjectURL(f.blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = f.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setNotice(e instanceof DoorError ? downloadNotice(e) : { text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Button size="sm" variant="solid" tone="neutral" loading={busy} onClick={() => fetchFile(download)}>
        {label}
      </Button>
      {notice && <DownloadNoticeLine notice={notice} />}
    </span>
  );
}

/** The most of a deliverable read on the page; the rest is in the file. */
const READ_MOST = 200_000;
/** Whether a file is text a person can read as it is: Markdown, plain text, JSON, CSV and the like. */
export const readsAsText = (filename: string): boolean => /\.(md|markdown|txt|json|jsonl|csv|tsv|ya?ml|xml|sarif|log)$/i.test(filename);

/** "Read": the deliverable's text over the page, from the same door as the download, so the same checks and record apply. */
export function DeliverableRead({ id, title, download, path }: { id: string; title: string; download: string | null; path: string }) {
  const [open, setOpen] = useState(false);
  const [got, setGot] = useState<{ text: string; cut: boolean } | { notice: string } | null>(null);
  if (!download || !readsAsText(fileName(path))) return null;
  const read = async () => {
    setOpen(true);
    setGot(null);
    try {
      const f = await downloadDeliverable(id, download);
      const text = await f.blob.slice(0, READ_MOST).text();
      setGot({ text, cut: f.blob.size > READ_MOST });
    } catch (e) {
      setGot({ notice: e instanceof DoorError ? downloadNotice(e).text : (e as Error).message });
    }
  };
  return (
    <>
      <Button size="sm" variant="solid" tone="neutral" onClick={() => void read()}>Read</Button>
      {open && (
        <DrillModal title={title || id} subtitle={fileName(path)} size="lg" onClose={() => setOpen(false)}>
          {!got && <p className="px-4 py-4 text-[12px] text-faint">Reading the file…</p>}
          {got && "notice" in got && <p className="px-4 py-4 text-[12px] text-err">{got.notice}</p>}
          {got && "text" in got && <pre className="px-4 py-3 text-[12px] leading-[1.6] break-words whitespace-pre-wrap text-fg">{got.text || "The file is empty."}</pre>}
          {got && "text" in got && got.cut && <p className="border-t border-line px-4 py-2 text-[11.5px] text-warn">Only the start is shown; download the file for the rest.</p>}
        </DrillModal>
      )}
    </>
  );
}

/** A refused download: the service's sentence, and nothing to press (a refusal is the answer). */
export function DownloadNoticeLine({ notice }: { notice: DownloadNotice }) {
  return <span className="text-[11px] text-err">{notice.text}</span>;
}

/** Share a deliverable for viewing with a user or a group, in a modal. The service decides; its refusal is shown as it said it. */
export function ShareDialog({ id, title, onClose, onShared, send = shareDeliverable }: { id: string; title?: string; onClose: () => void; onShared?: () => void; send?: (id: string, to: ShareTarget, note: string) => Promise<Outcome> }) {
  const [type, setType] = useState<ShareTarget["type"]>("user");
  const [who, setWho] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  return (
    <DrillModal title={`Share ${title || id}`} subtitle={<span className="font-mono text-[10.5px] break-words">{id}</span>} onClose={onClose}>
      <div className="flex max-w-[520px] flex-col gap-3 p-4">
        <Field label="Share with">
          <Pick<ShareTarget["type"]> value={type} onChange={setType} aria-label="Share with" options={[{ value: "user", label: "A user" }, { value: "group", label: "A group" }]} />
        </Field>
        <Field label={type === "user" ? "User id" : "Group id"} hint="Only someone who may already view it.">
          <Input value={who} onChange={setWho} placeholder={type === "user" ? "The user's platform id" : "The group's id"} />
        </Field>
        <Field label="Note (optional)">
          <Input value={note} onChange={setNote} placeholder="Why you are pointing it out" />
        </Field>
        <span className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="solid"
            tone="ink"
            loading={busy}
            disabled={!who.trim() || outcome?.ok === true}
            onClick={async () => {
              setBusy(true);
              const got = await send(id, { type, id: who }, note);
              setOutcome(got);
              setBusy(false);
              if (got.ok) onShared?.();
            }}
          >
            Share
          </Button>
          <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={onClose}>
            {outcome?.ok ? "Close" : "Cancel"}
          </Button>
        </span>
        {outcome && <ShareOutcomeLine outcome={outcome} />}
      </div>
    </DrillModal>
  );
}

/** Who a share went to, in words: "Dana Reviewer (user u-7)". */
export const shareTargetLine = (s: Pick<ShareRecord, "with">): string => `${s.with.label || s.with.id} (${s.with.kind} ${s.with.id})`;

/** What a share came back with: the 201's share, or the service's refusal. */
export function ShareOutcomeLine({ outcome }: { outcome: Outcome }) {
  if (outcome.ok) return <p className="text-[11.5px] text-ok">Shared with {shareTargetLine(shareOf(outcome.body))} for viewing.</p>;
  if (outcome.notServed) return <p className="text-[11.5px] text-dim">Sharing is not available on this deployment: {outcome.message}</p>;
  return <p className="text-[11.5px] text-err">{outcome.status === 403 ? `Refused: ${outcome.message}` : outcome.message}</p>;
}

/** Who a deliverable was shared with, oldest first, as the service lists them. */
export function SharesList({ shares }: { shares: readonly ShareRecord[] }) {
  return (
    <ul className="flex flex-col gap-0.5 text-[11.5px] text-dim">
      {shares.map((s) => (
        <li key={s.id} className="wrap-anywhere">
          {shareTargetLine(s)}, by {s.by || "someone not recorded"}
          {s.at ? ` · ${whenText(s.at)}` : ""}
          {s.note ? ` · ${s.note}` : ""}
        </li>
      ))}
    </ul>
  );
}

/**
 * What a report gate names (phase L8, second round): the deliverables the
 * run wrote and nobody has reviewed, so the reviewer sees what they approve
 * (title, kind, state, digest, the file) before answering. Approving reviews
 * them, signed with the answer's name, and the sink fires and publishes
 * them; refusing withdraws them. Renders nothing for any other gate.
 * Presentational.
 */
export function ReportGateDeliverables({ gate }: { gate: Pick<Gate, "control" | "deliverables" | "asks"> }) {
  if (!gate.deliverables.length && gate.control !== "report") return null;
  return (
    <div className="flex flex-col gap-2 border-b border-line px-4 py-3">
      <span className="flex items-center gap-2">
        <Tag tone="warn">report gate</Tag>
        <span className="text-[11.5px] font-semibold text-fg">What you approve</span>
      </span>
      <p className="text-[11.5px] leading-[1.55] text-dim">{reportGateNote(gate.deliverables.length, sinkOfAsk(gate.asks))}</p>
      {gate.deliverables.length === 0 ? (
        <p className="text-[11px] text-faint">No deliverable named; open the run to read what it wrote.</p>
      ) : (
        <ul className="flex flex-col overflow-hidden rounded-md border border-line">
          {gate.deliverables.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-3 py-2 last:border-b-0">
              <span className="flex min-w-0 grow flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-2">
                  <DeliverableLink id={d.id} title={d.title} className="focusable rounded-sm text-[12px] font-medium text-fg hover:underline">
                    {d.title}
                  </DeliverableLink>
                  <Status tone={TONE(d.current_state || d.state)}>{deliverableStateMeta(d.current_state || d.state).label}</Status>
                </span>
                <span className="text-[10.5px] text-faint">{gateDeliverableLine(d)}</span>
                <Mono className="text-[10px] break-all text-ghost">
                  {fileName(d.path)} · {d.digest}
                </Mono>
              </span>
              <DeliverableDownload id={d.id} download={d.download} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The deliverables listed. Presentational. */
export function DeliverablesListView({ list, selected, onSelect }: { list: DeliverableList & { scoped?: boolean }; selected?: string | null; onSelect?: (id: string) => void }) {
  if (!list.deliverables.length)
    return list.not_built.includes("producer") ? (
      <p className="text-[12px] text-dim" data-not-built="producer">
        Not built
      </p>
    ) : (
      // `scoped` (contracts/16 section 6): the service left out what the person may not see.
      <p className="text-[12px] text-faint">{list.scoped === true ? "None you can see." : "No deliverable matches."}</p>
    );
  return (
    <ul className="af-list af-list-tall flex flex-col rounded-md border border-line max-sm:max-h-none!">
      {list.deliverables.map((d) => (
        <li key={d.id} className={`border-b border-line last:border-b-0 ${selected === d.id ? "bg-raise/50" : ""}`}>
          <button type="button" onClick={() => onSelect?.(d.id)} className="focusable flex w-full cursor-pointer flex-col gap-0.5 px-3 py-2 text-left hover:bg-raise/40">
            <span className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 text-[12.5px] font-semibold break-words text-fg">{d.title}</span>
              <Status tone={TONE(d.state)}>{deliverableStateMeta(d.state).label}</Status>
              <Tag>{d.kind}</Tag>
              <span className="grow" />
              <span className="tnum text-[10.5px] text-faint">{whenText(d.updated_at)}</span>
            </span>
            <span className="text-[11px] text-dim">{deliverableLine(d)}</span>
            {/* Each ID stays whole; the line wraps only at the " · " between them. */}
            <Mono className="text-[10px] text-faint">
              {[d.agent, d.run || NO_RUN, d.id].filter(Boolean).map((part, i) => (
                <span key={i}>
                  {i > 0 && " · "}
                  <span className="inline-block max-w-full truncate align-bottom whitespace-nowrap" title={part}>
                    {part}
                  </span>
                </span>
              ))}
            </Mono>
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * Who may share a deliverable: a person who may approve (W3-approvals-10 gives the sharer `approve`, so a read-only role
 * never writes a share). The service decides again when it is sent, and its refusal is shown as it said it.
 */
export const SHARE_PERMISSION = "approve";

/** One deliverable: its state, history, file and who it was shared with. `heading` false leaves the title and id to a modal's header. */
export function DeliverableDetailView({ deliverable, heading = true }: { deliverable: DeliverableView; heading?: boolean }) {
  const d = deliverable;
  const [sharing, setSharing] = useState(false);
  const shares = useResource<ShareRecord[]>(sharesPath(d.id), sharesOf);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {heading && <span className="text-[14px] font-semibold text-fg">{d.title}</span>}
        <Status tone={TONE(d.state)}>{deliverableStateMeta(d.state).label}</Status>
        <Tag>{d.kind}</Tag>
        {heading && <Mono className="text-[10.5px] break-words text-faint">{d.id}</Mono>}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-dim">
        <span>{deliverableLine(d)}</span>
        {d.digest && <DigestChip digest={d.digest} label="Digest as written" />}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] wrap-anywhere text-faint">
        <span className="min-w-0">
          <Named id={d.agent} />,{" "}
          {d.run ? (
            <>
              run{" "}
              <DrillLink href={`/runs?id=${encodeURIComponent(d.run)}`} className="focusable rounded-sm font-mono text-dim hover:underline">
                {d.run}
              </DrillLink>
            </>
          ) : (
            NO_RUN
          )}
          {d.node ? `, node ${d.node}` : ""}
          {d.sub_run ? `, sub-run ${d.sub_run}` : ""}
        </span>
        <span className="min-w-0 font-mono break-all">{fileName(d.path)}</span>
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-[11px] font-semibold text-dim">History</span>
        <ol className="flex flex-col overflow-hidden rounded-md border border-line">
          {d.history.map((h, i) => (
            <li key={`${h.entry}-${i}`} className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 border-b border-line px-3 py-1.5 text-[11.5px] last:border-b-0 ${h.applied ? "" : "bg-raise/40"}`}>
              <Status tone={h.applied ? TONE(h.state) : "neutral"}>{deliverableStateMeta(h.state).label}</Status>
              <span className={h.applied ? "text-dim" : "text-faint"}>{historyLine(h)}</span>
              {h.entry &&
                (h.applied && d.run ? (
                  // The step's journal entry, in the run that wrote the deliverable: the run's card opens, and its Open page goes to the entry.
                  <DrillLink href={`/runs?id=${encodeURIComponent(d.run)}&entry=${encodeURIComponent(h.entry)}`} className="focusable rounded-sm font-mono text-[9.5px] text-dim hover:underline">
                    entry {h.entry}
                  </DrillLink>
                ) : (
                  <Mono className="text-[9.5px] text-ghost">entry {h.entry}</Mono>
                ))}
            </li>
          ))}
        </ol>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {!d.file.available && <span className="text-[11.5px] text-warn">{fileLine(d.file)}</span>}
        <span className="grow" />
        <Button size="sm" variant="solid" tone="neutral" permission={SHARE_PERMISSION} onClick={() => setSharing(true)}>
          Share
        </Button>
        {d.file.available && <DeliverableRead id={d.id} title={d.title} download={d.download} path={d.path} />}
        {d.file.available && <DeliverableDownload id={d.id} download={d.download} />}
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-[11px] font-semibold text-dim">Shared with</span>
        <DataState resource={shares} what="Shares" rows={1} empty="Not shared with anyone.">
          {(list) => <SharesList shares={list} />}
        </DataState>
      </div>
      {sharing && <ShareDialog id={d.id} title={d.title} onClose={() => setSharing(false)} onShared={shares.reload} />}
    </div>
  );
}

/** The registers a records backend wrote to. Presentational. */
export function RegistersView({ list, selected, onSelect }: { list: RegisterList; selected?: string | null; onSelect?: (name: string) => void }) {
  if (!list.registers.length) return <p className="text-[12px] text-faint">No register is on record.</p>;
  return (
    <ul className="flex flex-col overflow-hidden rounded-md border border-line">
      {list.registers.map((r) => (
        <li key={r.name} className={`border-b border-line last:border-b-0 ${selected === r.name ? "bg-raise/50" : ""}`}>
          <button type="button" onClick={() => onSelect?.(r.name)} className="focusable flex w-full cursor-pointer flex-col gap-0.5 px-3 py-2 text-left hover:bg-raise/40">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="min-w-0 font-mono text-[12.5px] font-semibold break-all text-fg">{r.name}</span>
              <span className="grow" />
              {r.latest && <span className="tnum text-[10.5px] text-faint">{whenText(r.latest)}</span>}
            </span>
            <span className="text-[11px] text-dim">{registerLine(r)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** One register's items with their states and the runs that wrote them. Presentational. */
export function RegisterItemsView({ items }: { items: RegisterItems }) {
  if (!items.items.length) return <p className="text-[12px] text-faint">No item of {items.register} matches.</p>;
  return (
    <ul className="flex flex-col overflow-hidden rounded-md border border-line">
      {items.items.map((i) => (
        <li key={i.id} className="flex flex-col gap-0.5 border-b border-line px-3 py-2 last:border-b-0">
          <span className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 font-mono text-[12px] font-semibold break-all text-fg">{i.item}</span>
            <Status tone={TONE(i.state)}>{deliverableStateMeta(i.state).label}</Status>
            <Mono className="min-w-0 text-[10px] break-words text-faint">{i.id}</Mono>
            <span className="grow" />
            <span className="tnum text-[10.5px] text-faint">{whenText(i.updated_at)}</span>
          </span>
          <span className="text-[11px] text-dim">{registerItemLine(i)}</span>
          {i.history.length > 1 && (
            <span className="flex flex-wrap gap-x-2 text-[10px] text-faint">
              written by:
              {i.history.map((h, k) => (
                <DrillLink key={`${h.entry}-${k}`} href={`/runs?id=${encodeURIComponent(h.run)}${h.entry ? `&entry=${encodeURIComponent(h.entry)}` : ""}`} className="focusable rounded-sm font-mono hover:underline">
                  {h.run}
                </DrillLink>
              ))}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

/* ═══════════════════ the modals ═══════════════════ */

/**
 * One deliverable in a modal: its state, history and file, read from its door.
 * `title` is what the caller already knows of it, shown until the door answers;
 * `href`, given, is the modal's Go to page.
 */
export function DeliverableModal({ id, title, href, onClose }: { id: string; title?: string; href?: string; onClose: () => void }) {
  const [detail, setDetail] = useState<DeliverableView | null>(null);
  const [error, setError] = useState("");
  /** A 404: gone, or out of the person's scope (contracts/16 section 6); never a broken page. */
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    let stop = false;
    getDeliverable(id)
      .then((d) => {
        if (stop) return;
        setDetail(d);
        setError("");
      })
      .catch((e: Error) => {
        if (stop) return;
        if (e instanceof DoorError && e.status === 404) return setMissing(true);
        setError(e.message);
      });
    return () => {
      stop = true;
    };
  }, [id]);
  return (
    <DrillModal title={detail?.title || title || "Deliverable"} subtitle={<span className="font-mono text-[10.5px] break-words">{id}</span>} href={href} size="lg" onClose={onClose}>
      <div className="flex flex-col gap-3 p-4">
        {!detail && !error && !missing && <p className="text-[12px] text-faint">Reading the deliverable…</p>}
        {missing && <p className="text-[12px] text-dim">{NOT_FOUND_LINE}</p>}
        {error && <Failure inline what="This deliverable could not be read" message={error} />}
        {detail && <DeliverableDetailView deliverable={detail} heading={false} />}
      </div>
    </DrillModal>
  );
}

/** A deliverable's title as a link that keeps its href (a new tab opens the page) and opens the deliverable in a modal on a plain click. */
export function DeliverableLink({ id, title, className, children }: { id: string; title?: string; className?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const href = deliverableHref(id);
  return (
    <>
      <Link
        href={href}
        prefetch={false}
        data-drill-link=""
        className={className}
        onClick={(e) => {
          if (!plainClick(e)) return;
          e.preventDefault();
          setOpen(true);
        }}
      >
        {children}
      </Link>
      {open && <DeliverableModal id={id} title={title} href={href} onClose={() => setOpen(false)} />}
    </>
  );
}

/** One register in a modal: its items with their states and the runs that wrote them, filtered by state. */
export function RegisterModal({ name, onClose }: { name: string; onClose: () => void }) {
  const [itemState, setItemState] = useState("");
  const [items, setItems] = useState<RegisterItems | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let stop = false;
    listRegisterItems(name, itemState ? { state: itemState } : {})
      .then((i) => {
        if (stop) return;
        setItems(i);
        setError("");
      })
      .catch((e: Error) => !stop && setError(e.message));
    return () => {
      stop = true;
    };
  }, [name, itemState]);
  const shown = items && items.register === name ? items : null;
  return (
    <DrillModal title={`Register ${name}`} subtitle={shown ? `${shown.count} · ${statesLine(shown.states)}` : undefined} size="lg" onClose={onClose}>
      <div className="flex flex-col gap-3 p-4">
        <span className="flex flex-wrap items-center gap-1">
          {stateButton("", "All", !itemState, () => setItemState(""))}
          {DELIVERABLE_STATES.map((s) => stateButton(s, deliverableStateMeta(s).label, itemState === s, () => setItemState(s)))}
        </span>
        {!shown && !error && <p className="text-[12px] text-faint">Reading the items…</p>}
        {error && <Failure inline what={`The items of ${name} could not be read`} message={error} />}
        {shown && !error && <RegisterItemsView items={shown} />}
      </div>
    </DrillModal>
  );
}

function stateButton(value: string, label: string, on: boolean, pick: () => void) {
  return (
    <button
      key={value || "all"}
      type="button"
      onClick={pick}
      aria-pressed={on}
      className={`focusable inline-flex cursor-pointer items-center rounded-sm px-2 py-0.5 text-[11px] transition-colors max-sm:min-h-8 max-sm:px-2.5 ${on ? "bg-raise font-semibold text-fg" : "font-medium text-faint hover:text-dim"}`}
    >
      {label}
    </button>
  );
}

/* ═══════════════════ the page ═══════════════════ */

function DeliverablesPage() {
  const params = useSearchParams();
  const router = useRouter();
  const state = params.get("state") ?? "";
  const agent = params.get("agent") ?? "";
  const run = params.get("run") ?? "";
  /** `?id=` and `?register=` open one on arrival (a link from elsewhere); a click opens one without touching the address. */
  const urlId = params.get("id");
  const urlRegister = params.get("register");
  const [selected, setSelected] = useState<string | null>(urlId);
  const [register, setRegister] = useState<string | null>(urlRegister);
  // A new `?id=` or `?register=` while the page is open (a link followed from elsewhere) opens that one.
  const [arrived, setArrived] = useState({ id: urlId, register: urlRegister });
  if (urlId !== arrived.id || urlRegister !== arrived.register) {
    setArrived({ id: urlId, register: urlRegister });
    if (urlId && urlId !== arrived.id) setSelected(urlId);
    if (urlRegister && urlRegister !== arrived.register) setRegister(urlRegister);
  }
  const [list, setList] = useState<DeliverableList | null>(null);
  const [seenRuns, setSeenRuns] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [registers, setRegisters] = useState<RegisterList | null>(null);
  /* A list that was not read is not shown as an empty one: its failure is shown in its place. */
  const [registersFailed, setRegistersFailed] = useState("");
  const listOff = Boolean(error);
  const registersOff = Boolean(registersFailed);
  /** The platform answers 501 for the registers: the section reads "not built", not empty and not failed. */
  const registersUnbuilt = Boolean(notBuiltDoorOf(registersFailed));
  const [agents, setAgents] = useState<AgentChoice[]>([]);
  /** Why the agents were not read: the agent picker says so, never offering an empty list as the estate's. */
  const [agentsError, setAgentsError] = useState("");

  /** The address with these filters; `id` and `register` are carried only while they came in on it. */
  const hrefWith = useCallback(
    (next: Record<string, string | null>) => {
      const q = new URLSearchParams();
      const merged: Record<string, string | null> = { state, agent, run, id: urlId, register: urlRegister, ...next };
      for (const [k, v] of Object.entries(merged)) if (v) q.set(k, v);
      const s = q.toString();
      return `/deliverables${s ? `?${s}` : ""}`;
    },
    [state, agent, run, urlId, urlRegister],
  );
  /** Filters replace the address and keep the scroll. */
  const go = useCallback((next: Record<string, string | null>) => router.replace(hrefWith(next), { scroll: false }), [router, hrefWith]);
  /** Closing one that arrived on the address takes it off, so a reload does not open it again. */
  const closeDeliverable = useCallback(() => {
    setSelected(null);
    if (urlId) router.replace(hrefWith({ id: null }), { scroll: false });
  }, [urlId, router, hrefWith]);
  const closeRegister = useCallback(() => {
    setRegister(null);
    if (urlRegister) router.replace(hrefWith({ register: null }), { scroll: false });
  }, [urlRegister, router, hrefWith]);

  const load = useCallback(async () => {
    try {
      const got = await listDeliverables(deliverableQuery({ state, agent, run }));
      setList(got);
      // Every run a list read on this page named stays a choice in the Run pick, so narrowing to one run keeps the others offered.
      setSeenRuns((seen) => runOptions(got, "", seen));
      setError("");
    } catch (e) {
      setList(null);
      setError((e as Error).message);
    }
    try {
      setRegisters(await listRegisters());
      setRegistersFailed("");
    } catch (e) {
      setRegisters(null);
      setRegistersFailed((e as Error).message);
    }
  }, [state, agent, run]);
  useEffect(() => soon(load), [load]);
  useEffect(() => {
    readEveryAgent()
      .then(({ agents: a, failed }) => {
        setAgents(a);
        setAgentsError(!failed ? "" : failed.state === "error" ? failed.message : `not available on this service (${failed.status} from ${failed.method} ${failed.path})`);
      })
      .catch((e) => {
        setAgents([]);
        setAgentsError((e as Error).message);
      });
  }, []);

  const selectedTitle = selected ? list?.deliverables.find((d) => d.id === selected)?.title : undefined;

  return (
    <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-5 px-5 py-7" data-hue="violet">
      <GroupHeader group="results" tab="deliverables">
        What runs write: documents and register items, with their state.
      </GroupHeader>
      {error && (
        <Banner tone="err" title="Could not read the deliverables">
          {error}
        </Banner>
      )}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Section title="Deliverables" meta={list && !listOff ? (list.count === 0 && list.not_built.includes("producer") ? "Not built" : list.count === 0 ? undefined : `${list.count} · ${statesLine(list.states)}`) : undefined}>
          <div className="flex flex-wrap items-end gap-3">
            {/* Labelled as the Findings filters are (State, Agent and Run side by side), the same 36px height as the picks. */}
            <div className="flex flex-col gap-1" role="group" aria-label="State">
              <span className="text-[11px] font-medium text-faint">State</span>
              <span className="flex min-h-9 flex-wrap items-center gap-1 rounded-md border border-line bg-surface px-1 py-0.5">
                {stateButton("", "All", !state, () => go({ state: null }))}
                {DELIVERABLE_STATES.map((s) => stateButton(s, deliverableStateMeta(s).label, state === s, () => go({ state: s })))}
              </span>
            </div>
            <label className="flex w-full flex-col gap-1 sm:w-56">
              <span className="text-[11px] font-medium text-faint">Agent</span>
              <Pick value={agent} onChange={(v) => go({ agent: v || null })} aria-label="Agent" options={[{ value: "", label: "Every agent" }, ...agents.map((a) => ({ value: a.id, label: a.name })), ...(agent && !agents.some((a) => a.id === agent) ? [{ value: agent, label: agent }] : [])]} />
              {agentsError && <span role="alert" className="text-[11px] text-err">The agents could not be read: {agentsError}</span>}
            </label>
            {/* The runs that wrote a deliverable in this list (and the one asked for on the address): picked, never typed. */}
            <label className="flex w-full min-w-0 flex-col gap-1 sm:w-64">
              <span className="text-[11px] font-medium text-faint">Run</span>
              <Pick value={run} onChange={(v) => go({ run: v || null })} aria-label="Run" options={[{ value: "", label: "Every run" }, ...runOptions(null, run, seenRuns).map((r) => ({ value: r, label: r }))]} />
            </label>
          </div>
          {listOff ? <p className="text-[12px] text-faint">Not read.</p> : list ? <DeliverablesListView list={list} selected={selected} onSelect={setSelected} /> : <p className="text-[12px] text-faint">Reading the deliverables…</p>}
        </Section>
        <Section title="Registers" meta={registers && !registersOff ? `${registers.count} on record` : undefined}>
          {registersUnbuilt ? (
            <p className="text-[12px] text-faint" data-not-built="registers" title={registersFailed}>
              Registers are not built yet.
            </p>
          ) : registersOff ? <Failure what="The registers could not be read" message={registersFailed} /> : registers ? <RegistersView list={registers} selected={register} onSelect={setRegister} /> : <p className="text-[12px] text-faint">Reading the registers…</p>}
        </Section>
      </div>
      {selected && <DeliverableModal key={selected} id={selected} title={selectedTitle} onClose={closeDeliverable} />}
      {register && <RegisterModal key={register} name={register} onClose={closeRegister} />}
    </div>
  );
}

/** The runs already seen, then those a deliverable in `list` names, then the run on the address: each once, in that order. */
function runOptions(list: DeliverableList | null, run: string, seen: readonly string[] = []): string[] {
  const runs = (list?.deliverables ?? []).map((d) => d.run).filter((r): r is string => typeof r === "string" && r !== "");
  return [...new Set([...seen, ...runs, ...(run ? [run] : [])])];
}

export function DeliverablesView() {
  return (
    <Suspense>
      <DeliverablesPage />
    </Suspense>
  );
}
