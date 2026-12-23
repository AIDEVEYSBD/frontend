"use client";
import { Failure } from "./pending";
import { Named } from "./named";
import { nameOf } from "@/lib/names";
import { useOwnApp } from "@/lib/own-app";

import { useCallback, useEffect, useState } from "react";
import { Button, Mono, RUN_STATE, Status, Tag, type Tone } from "./ui";
import { KillDialog } from "./kill-dialog";
import { RunSourceTag } from "./run-source";
import { RunAuthorityPanel } from "./run-authority";
import { DrillLink, DrillModal } from "./drill";
import { DoorError } from "@/lib/api/l5";
import { listPeers, type Peer } from "@/lib/api/l7b";
import { PEER_STATUS_META } from "@/lib/peers";
import { getRunTree, killRefusalOf, killRun, type KillReceipt, type KillRefusal, type Reached, type RunTree, type TreeNode } from "@/lib/api/l7";
import {
  alreadySummary,
  byAgentRows,
  deliveryText,
  figuresLine,
  fmtCount,
  fmtUsd,
  inFlightNodes,
  isRecordReached,
  killByText,
  killSummary,
  listedDiffers,
  nodeHref,
  nodeKindLabel,
  nodeLinkText,
  peerCancelLine,
  peerTaskLine,
  reachedKindLabel,
  reachedStateText,
  refusalLine,
  treeRows,
  treeSummary,
  type TreeRow,
} from "@/lib/run-tree";

/**
 * The run tree: one trace, from the orchestrator down (phase L7,
 * `GET /api/runs/{id}/tree`).
 *
 * An orchestrator's work is spread over records (child runs a worker or an
 * attached agent's SDK ran, a peer's report sharing the trace), in-process
 * sub-runs that live in its own journal, and tasks handed to peers. The
 * panel draws all of it as one outline under the root, each node with its
 * own figures (nothing counted twice) and, where it set anything off, the
 * total under it; the header carries the rollup to the orchestrator, and
 * where the refusals happened. Only a record opens: its run card over the
 * page, whose Open page goes to the run; a sub-run and a peer task are shown,
 * never linked. A row's authority opens over the page too. A replayed run whose tree still has
 * runs in flight offers the kill that reaches them (the door answers
 * `delivery: tree` when the run itself has ended). Shown in the theater
 * under both views, the transcript and the agents board.
 */

/**
 * One read of a run's tree shared by every panel that asks within `SHARE_MS` (the limits strip and the tree itself open
 * together on the run page): one request instead of one per panel. A failed read is not kept.
 */
const SHARE_MS = 1500;
const shared = new Map<string, { at: number; read: ReturnType<typeof getRunTree> }>();

export function sharedRunTree(runId: string, now = Date.now()): ReturnType<typeof getRunTree> {
  const hit = shared.get(runId);
  if (hit && now - hit.at < SHARE_MS) return hit.read;
  const read = getRunTree(runId);
  shared.set(runId, { at: now, read });
  read.catch(() => shared.get(runId)?.read === read && shared.delete(runId));
  return read;
}

export function useRunTree(runId: string | undefined, live: boolean) {
  const [tree, setTree] = useState<RunTree | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState(0);
  /** `fresh`: a read asked for after a change (a kill), never answered from another panel's read. */
  const load = useCallback((fresh = false) => {
    if (!runId) return;
    (fresh ? getRunTree(runId) : sharedRunTree(runId))
      .then((t) => {
        setTree(t);
        setError("");
        setStatus(200);
      })
      .catch((e) => {
        setError((e as Error).message);
        setStatus(e instanceof DoorError ? e.status : 0);
      });
  }, [runId]);
  // A tree the platform does not build (501) is asked once: it is not read again every few seconds.
  const notBuilt = status === 501;
  const moving = !notBuilt && (live || (tree ? inFlightNodes(tree).length > 0 : false));
  useEffect(() => {
    if (!runId) return;
    const first = setTimeout(() => load(), 0);
    // While anything in the tree moves, read it again; a settled tree is read once.
    const id = moving ? setInterval(() => load(), 3000) : undefined;
    return () => {
      clearTimeout(first);
      if (id) clearInterval(id);
    };
  }, [runId, moving, load]);
  const reload = useCallback(() => load(true), [load]);
  return { tree, error, status, reload };
}

