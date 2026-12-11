"use client";
import { Failure } from "./pending";

import { useState } from "react";
import { Button, Mono, Status, Tag } from "./ui";
import { DrillLink, DrillModal } from "./drill";
import { PeerRow, meOf, usePeers } from "./peers";
import { useSession } from "@/lib/use-session";
import { GroupHeader } from "./page-tabs";
import { RunSourceTag } from "./run-source";
import { useNow } from "./gate-form";
import { hueFor } from "@/lib/hue";
import { useResource, type Resource } from "@/lib/data/resource";
import { looksLikeRecordId } from "@/lib/api/l5";
import { BREAKERS, breakersOf, closeBreaker, type BreakerOpening, type BreakerOpeningMore, type BreakersRead } from "@/lib/api/l7b";
import { breakerTarget, closesText, endedText, openBreakers, openingLine, spanText, thresholdsLine, whyText, type OpenBreaker } from "@/lib/breakers";

/**
 * The estate's breakers (`GET /api/breakers`, agentfactory/control/breakers.py):
 * breakers on the tools that act outside, across every run on every worker.
 * A tool whose calls fail too many times in a row, or that is called too
 * often across the estate within the window, is cut off for the cooldown:
 * every run is refused a call of it until then. After a cooldown that ran
 * out on its own, the first call is a probe, and a failure there opens it
 * again at once.
 *
 * The view: what is open now, each with the opening behind it and when it
 * closes on its own; the thresholds every breaker is judged by, which are
 * the deployment's settings (changing them by policy is not built); and the
 * newest openings, how each ended. Closing one by hand (`DELETE
 * /api/breakers/{name}`) needs the configure permission and is on the audit
 * trail; a viewer reads all of it.
 */

const WHY_TONE: Record<string, "err" | "warn"> = { calls: "warn", failures: "err", probe: "err" };

function RunLink({ run }: { run: string }) {
  if (!run) return <span className="text-ghost">—</span>;
  return looksLikeRecordId(run) ? (
    <DrillLink href={`/runs?id=${encodeURIComponent(run)}`} className="focusable min-w-0 rounded-sm font-mono text-[10.5px] [overflow-wrap:anywhere] text-dim hover:underline">
      {run}
    </DrillLink>
  ) : (
    <Mono className="min-w-0 text-[10.5px] [overflow-wrap:anywhere] text-faint">{run}</Mono>
  );
}

function TargetTag({ name }: { name: string }) {
  const t = breakerTarget(name);
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <Tag tone={t.kind === "peer" ? "run" : "neutral"}>{t.kind === "peer" ? "peer" : "tool"}</Tag>
      {t.kind === "peer" ? (
        <DrillLink
          href={`/configuration#peer-${encodeURIComponent(t.label)}`}
          title={`Peer ${t.label}`}
          size="lg"
          modal={() => <PeerDrill id={t.label} />}
          className="focusable min-w-0 rounded-sm font-mono text-[12px] font-semibold [overflow-wrap:anywhere] text-fg hover:underline"
        >
          {t.label}
        </DrillLink>
      ) : (
        <Mono className="min-w-0 text-[12px] font-semibold [overflow-wrap:anywhere] text-fg">{t.label}</Mono>
      )}
    </span>
  );
}

/**
 * A peer as the registry holds it (`GET /api/peers`), in a drill-down: its own registry row from Configuration,
 * with the row's actions and their permissions. The breakers and the Control room's partner list open it.
 */
export function PeerDrill({ id }: { id: string }) {
  const { peers, twoPerson, error, refresh } = usePeers();
  const { session } = useSession();
  if (peers === null) return <p className="px-4 py-3 text-[11.5px] text-faint">Reading the peer registry…</p>;
  const peer = peers.find((p) => p.id === id);
  return (
    <div className="flex flex-col">
      {error && <Failure className="m-4" what="The peer registry could not be read" message={error} />}
      {peer ? (
        <PeerRow peer={peer} twoPerson={twoPerson} me={meOf(session)} onChanged={refresh} />
      ) : (
        !error && <p className="px-4 py-3 text-[12px] text-faint">{id} is not in the peer registry.</p>
      )}
    </div>
  );
}

