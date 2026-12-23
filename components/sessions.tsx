"use client";

import { Suspense, useCallback, useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { Button, Status, Tag, TableScroll } from "./ui";
import { Checkbox } from "./forms";
import { EmptyState } from "./overlays";
import { PageHeader } from "./section";
import { Chips, FilterBar, SearchBox } from "./filters";
import { NotConnected, NotConnectedNote, useDoor } from "./pending";
import { LiveKeys, ago } from "./identity-shared";
import { whenFull } from "./dataset-parts";
import { Affected, KIND_WORD, STATE_TONE, SessionDetail, SessionGlyph, SessionState, clientWord, consequence, consequences, endedLine, isEndable, isLive, kindWord, sameWord, targetWord, until, whoLine } from "./sessions-parts";
import { ConfirmModal, DrillModal } from "./drill";
import { useSession } from "@/lib/use-session";
import { notBuiltOf } from "@/lib/not-built";
import { SESSION_KINDS, SESSION_STATES, ask, refusalField, type Door, type LiveKey, type Session, type SessionKind, type SessionList, type SessionState as State, type SessionsEnded } from "@/lib/api/pending";

/**
 * Sessions: every connection to this deployment, and who is behind it
 * (`GET /api/sessions`).
 *
 * A person coming in through Google's proxy, an agent calling with an API key
 * or a workload token, and a run's use of a tool server (the record the tool
 * host writes after each call: the platform holds nothing open to a server,
 * so such a session cannot be ended; removing the server from the registry
 * stops its calls). The fields the platform names in `not_built` (a session's
 * address and its activity) are said to be not built. A row opens the
 * session in a modal over the list (the address does not change; an address
 * that names `?id=` opens it on arrival); a session, or a selection of them, can be ended by
 * someone who administers access, after a question that says what ending
 * does: a person is held out until an administrator lets them back, a key is
 * revoked, a service's tokens issued until now are refused. No row is ever
 * made up.
 */

const COLUMNS = ["Who", "Kind", "Client", "Connected to", "Started", "Last active", "Ends", "State"];
/** Columns the table leaves out until there is room for them beside the sidebar; the session's modal and the stacked rows below 1024 px keep them. */
const WIDE_ONLY: Record<string, string> = { Client: "max-xl:hidden", Started: "max-2xl:hidden", Ends: "max-2xl:hidden" };

type Ending = { what: "sessions"; rows: Session[] } | { what: "client"; registration: string; client: string; rows: Session[] };
type Notice = { tone: "ok" | "err" | "warn"; text: string; keys?: LiveKey[] } | { door: Door };

function matches(s: Session, term: string): boolean {
  if (!term) return true;
  return [s.principal.name, s.principal.email, s.principal.id, s.owner?.name, s.owner?.email].some((v) => (v ?? "").toLowerCase().includes(term));
}

const seenAt = (s: Session): number => Date.parse(s.last_seen_at || s.started_at) || 0;

function SessionsPage() {
  const params = useSearchParams();
  /** The session open in a modal. An address naming `?id=` opens it on arrival; a click never writes the address. */
  const [selectedId, setSelectedId] = useState<string | null>(() => params.get("id"));
  const { answer, reload } = useDoor<SessionList>("sessions");
  const { session: me } = useSession();
  const [kind, setKind] = useState<SessionKind | "">("");
  const [states, setStates] = useState<State[]>([]);
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [ending, setEnding] = useState<Ending | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  // One clock reading per mount: "in 12m" must not move while the page is open.
  const [now] = useState(() => Date.now());

  const open = useCallback((id: string | null) => setSelectedId(id), []);

  const pending = answer?.state === "pending";
  const connected = answer?.state === "ok";
  const all = useMemo(() => (answer?.state === "ok" && Array.isArray(answer.data?.sessions) ? answer.data.sessions : []), [answer]);
  const counts = answer?.state === "ok" ? answer.data?.counts : undefined;
  const countOf = (k: SessionKind): number => counts?.[k] ?? all.filter((s) => s.kind === k).length;
  /** What the platform names as not built on this read: a kind among them is never counted as zero. */
  const unbuilt = useMemo(() => (answer?.state === "ok" ? notBuiltOf(answer.data) : []), [answer]);
  const kindUnbuilt = (k: SessionKind): boolean => unbuilt.includes(k);

  const isMine = useCallback((s: Session) => s.kind === "person" && Boolean(me?.sub) && s.principal.id === me?.sub, [me]);
  const canEnd = useCallback((s: Session) => isEndable(s) && !isMine(s), [isMine]);

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    return all
      .filter((s) => (!kind || s.kind === kind) && (!states.length || states.includes(s.state)) && matches(s, term))
      .sort((a, b) => Number(isLive(b)) - Number(isLive(a)) || seenAt(b) - seenAt(a));
  }, [all, kind, states, q]);

  const filters = (kind ? 1 : 0) + states.length + (q.trim() ? 1 : 0);
  const clear = () => {
    setKind("");
    setStates([]);
    setQ("");
  };

  // The selection is what is ticked and still endable: a session that ended on a later read drops out.
  const endable = shown.filter(canEnd);
  const selection = all.filter((s) => picked.includes(s.id) && canEnd(s));
  const allTicked = endable.length > 0 && endable.every((s) => picked.includes(s.id));
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const row = selectedId ? all.find((s) => s.id === selectedId) ?? null : null;
  const issuedTo = (registration: string | undefined): Session[] => (registration ? all.filter((s) => s.client.registration === registration && isLive(s)) : []);

  const end = async () => {
    if (!ending || busy) return;
    setBusy(true);
    const ids = ending.rows.map((s) => s.id);
    const a =
      ending.what === "client"
        ? await ask<SessionsEnded>("sessionsEnd", { body: { client: ending.registration } })
        : ids.length === 1
          ? await ask<SessionsEnded>("sessionEnd", { params: { id: ids[0] } })
          : await ask<SessionsEnded>("sessionsEnd", { body: { ids } });
    setBusy(false);
    const was = ending;
    setEnding(null);
    if (a.state === "pending") return setNotice({ door: a.door });
    if (a.state === "error") {
      // A batch refused part way names what it ended before the refusal; nothing else changed.
      const before = refusalField(a, "ended");
      const endedFirst = Array.isArray(before) ? before.filter((x): x is string => typeof x === "string") : [];
      const names = endedFirst.map((id) => was.rows.find((r) => r.id === id)).filter(Boolean).map((r) => r!.principal.name || r!.principal.id);
      setPicked((p) => p.filter((id) => !endedFirst.includes(id)));
      setNotice({ tone: "err", text: endedFirst.length ? `${a.message}. Ended before the refusal: ${names.join(", ")}; the rest were not ended.` : a.message });
      if (endedFirst.length) reload();
      return;
    }
    setPicked((p) => p.filter((id) => !ids.includes(id)));
    const one = was.rows.length === 1 ? was.rows[0] : null;
    setNotice({
      tone: was.rows.some((r) => r.kind === "person") ? "warn" : "ok",
      text:
        was.what === "client"
          ? `The registration of ${was.client} and its sessions were ended.`
          : one
            ? endedLine(one)
            : `${ids.length.toLocaleString("en-GB")} sessions were ended.`,
      keys: was.rows.some((r) => r.kind === "person") ? (a.data?.live_keys ?? []) : undefined,
    });
    reload();
  };

  const noticeText: ReactNode = notice ? "door" in notice ? <NotConnectedNote door={notice.door} /> : notice.text : null;
  /** What the last action came to: on the page, and in the session modal too, which would otherwise hide it. */
  const noticeBar = notice && (
    <div className="relative flex flex-wrap items-center gap-3 overflow-hidden rounded-lg border border-line bg-surface py-2.5 pr-3 pl-4 elev-1">
      {"tone" in notice && (
        <>
          <span className={`absolute inset-y-0 left-0 w-[3px] ${notice.tone === "err" ? "bg-err" : notice.tone === "warn" ? "bg-warn" : "bg-ok"}`} />
          <Status tone={notice.tone}>{notice.tone === "err" ? "Refused" : "Done"}</Status>
        </>
      )}
      <span className="min-w-0 basis-[420px] grow text-[12.5px] leading-[1.5] text-fg">{noticeText}</span>
      <Button size="sm" variant="solid" tone="neutral" onClick={() => setNotice(null)}>
        Dismiss
      </Button>
      {"keys" in notice && notice.keys && <LiveKeys keys={notice.keys} onRevoked={reload} />}
    </div>
  );

  const kindTabs: { id: SessionKind | ""; label: string; count: number; off?: string }[] = [
    { id: "", label: "All", count: SESSION_KINDS.filter((k) => !kindUnbuilt(k)).reduce((n, k) => n + countOf(k), 0) },
    ...SESSION_KINDS.map((k) => ({
      id: k,
      label: KIND_WORD[k].many,
      count: countOf(k),
      off: kindUnbuilt(k) ? `Not built: the platform names ${k} as not built, so no ${KIND_WORD[k].one.toLowerCase()} connection is held or listed.` : undefined,
    })),
  ];

  return (
    <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-4 px-5 py-7">
      <PageHeader
        title="Sessions"
        action={
          <Button size="sm" variant="solid" tone="neutral" onClick={reload} loading={answer === null}>
            Read again
          </Button>
        }
      >
        Every connection to this deployment, and who is behind it.
      </PageHeader>

      {noticeBar}

      {/* filters: kind, search, state */}
      <div className={`flex flex-col gap-2 rounded-lg border border-line bg-surface px-4 py-3 elev-1 ${connected ? "" : "pointer-events-none opacity-60"}`} aria-disabled={!connected || undefined}>
        <FilterBar count={filters} onClear={clear}>
          <span role="radiogroup" aria-label="Kind of session" className="af-no-scrollbar inline-flex h-9 max-w-full items-center gap-px overflow-x-auto rounded-md border border-line bg-raise p-px sm:h-8">
            {kindTabs.map((t) => (
              <button
                key={t.id || "all"}
                type="button"
                role="radio"
                aria-checked={kind === t.id}
                aria-disabled={t.off ? true : undefined}
                disabled={Boolean(t.off)}
                title={t.off}
                onClick={() => setKind(t.id)}
                className={`focusable inline-flex h-full items-center gap-1.5 rounded-sm px-2.5 text-[12px] whitespace-nowrap transition-colors ${
                  t.off ? "cursor-not-allowed text-ghost" : kind === t.id ? "cursor-pointer bg-surface font-medium text-fg shadow-[var(--shadow-1)]" : "cursor-pointer text-faint hover:text-dim"
                }`}
              >
                {t.label}
                {connected && (t.off ? <span className="text-[10.5px] text-faint">not built</span> : <span className="tnum font-mono text-[10.5px] text-faint">{t.count.toLocaleString("en-GB")}</span>)}
              </button>
            ))}
          </span>
          <SearchBox value={q} onChange={setQ} placeholder="Search by person or agent" width="w-[260px]" />
          <Chips
            label="State"
            onToggle={(v) => setStates((cur) => (cur.includes(v as State) ? cur.filter((x) => x !== v) : [...cur, v as State]))}
            items={SESSION_STATES.map((st) => ({
              value: st,
              label: st.charAt(0).toUpperCase() + st.slice(1),
              active: states.includes(st),
              count: connected ? all.filter((s) => s.state === st && (!kind || s.kind === kind)).length : undefined,
              tone: STATE_TONE[st] === "ok" ? "ok" : STATE_TONE[st] === "warn" ? "warn" : STATE_TONE[st] === "err" ? "err" : undefined,
            }))}
          />
        </FilterBar>
      </div>

      {/* the list */}
      <section className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1">
        <div className="flex min-h-[44px] flex-wrap items-center gap-2 border-b border-line bg-raise/55 px-4 py-2">
          <span className="text-[12.5px] font-semibold tracking-[-0.005em]">Sessions on this deployment</span>
          <span className="tnum text-[11px] text-faint">{answer === null ? "reading…" : connected ? (filters ? `${shown.length} of ${all.length}` : all.length.toLocaleString("en-GB")) : ""}</span>
          {/* Below 1024 the rows stack and the header row with its select-all is not drawn: it is offered here instead. */}
          {endable.length > 0 && (
            // The padding widens what a finger can hit around the 16 px box; a tap on it ticks the box.
            <span
              className="-my-2 ml-1 py-2 pr-1 lg:hidden"
              onClick={(e) => {
                if (e.target !== e.currentTarget) return;
                const on = !allTicked;
                setPicked((p) => (on ? [...new Set([...p, ...endable.map((s) => s.id)])] : p.filter((id) => !endable.some((s) => s.id === id))));
              }}
            >
              <Checkbox
                label="Select all"
                checked={allTicked}
                indeterminate={!allTicked && endable.some((s) => picked.includes(s.id))}
                onChange={(on) => setPicked((p) => (on ? [...new Set([...p, ...endable.map((s) => s.id)])] : p.filter((id) => !endable.some((s) => s.id === id))))}
              />
            </span>
          )}
          {selection.length > 0 && (
            <>
              <span className="grow" />
              <span className="tnum text-[11.5px] text-dim">{selection.length.toLocaleString("en-GB")} selected</span>
              <Button size="sm" variant="solid" tone="neutral" onClick={() => setPicked([])}>
                Clear selection
              </Button>
              <Button size="sm" variant="solid" tone="err" permission="iam" onClick={() => setEnding({ what: "sessions", rows: selection })}>
                End {selection.length === 1 ? "session" : `${selection.length.toLocaleString("en-GB")} sessions`}
              </Button>
            </>
          )}
        </div>
        <TableScroll stack="md" className="af-list af-list-tall">
          <table className="w-full min-w-[720px] border-collapse text-left text-[12px]">
            <thead>
              <tr className="border-b border-line">
                <th className="w-9 py-2 pr-1 pl-4">
                  {endable.length > 0 && (
                    <Checkbox
                      aria-label="Select every session shown that can be ended"
                      checked={allTicked}
                      indeterminate={!allTicked && endable.some((s) => picked.includes(s.id))}
                      onChange={(on) => setPicked((p) => (on ? [...new Set([...p, ...endable.map((s) => s.id)])] : p.filter((id) => !endable.some((s) => s.id === id))))}
                    />
                  )}
                </th>
                {COLUMNS.map((c) => (
                  <th key={c} className={`px-3 py-2 text-[10.5px] font-medium whitespace-nowrap text-faint ${WIDE_ONLY[c] ?? ""}`}>
                    {c}
                  </th>
                ))}
                <th className="py-2 pr-4 pl-3" />
              </tr>
            </thead>
            <tbody>
              {shown.map((s) => {
                const mine = isMine(s);
                const live = isLive(s);
                return (
                  <tr key={s.id} onClick={() => open(s.id)} className={`cursor-pointer border-b border-line align-top transition-colors last:border-0 hover:bg-raise/50 ${selectedId === s.id ? "bg-raise/50" : ""}`}>
                    <td className="py-2.5 pr-1 pl-4 max-lg:hidden" onClick={(e) => e.stopPropagation()}>
                      {canEnd(s) && <Checkbox aria-label={`Select the session of ${s.principal.name || s.principal.id}`} checked={picked.includes(s.id)} onChange={() => toggle(s.id)} />}
                    </td>
                    <td data-label="" className="px-3 py-2.5 lg:max-w-[190px] xl:max-w-[240px]">
                      <span className="flex items-start gap-2.5">
                        {canEnd(s) && (
                          <span
                            className="-m-2 p-2 pt-2.5 lg:hidden"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (e.target === e.currentTarget) toggle(s.id);
                            }}
                          >
                            <Checkbox aria-label={`Select the session of ${s.principal.name || s.principal.id}`} checked={picked.includes(s.id)} onChange={() => toggle(s.id)} />
                          </span>
                        )}
                        <SessionGlyph session={s} />
                        <span className="flex min-w-0 flex-col">
                          <span className="flex min-w-0 items-center gap-1.5">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                open(s.id);
                              }}
                              title={s.principal.name || s.principal.id}
                              className={`focusable min-w-0 cursor-pointer truncate rounded-sm text-left text-[12.5px] font-medium hover:underline ${live ? "text-fg" : "text-dim"}`}
                            >
                              {s.principal.name || s.principal.id}
                            </button>
                            {mine && <Tag>you</Tag>}
                          </span>
                          <span className="truncate text-[10.5px] text-faint" title={whoLine(s)}>{whoLine(s)}</span>
                        </span>
                      </span>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-dim">{kindWord(s.kind)}</td>
                    <td className={`px-3 py-2.5 lg:max-w-[180px] ${WIDE_ONLY.Client}`}>
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate text-fg" title={s.client.name}>{s.client.name}</span>
                        {!sameWord(s.client.name, clientWord(s.client.kind)) && <span className="truncate text-[10.5px] text-faint">{clientWord(s.client.kind)}</span>}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 lg:max-w-[160px] xl:max-w-[190px]">
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate text-fg" title={s.target.name}>{s.target.name}</span>
                        {!sameWord(s.target.name, targetWord(s.target.kind)) && <span className="truncate text-[10.5px] text-faint">{targetWord(s.target.kind)}</span>}
                      </span>
                    </td>
                    <td className={`tnum px-3 py-2.5 whitespace-nowrap text-dim ${WIDE_ONLY.Started}`} title={whenFull(s.started_at)}>
                      {ago(s.started_at, now)}
                    </td>
                    <td className="tnum px-3 py-2.5 whitespace-nowrap text-dim" title={whenFull(s.last_seen_at)}>
                      {s.last_seen_at ? ago(s.last_seen_at, now) : <span className="text-ghost">not recorded</span>}
                    </td>
                    <td className={`tnum px-3 py-2.5 whitespace-nowrap text-dim ${WIDE_ONLY.Ends}`} title={whenFull(s.expires_at)}>
                      {s.expires_at ? until(s.expires_at, now) : <span className="text-ghost">no end recorded</span>}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <SessionState state={s.state} />
                    </td>
                    <td data-label="" className="py-2 pr-4 pl-3 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      {canEnd(s) && (
                        <Button size="sm" variant="solid" tone="err" permission="iam" onClick={() => setEnding({ what: "sessions", rows: [s] })}>
                          End session
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableScroll>
        {answer === null && <p className="px-4 py-4 text-[12px] text-faint">Reading the sessions…</p>}
        {pending && (
          <div className="p-4">
            <NotConnected door={answer.door} />
          </div>
        )}
        {answer?.state === "error" && <div className="p-4">{<p className="rounded-md border border-err/40 bg-surface px-3 py-2 text-[11.5px] leading-[1.5] text-err">The sessions could not be read: {answer.message}</p>}</div>}
        {connected && all.length === 0 && (
          <div className="p-4">
            <EmptyState title="No sessions" detail="People and agents appear from their first request." />
          </div>
        )}
        {connected && all.length > 0 && shown.length === 0 && (
          <p className="flex flex-wrap items-center gap-3 px-4 py-4 text-[12px] text-faint">
            No session matches these filters.
            <Button size="sm" variant="solid" tone="neutral" onClick={clear}>
              Clear filters
            </Button>
          </p>
        )}
      </section>

      {selectedId && connected && (
        <DrillModal
          title={row ? row.principal.name || row.principal.id : "Session"}
          subtitle={row ? `${kindWord(row.kind)} · ${row.client.name} to ${row.target.name}` : selectedId}
          size="md"
          onClose={() => open(null)}
          actions={
            row && isEndable(row) && !isMine(row) ? (
              <>
                {row.client.registration && (
                  <Button
                    size="sm"
                    variant="solid"
                    tone="err"
                    permission="iam"
                    onClick={() => row.client.registration && setEnding({ what: "client", registration: row.client.registration, client: row.client.name, rows: issuedTo(row.client.registration) })}
                  >
                    End the client&rsquo;s registration
                  </Button>
                )}
                <Button size="sm" variant="solid" tone="err" permission="iam" onClick={() => setEnding({ what: "sessions", rows: [row] })}>
                  End session
                </Button>
              </>
            ) : undefined
          }
        >
          {noticeBar && <div className="border-b border-line p-3">{noticeBar}</div>}
          {row ? (
            <SessionDetail key={row.id} session={row} now={now} mine={isMine(row)} issuedToClient={issuedTo(row.client.registration)} notBuilt={unbuilt} />
          ) : (
            <p className="px-4 py-3 text-[12px] text-dim">No session with this id is in the list.</p>
          )}
        </DrillModal>
      )}

      {ending && (
        <ConfirmModal permission="iam"
          loading={busy}
          onGo={end}
          onClose={() => !busy && setEnding(null)}
          title={
            ending.what === "client"
              ? `End the registration of ${ending.client}?`
              : ending.rows.length === 1
                ? `End the session of ${ending.rows[0].principal.name || ending.rows[0].principal.id}?`
                : `End ${ending.rows.length.toLocaleString("en-GB")} sessions?`
          }
          go={ending.what === "client" ? "End registration" : ending.rows.length === 1 ? "End session" : `End ${ending.rows.length.toLocaleString("en-GB")} sessions`}
        >
          <Affected rows={ending.rows} />
          <span className="text-[12.5px] leading-[1.55] text-dim">
            {ending.what === "client"
              ? `Ends ${ending.rows.length === 1 ? "one live session" : `${ending.rows.length.toLocaleString("en-GB")} live sessions`}; ${ending.client} must register again.`
              : ending.rows.length === 1
                ? consequence(ending.rows[0])
                : consequences(ending.rows)}
          </span>
        </ConfirmModal>
      )}
    </div>
  );
}

export function SessionsView() {
  return (
    <Suspense>
      <SessionsPage />
    </Suspense>
  );
}