const STATE_TONE = (s: string): Tone => RUN_STATE[s]?.tone ?? (s === "starting" ? "run" : s === "completed" ? "ok" : s === "failed" || s === "refused" ? "err" : s === "working" || s === "submitted" ? "run" : "neutral");
const STATE_WORD = (s: string): string => (RUN_STATE[s] ? RUN_STATE[s].label : s || "unknown");

const KIND_TONE: Record<TreeNode["kind"], Tone> = { run: "neutral", sub_run: "queue", peer: "run" };

/** The guide lines and the elbow of one row, drawn with borders so they line up at any font size. */
function Guides({ row }: { row: TreeRow }) {
  if (row.level === 0) return null;
  return (
    <span className="flex shrink-0 self-stretch" aria-hidden>
      {row.guides.map((on, i) => (
        <span key={i} className={`relative w-4 shrink-0 ${on ? "before:absolute before:inset-y-0 before:left-[7px] before:border-l before:border-line-strong" : ""}`} />
      ))}
      <span className={`relative w-4 shrink-0 before:absolute before:top-0 before:left-[7px] before:h-[13px] before:w-[8px] before:rounded-bl-[3px] before:border-b before:border-l before:border-line-strong ${row.last ? "" : "after:absolute after:top-[13px] after:bottom-0 after:left-[7px] after:border-l after:border-line-strong"}`} />
    </span>
  );
}

function NodeRow({ row }: { row: TreeRow }) {
  const n = row.node;
  const href = nodeHref(n);
  const title = n.kind === "peer" ? n.agent : n.agent || n.run;
  // A run something else started ran under what its caller handed it: its
  // row opens to that authority. The root started under nobody's, and a
  // peer's task runs under the peer's own.
  const inherits = n.parent !== null && n.kind !== "peer";
  const own = useOwnApp();
  const [authority, setAuthority] = useState(false);
  const closeAuthority = useCallback(() => setAuthority(false), []);
  return (
    <div className={`flex min-w-0 items-stretch gap-0 px-3 ${row.asked ? "bg-run-bg/50" : ""}`}>
      <Guides row={row} />
      <div className="flex min-w-0 grow flex-wrap items-center gap-x-3 gap-y-0.5 border-b border-line/70 py-1.5">
        <span className="flex min-w-0 grow basis-[260px] items-center gap-2">
          <span title={nodeLinkText(n)} className="inline-flex shrink-0">
            <Tag tone={KIND_TONE[n.kind]}>{nodeKindLabel(n)}</Tag>
          </span>
          {href ? (
            <DrillLink href={href} className="focusable min-w-0 truncate rounded-sm text-[12.5px] font-semibold text-fg hover:underline">
              {title}
            </DrillLink>
          ) : (
            <span className="min-w-0 truncate text-[12.5px] font-semibold text-fg" title={nodeLinkText(n)}>
              {title}
            </span>
          )}
          <span className="tnum font-mono hidden min-w-0 truncate text-[10px] text-ghost sm:inline">{n.kind === "peer" ? (n.peer?.task_id ? `task ${n.peer.task_id}` : "no task id") : n.run}</span>
          <RunSourceTag run={{ source: n.source }} />
          {n.source === "worker" && <span className="tnum font-mono text-[10px] text-faint">worker</span>}
          {row.asked && <Tag tone="run" solid>this run</Tag>}
        </span>
        <Status tone={STATE_TONE(n.state)}>{STATE_WORD(n.state)}</Status>
        <span className="tnum font-mono text-[10.5px] text-dim" title="This node's own figures: its own entries only">
          {n.kind === "peer" && n.peer
            ? `${n.peer.calls} call${n.peer.calls === 1 ? "" : "s"}${n.peer.tools.length ? ` (${n.peer.tools.join(", ")})` : ""}${n.peer.refused ? ` · ${n.peer.refused} refused` : ""}${n.peer.failed ? ` · ${n.peer.failed} failed` : ""} · ${n.peer.replied ? "replied" : "no reply read"}`
            : figuresLine(n)}
          {n.estimated && <span className="text-warn"> · estimated</span>}
        </span>
        {row.descendants > 0 && (
          <span className={`tnum font-mono text-[10.5px] ${n.total.refusals ? "text-err" : "text-faint"}`} title="This node and everything under it">
            with {row.descendants} under it: {fmtUsd(n.total.cost)} · {fmtCount(n.total.tokens)} tokens{n.total.refusals ? ` · ${n.total.refusals} refusal${n.total.refusals === 1 ? "" : "s"}` : ""}
          </span>
        )}
        {n.listed && listedDiffers(n) && (
          <span className="tnum font-mono text-[10.5px] text-faint" title="This record's row in the runs list: its whole journal, its in-process sub-runs folded in">
            in the runs list: {figuresLine(n.listed)}
          </span>
        )}
        {n.kind === "peer" && n.peer?.cancel && (
          <span className="w-full min-w-0 pl-0.5 text-[10.5px] leading-[1.45] text-dim" title="The kill's signed tasks/cancel reached the peer, and this is its answer">
            {peerCancelLine(n.peer)}
          </span>
        )}
        {inherits && !own && (
          <Button size="sm" variant="solid" tone="neutral" onClick={() => setAuthority(true)}>
            Authority
          </Button>
        )}
        {n.error && <span className="w-full truncate pl-0.5 text-[10.5px] text-err" title={n.error}>{n.error}</span>}
        {inherits && authority && (
          // Go to page is the run's own page, left out on the row of the run already open.
          <DrillModal title={`Authority ${title} ran under`} subtitle={n.run} size="lg" href={row.asked ? undefined : (href ?? undefined)} onClose={closeAuthority}>
            <div className="p-4">
              <RunAuthorityPanel run={n.run} />
            </div>
          </DrillModal>
        )}
      </div>
    </div>
  );
}