/** One breaker open now: what it guards, why it opened, when it closes on its own, and the close by hand. */
export function OpenBreakerRow({ breaker: b, now, onClosed, onRefresh }: { breaker: OpenBreaker; now: number; onClosed: (name: string) => void; onRefresh: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const o = b.opening;
  const target = breakerTarget(b.name);
  const close = async () => {
    setBusy(true);
    setError("");
    try {
      await closeBreaker(b.name);
      setConfirming(false);
      onClosed(b.name);
    } catch (e) {
      setError((e as Error).message);
      // Closed elsewhere, or on its own (404): read the view again.
      onRefresh();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="relative flex flex-col gap-2 border-b border-line bg-err-bg/30 px-4 py-3 last:border-0">
      <span className="absolute inset-y-0 left-0 w-[3px] bg-err" aria-hidden />
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <TargetTag name={b.name} />
        <Tag tone="err" solid>
          Open
        </Tag>
        {o && (
          <span title={o.why} className="inline-flex">
            <Tag tone={WHY_TONE[o.why] ?? "warn"}>{whyText(o.why)}</Tag>
          </span>
        )}
        <span className="tnum font-mono text-[10.5px] text-faint" title={`until ${b.until}`}>
          {closesText(b.until, now)}
        </span>
        <span className="grow" />
        <Button size="sm" variant="solid" tone="ink" permission="configure" onClick={() => setConfirming(true)}>
          Close by hand
        </Button>
      </div>
      {/* The close by hand asks first, in a dialog over the row: a refusal stays in it, with the service's reason. */}
      {confirming && (
        <DrillModal title={`Close the breaker on ${target.kind === "peer" ? `the peer ${target.label}` : target.label}?`} size="md" onClose={() => !busy && setConfirming(false)}>
          <div className="flex flex-col gap-3 p-4">
            <p className="text-[12.5px] leading-[1.55] text-warn">Every run may call it again at once.</p>
            {o && <p className="text-[11.5px] leading-[1.5] text-dim">{openingLine(o)}.</p>}
            {error && <p className="text-[11.5px] leading-[1.5] text-err">{error}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button size="sm" variant="solid" tone="err" disabled={busy} onClick={() => setConfirming(false)}>
                Keep it open
              </Button>
              <Button size="sm" variant="solid" tone="ink" permission="configure" loading={busy} onClick={close}>
                Close now
              </Button>
            </div>
          </div>
        </DrillModal>
      )}
      {o ? (
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-dim">
          <span>{openingLine(o)}.</span>
          <span className="text-faint">Seen on</span>
          <RunLink run={o.run} />
          {o.agent && <span className="text-faint">of {o.agent}</span>}
          {o.source && <RunSourceTag run={{ source: o.source }} />}
        </span>
      ) : (
        <span className="text-[11px] text-faint">Opening not in the list.</span>
      )}
      {error && (<span className="text-[11.5px] text-err">{error}</span>)}
    </div>
  );
}

/** The recent openings, newest first, and how each ended. */
export function OpeningsTable({ openings, now }: { openings: (BreakerOpening & Partial<BreakerOpeningMore>)[]; now: number }) {
  if (!openings.length) return <p className="px-4 py-3 text-[11.5px] text-faint">No breaker has opened on this estate.</p>;
  return (
    // Below 640px each opening is a card of label: value lines. Above, fixed column shares: a long tool name or run ID wraps whole inside its cell.
    <div className="af-scroll-x af-stack">
      <table className="w-full table-fixed border-collapse text-[11.5px]">
        <thead>
          <tr className="border-b border-line text-left text-[10.5px] text-faint">
            <th className="w-[26%] px-4 py-2 font-medium">Breaker</th>
            <th className="w-[22%] px-3 py-2 font-medium">Why</th>
            <th className="w-[15%] px-3 py-2 font-medium">Opened</th>
            <th className="w-[17%] px-3 py-2 font-medium">Ended</th>
            <th className="w-[20%] px-3 py-2 font-medium">Seen on</th>
          </tr>
        </thead>
        <tbody>
          {openings.map((o) => (
            <tr key={`${o.name}@${o.opened_at}`} className="border-b border-line align-top last:border-0">
              <td className="px-4 py-2 [overflow-wrap:anywhere]" data-label="">
                <TargetTag name={o.name} />
              </td>
              <td
                data-label="Why"
                className="px-3 py-2"
                title={`Judged by: ${o.calls ? `${o.calls} calls in ${spanText(o.window_s)}` : "calls off"}; ${o.failures ? `${o.failures} failures in a row` : "failures off"}; open ${spanText(o.cooldown_s)}`}
              >
                <span className="flex flex-col gap-0.5">
                  <span className={o.why === "calls" ? "text-warn" : "text-err"}>{whyText(o.why)}</span>
                  <span className="text-[10.5px] text-faint">{openingLine(o)}</span>
                </span>
              </td>
              <td data-label="Opened" className="tnum px-3 py-2 font-mono text-[10.5px] text-dim">{o.opened_at.replace("T", " ").replace(/Z$/, " UTC")}</td>
              <td data-label="Ended" className="px-3 py-2 [&>span]:items-baseline [&>span]:whitespace-normal">{o.open ? <Status tone="err">{closesText(o.until, now)}</Status> : <span className="text-[11px] text-faint">{endedText(o, now)}</span>}</td>
              <td data-label="Seen on" className="px-3 py-2 [overflow-wrap:anywhere]">
                <span className="flex min-w-0 flex-col gap-0.5">
                  <RunLink run={o.run} />
                  <span className="text-[10.5px] text-faint">
                    {o.agent || "—"}
                    {o.source ? ` · ${o.source}` : ""}
                  </span>
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The view's body, from one read: presentational, so tests render it from a captured view. */
export function BreakersBody({ view, now, onClosed, onRefresh }: { view: BreakersRead; now: number; onClosed: (name: string) => void; onRefresh: () => void }) {
  const open = openBreakers(view);
  const t = view.thresholds;
  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
      <div className="flex min-w-0 flex-col gap-4">
        <section className="flex flex-col overflow-hidden rounded-md border border-line bg-surface">
          <div data-hue={hueFor("breaker refusals")} className="flex flex-wrap items-center gap-2 border-b border-line bg-raise/55 px-4 py-2.5">
            <span className="text-[12px] font-semibold">Open now</span>
            <span className="text-[11px] text-faint">{open.length ? `${open.length} open · calls refused until closed` : "none"}</span>
          </div>
          {open.map((b) => (
            <OpenBreakerRow key={b.name} breaker={b} now={now} onClosed={onClosed} onRefresh={onRefresh} />
          ))}
          {open.length === 0 && <p className="px-4 py-3 text-[11.5px] text-faint">No estate breaker is open.</p>}
        </section>
        <section className="flex flex-col overflow-hidden rounded-md border border-line bg-surface">
          <div data-hue={hueFor("activity")} className="flex flex-wrap items-center gap-2 border-b border-line bg-raise/55 px-4 py-2.5">
            <span className="text-[12px] font-semibold">Recent openings</span>
            <span className="text-[11px] text-faint">{view.openings.length ? `newest first; the ${view.openings.length} most recent${view.truncated ? ", older ones not listed" : ""}` : "newest first"}</span>
          </div>
          <OpeningsTable openings={view.openings} now={now} />
        </section>
      </div>
      <section className="flex flex-col overflow-hidden rounded-md border border-line bg-surface">
        <div data-hue={hueFor("control thresholds")} className="flex flex-wrap items-center gap-2 border-b border-line bg-raise/55 px-4 py-2.5">
          <span className="text-[12px] font-semibold">Thresholds</span>
        </div>
        <div className="grid grid-cols-2 gap-px bg-line">
          {[
            { k: "Calls in the window", v: t.calls ? String(t.calls) : "off" },
            { k: "Window", v: spanText(t.window_s) },
            { k: "Failures in a row", v: t.failures ? String(t.failures) : "off" },
            { k: "Open for", v: spanText(t.cooldown_s) },
          ].map((f) => (
            <div key={f.k} className="flex flex-col gap-0.5 bg-surface px-4 py-2.5">
              <span className="text-[10.5px] text-ghost">{f.k}</span>
              <span className="tnum text-[16px] leading-none font-semibold text-fg">{f.v}</span>
            </div>
          ))}
        </div>
        <p className="border-t border-line px-4 py-2.5 text-[11.5px] leading-[1.55] text-dim">{thresholdsLine(t)}</p>
        <p className="border-t border-line px-4 py-2.5 text-[11px] leading-[1.55] text-faint">
          Set by <Mono className="text-[10.5px]">BREAKER_FAILURES</Mono>, <Mono className="text-[10.5px]">BREAKER_CALLS</Mono>, <Mono className="text-[10.5px]">BREAKER_WINDOW_SECONDS</Mono>,{" "}
          <Mono className="text-[10.5px]">BREAKER_COOLDOWN_SECONDS</Mono>; 0 turns one off.
        </p>
      </section>
    </div>
  );
}


/** How often the breakers view asks again while the tab is visible (CONTRACTS.md section 4 row 12: live views every 5 s). */
export const BREAKERS_POLL_MS = 5000;

/**
 * The breakers view through the shell's read hook: read on load, then every 5 s while the tab is visible, paused while
 * it is hidden and read once when it is visible again; the timer goes with the page.
 */
export function useBreakersView(): Resource<BreakersRead> {
  return useResource<BreakersRead>(BREAKERS.view().path, breakersOf, { pollMs: BREAKERS_POLL_MS });
}

export function Breakers() {
  const now = useNow();
  const read = useBreakersView();
  const view = read.data ?? null;
  // A failed read, or an address this service does not serve: the service's own sentence, never an empty view.
  const error = read.status === "error" || read.status === "unavailable" ? (read.error?.text ?? "") : "";
  const load = read.reload;
  const [notice, setNotice] = useState("");
  const open = view ? Object.keys(view.open).length : 0;
  return (
    <div className="mx-auto w-full max-w-[1520px] px-5 py-7" data-hue="red">
      <GroupHeader group="resilience" tab="breakers" meta={view && <Status tone={open ? "err" : "ok"}>{open ? `${open} open` : "none open"}</Status>}>
        Tools cut off after too many failures or calls, across every run.
      </GroupHeader>
      {error && <Failure className="mt-4" what="The breakers could not be read" message={error} />}
      {notice && <p className="mt-4 text-[12px] text-ok">{notice}</p>}
      <div className="mt-5">
        {view ? (
          <BreakersBody
            view={view}
            now={now}
            onClosed={(name) => {
              const t = breakerTarget(name);
              setNotice(`Breaker on ${t.kind === "peer" ? `the peer ${t.label}` : t.label} closed.`);
              load();
            }}
            onRefresh={load}
          />
        ) : (
          // A view that could not be read: the failure above says why; nothing is drawn as if it were read.
          error ? (
            <p className="text-[12px] text-faint">Not read.</p>
          ) : (
            <p className="text-[12px] text-faint">Reading the breakers…</p>
          )
        )}
      </div>
    </div>
  );
}