/** One row a kill reached, or (under `already`) one an earlier kill is still stopping. */
function ReachedRow({ r }: { r: Reached }) {
  // A run stopped because it depended on the one named (a caller waiting on it, or a sibling): `depth` -1 or 0, drawn at the left edge.
  const dependent = r.dependent;
  const peerTask = r.kind === "peer_task" || r.delivery.startsWith("a2a");
  const peer = r.peer || r.agent;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-0.5 border-b border-line/70 px-4 py-1.5 last:border-b-0" style={{ paddingLeft: 16 + Math.max(0, Math.min(6, dependent ? 0 : r.depth)) * 16 }}>
      <Tag tone={r.kind === "sub_run" ? "queue" : r.kind === "job" ? "warn" : peerTask ? (r.delivery === "a2a" ? "run" : "err") : dependent ? "warn" : "neutral"}>{reachedKindLabel(r, dependent)}</Tag>
      {peerTask && peer ? (
        <DrillLink
          href={`/configuration#peer-${encodeURIComponent(peer)}`}
          title={peer}
          subtitle="In the peer registry"
          size="md"
          modal={() => <PeerBody id={peer} />}
          className="focusable rounded-sm text-[12px] font-medium text-fg hover:underline"
        >
          {peer}
        </DrillLink>
      ) : (
        <span className="text-[12px] font-medium text-fg">{r.agent ? <Named id={r.agent} /> : "—"}</span>
      )}
      {isRecordReached(r) ? (
        <DrillLink href={`/runs?id=${encodeURIComponent(r.run)}`} className="focusable min-w-0 truncate rounded-sm font-mono text-[10.5px] text-dim hover:underline">
          {r.run}
        </DrillLink>
      ) : (
        <span className="tnum font-mono min-w-0 truncate text-[10.5px] text-faint" title={r.run}>
          {r.kind === "job" ? `job ${r.run}` : peerTask && r.task_id ? `task ${r.task_id}` : r.run}
        </span>
      )}
      <span className="min-w-0 grow text-[11px] text-faint">{r.kill ? `stopping on the kill ${killByText(r.kill)}${r.kill.at ? ` at ${r.kill.at.replace("T", " ").replace(/\.\d+Z$|Z$/, " UTC")}` : ""}` : deliveryText(r.delivery)}</span>
      <span className="tnum font-mono text-[10px] text-ghost">{reachedStateText(r)}</span>
      {peerTask && r.delivery === "a2a" && r.answered_state !== null && r.state && r.state !== r.answered_state && (
        <span className="tnum font-mono text-[10px] text-ghost" title="The task's last state as this side saw it, before the cancel">
          last seen {r.state}
        </span>
      )}
      {peerTask && r.delivery !== "a2a" && !r.kill && (
        <span className="w-full min-w-0 text-[10.5px] leading-[1.45] break-words text-err" title={peerTaskLine(r)}>
          {r.error || "the peer did not confirm the cancel"}
        </span>
      )}
    </li>
  );
}

/** A peer a kill reached, as the registry holds it: its address, status, classes and last card fetch. */
function PeerBody({ id }: { id: string }) {
  const [got, setGot] = useState<{ peer: Peer | null; error: string } | null>(null);
  useEffect(() => {
    let live = true;
    listPeers()
      .then((r) => live && setGot({ peer: r.peers.find((p) => p.id === id) ?? null, error: "" }))
      .catch((e: Error) => live && setGot({ peer: null, error: e.message }));
    return () => {
      live = false;
    };
  }, [id]);
  if (!got) return <p className="p-4 text-[12px] text-faint">Reading the peer registry…</p>;
  if (got.error) return <div className="p-4"><Failure what="The peer registry could not be read" message={got.error} /></div>;
  const p = got.peer;
  if (!p) return <p className="p-4 text-[12px] text-faint">No peer {id} is in the registry.</p>;
  const meta = PEER_STATUS_META[p.status];
  const row = (k: string, v: React.ReactNode) => (
    <>
      <dt className="text-faint">{k}</dt>
      <dd className="min-w-0 break-words text-fg">{v}</dd>
    </>
  );
  return (
    <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1.5 p-4 text-[12px]">
      {row("Name", p.label || p.id)}
      {row("Status", <span title={meta?.means} className="inline-flex"><Tag tone={meta?.tone ?? "neutral"} solid={meta?.alarming}>{meta?.label ?? p.status}</Tag></span>)}
      {row("Address", <Mono className="text-[11px]">{p.url || "—"}</Mono>)}
      {row("Calls in as", <Mono className="text-[11px]">{p.agent ? <Named id={p.agent} /> : "—"}</Mono>)}
      {row("Returns", p.data_class || "undeclared")}
      {row("May be handed", p.max_data_class ? `up to ${p.max_data_class}` : "no limit here")}
      {row("Registered", `${p.added_by || "—"}${p.added_at ? `, ${p.added_at.replace("T", " ").slice(0, 16)}` : ""}`)}
      {row(
        "Last card fetch",
        p.last_fetch ? (
          <span className={p.last_fetch.ok ? "text-fg" : "text-err"}>
            {p.last_fetch.ok ? "fetched" : `failed: ${p.last_fetch.error || "no reason recorded"}`}
            {p.last_fetch.at ? `, ${p.last_fetch.at.replace("T", " ").slice(0, 16)}` : ""}
          </span>
        ) : (
          "never fetched"
        ),
      )}
    </dl>
  );
}

/**
 * Whom a kill reached and how: the receipt `POST /api/runs/{id}/kill`
 * answers. A task a run in the tree handed a peer is a row of its own
 * (`peer_task`): the peer by its registry id, opening its registry row over the page, the
 * task's id at the peer, and, when the signed cancel did not reach it, why.
 * What an earlier kill is still stopping (`already`) is listed apart, with
 * that kill: nothing was thrown at it again.
 */
export function KillReceiptView({ receipt, onDismiss }: { receipt: KillReceipt; onDismiss?: () => void }) {
  return (
    <div className="flex flex-col border-t border-err/40 bg-surface">
      <div className="flex flex-wrap items-center gap-2 px-4 py-2">
        <Status tone="err">Kill requested</Status>
        <span className="min-w-0 grow text-[11.5px] leading-[1.5] text-dim">{killSummary(receipt)}</span>
        {receipt.kill.reason && <span className="text-[10.5px] text-faint">reason: {receipt.kill.reason}</span>}
        {onDismiss && (
          <Button size="sm" variant="solid" tone="neutral" onClick={onDismiss}>
            Dismiss
          </Button>
        )}
      </div>
      {receipt.already.length > 0 && (
        <div className="flex flex-col border-t border-line">
          <span className="px-4 pt-1.5 text-[10.5px] text-faint">Already stopping on an earlier kill</span>
          <ul className="max-h-[120px] overflow-y-auto">
            {receipt.already.map((r) => (
              <ReachedRow key={`already:${r.kind}:${r.run}`} r={r} />
            ))}
          </ul>
        </div>
      )}
      {receipt.reached.length > 0 && (
        <ul className="max-h-[180px] overflow-y-auto border-t border-line">
          {receipt.reached.map((r) => (
            <ReachedRow key={`${r.kind}:${r.run}`} r={r} />
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * A kill that reached nothing new (409 `KillRefused`): the tree is already
 * being stopped. Shown as that, never as an error: who killed it and why,
 * and what is still unwinding.
 */
export function KillAlreadyView({ refusal, onDismiss }: { refusal: KillRefusal; onDismiss?: () => void }) {
  return (
    <div className="flex flex-col border-t border-warn/50 bg-surface">
      <div className="flex flex-wrap items-center gap-2 px-4 py-2">
        <Status tone="warn">Already being stopped</Status>
        <span className="min-w-0 grow text-[11.5px] leading-[1.5] text-dim" title={refusal.error}>
          {alreadySummary(refusal)}
        </span>
        {onDismiss && (
          <Button size="sm" variant="solid" tone="neutral" onClick={onDismiss}>
            Dismiss
          </Button>
        )}
      </div>
      {refusal.already.length > 0 && (
        <ul className="max-h-[180px] overflow-y-auto border-t border-line">
          {refusal.already.map((r) => (
            <ReachedRow key={`${r.kind}:${r.run}`} r={r} />
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * The tree itself: the outline under the root, and the rollup by agent.
 * Presentational, so tests render it from a captured tree.
 */
export function RunTreeBody({ tree, footer }: { tree: RunTree; footer?: React.ReactNode }) {
  const rows = treeRows(tree);
  const agents = byAgentRows(tree);
  const asked = tree.nodes.find((n) => n.run === tree.asked);
  const root = tree.nodes.find((n) => n.run === tree.root);
  return (
    <div className="grid max-h-[300px] min-h-0 gap-px overflow-y-auto border-t border-line bg-line lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0 bg-surface">
        {tree.asked !== tree.root && (
          <p className="border-b border-line px-4 py-1.5 text-[11px] text-faint">
            Orchestrator:{" "}
            <DrillLink href={`/runs?id=${encodeURIComponent(tree.root)}`} className="focusable rounded-sm font-mono text-[10.5px] text-dim hover:underline">
              {root?.agent ? `${nameOf(root.agent)} · ${tree.root}` : tree.root}
            </DrillLink>
            {asked ? ` · this run is ${asked.depth} level${asked.depth === 1 ? "" : "s"} below` : ""}
          </p>
        )}
        {rows.map((r) => (
          <NodeRow key={r.node.run} row={r} />
        ))}
        {tree.truncated && <p className="px-4 py-1.5 text-[11px] text-warn">The tree has more than {tree.count} nodes; the rest are left out.</p>}
      </div>
      <div className="flex min-w-0 flex-col bg-surface">
        <div className="flex flex-col gap-0.5 border-b border-line px-4 py-2">
          <span className="text-[11px] font-semibold text-dim">Rolled up to the orchestrator</span>
          <span className="tnum font-mono text-[11px] text-fg">{figuresLine(tree.rollup)}</span>
          <span className={`text-[11px] ${tree.rollup.refusals ? "text-err" : "text-faint"}`}>{refusalLine(tree)}</span>
        </div>
        <table className="w-full border-collapse text-[11px]">
          <thead>
            <tr className="border-b border-line text-left text-[10px] text-faint">
              <th className="px-4 py-1 font-medium">By agent</th>
              <th className="px-1 py-1 text-right font-medium">nodes</th>
              <th className="px-1 py-1 text-right font-medium">cost</th>
              <th className="px-1 py-1 text-right font-medium">tools</th>
              <th className="px-4 py-1 pl-1 text-right font-medium">refused</th>
            </tr>
          </thead>
          <tbody>
            {agents.map((a) => (
              <tr key={a.key} className="border-b border-line/70 last:border-b-0">
                <td className="max-w-[140px] truncate px-4 py-1 text-fg" title={a.key}>
                  {a.label}
                  {a.peer && <span className="text-faint"> (peer)</span>}
                </td>
                <td className="tnum px-1 py-1 text-right text-dim">{a.nodes}</td>
                <td className="tnum px-1 py-1 text-right text-dim">{fmtUsd(a.cost)}</td>
                <td className="tnum px-1 py-1 text-right text-dim">{a.tool_calls}</td>
                <td className={`tnum px-4 py-1 pl-1 text-right ${a.refusals ? "font-semibold text-err" : "text-dim"}`}>{a.refusals}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {footer}
      </div>
    </div>
  );
}

export function RunTreePanel({ runId, live }: { runId?: string; live: boolean }) {
  const { tree, error, status, reload } = useRunTree(runId, live);
  const [open, setOpen] = useState<boolean | null>(null);
  const [killAsk, setKillAsk] = useState(false);
  const [killing, setKilling] = useState(false);
  const [receipt, setReceipt] = useState<KillReceipt | null>(null);
  const [already, setAlready] = useState<KillRefusal | null>(null);
  const [killError, setKillError] = useState("");
  if (!runId) return null;
  // Open by itself when there is a tree to show; a run alone stays a line.
  const shown = open ?? Boolean(tree && tree.count > 1);
  const moving = tree ? inFlightNodes(tree) : [];
  const offerKill = Boolean(tree && !live && moving.length > 0);

  return (
    <div className="shrink-0 border-t border-line bg-surface" data-hue="indigo">
      {killAsk && tree && (
        <KillDialog
          title={tree.asked === tree.root ? "Kill what is still running in this tree?" : "Kill this run and what it set off?"}
          what={`${moving.length} node${moving.length === 1 ? " is" : "s are"} still in flight under ${tree.asked}. Each stops before its next model or tool call.`}
          confirm="Kill the tree"
          onClose={() => setKillAsk(false)}
          onConfirm={(reason) => {
            setKillAsk(false);
            setKilling(true);
            setKillError("");
            setAlready(null);
            killRun(tree.asked, reason)
              .then((r) => {
                setReceipt(r);
                reload();
              })
              .catch((e) => {
                const refusal = killRefusalOf(e);
                if (refusal?.already.length) {
                  setAlready(refusal);
                  reload();
                } else setKillError((e as Error).message);
              })
              .finally(() => setKilling(false));
          }}
        />
      )}
      <button type="button" onClick={() => setOpen(!shown)} aria-expanded={shown} className="focusable flex w-full flex-wrap items-center gap-x-2 gap-y-0.5 px-4 py-1.5 text-left hover:bg-raise/40">
        <span className="grid size-3.5 shrink-0 place-items-center text-dim transition-transform" style={{ transform: shown ? "rotate(90deg)" : "none" }} aria-hidden>
          <svg viewBox="0 0 16 16" width="9" height="9" fill="none">
            <path d="M5.5 3.5 10.5 8l-5 4.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
        <span className="text-[11.5px] font-medium">Run tree</span>
        <span className={`min-w-0 text-[10.5px] ${tree && tree.rollup.refusals ? "text-err" : "text-faint"}`}>
          {tree ? treeSummary(tree) : error ? (status === 501 ? "not built" : status === 403 ? "not visible to this key" : status === 404 ? "no record of this run yet" : "could not be read") : "reading the tree…"}
        </span>
        {moving.length > 0 && <Status tone="run">{moving.length} in flight</Status>}
        <span className="grow" />
        {tree?.trace_id && <span className="tnum font-mono text-[10px] text-ghost">trace {tree.trace_id}</span>}
      </button>
      {shown && !tree && error && (
        <div className="px-4 pb-3">
          <Failure what="The run tree could not be read" message={error} />
        </div>
      )}
      {shown && tree && (
        <RunTreeBody
          tree={tree}
          footer={
            <>
              {offerKill && (
                <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-line px-4 py-2">
                  <span className="min-w-0 grow text-[11px] text-faint">{moving.length} still in flight under this run.</span>
                  <Button size="sm" variant="solid" tone="err" permission="run" loading={killing} onClick={() => setKillAsk(true)}>
                    {tree.asked === tree.root ? "Kill the tree" : "Kill this branch"}
                  </Button>
                </div>
              )}
              {killError && <p className="border-t border-line px-4 py-1.5 text-[11px] text-err">{killError}</p>}
            </>
          }
        />
      )}
      {receipt && <KillReceiptView receipt={receipt} onDismiss={() => setReceipt(null)} />}
      {already && <KillAlreadyView refusal={already} onDismiss={() => setAlready(null)} />}
    </div>
  );
}
