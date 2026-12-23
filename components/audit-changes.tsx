"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Button, Mono, Status } from "./ui";
import { Card, CardHead } from "./kit/primitives";
import { Chips } from "./filters";
import { useDrill } from "./drill";
import { Fact } from "./access/parts";
import { readAuditEvents, unavailableText, type AuditEvent } from "@/lib/api/access-ui";
import { stamp } from "@/lib/when";
import { movedIn } from "@/lib/audit-moved";
import { useSession } from "@/lib/use-session";

/**
 * The audit trail's changes, newest first (`GET /api/audit/events`, permission audit.read): a page at a time, all or only what was
 * refused; a row opens the event. `fallback` is what a person without audit.read sees instead (the people door's latest events, which
 * the identity permission opens), so nobody who read the changes before loses them. Reading only.
 */
export function AuditChanges({ fallback }: { fallback: ReactNode }) {
  const { can, loaded } = useSession();
  /** Known not to read the trail: the older list at once, with no refused request on the record. */
  const other = loaded && !can("audit.read") && can("identity");
  const [refused, setRefused] = useState(false);
  const [events, setEvents] = useState<AuditEvent[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [count, setCount] = useState(0);
  const [problem, setProblem] = useState("");
  const [barred, setBarred] = useState(false);
  const [more, setMore] = useState(false);
  const drill = useDrill();

  useEffect(() => {
    if (!loaded || other) return;
    let live = true;
    void readAuditEvents({ refused }).then((r) => {
      if (!live) return;
      if (r.state === "ok") {
        setEvents(r.data.events);
        setNext(r.data.next);
        setCount(r.data.count);
        setProblem("");
      } else if (r.state === "error" && r.status === 403) setBarred(true);
      else setProblem(r.state === "unavailable" ? unavailableText(r) : r.message);
    });
    return () => {
      live = false;
    };
  }, [refused, loaded, other]);

  if (barred || other) return <>{fallback}</>;

  const older = async () => {
    if (!next) return;
    setMore(true);
    const r = await readAuditEvents({ refused, before: next });
    setMore(false);
    if (r.state === "ok") {
      setEvents((e) => [...(e ?? []), ...r.data.events]);
      setNext(r.data.next);
      setProblem("");
    } else setProblem(r.state === "unavailable" ? unavailableText(r) : r.message);
  };
  const pick = (v: string) => {
    if ((v === "refused") === refused) return;
    setEvents(null);
    setRefused(v === "refused");
  };
  return (
    <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-3 px-5 py-5">
      <Chips label="Show" onToggle={pick} items={[{ value: "all", label: "Everything", active: !refused }, { value: "refused", label: "Refused only", active: refused }]} />
      <Card>
        <CardHead title="Changes" sub={events ? `${events.length.toLocaleString("en-GB")} of ${count.toLocaleString("en-GB")}` : undefined} />
        {!events && !problem && <p className="px-[18px] py-3 text-[12.5px] text-faint">Reading the audit trail…</p>}
        {problem && <p className="px-[18px] py-3 text-[12.5px] text-err">The audit trail could not be read: {problem}</p>}
        {events?.length === 0 && <p className="px-[18px] py-3 text-[12.5px] text-faint">{refused ? "Nothing has been refused." : "Nothing has been recorded yet."}</p>}
        {events?.map((e) => (
          <AuditRow key={e.id} e={e} onOpen={() => drill.open(<AuditDetail e={e} />, { title: actionWords(e.action), subtitle: `${e.actor} · ${stamp(e.at) || e.at}`, size: "md" })} />
        ))}
        {next && events && (
          <div className="px-[18px] py-3">
            <Button size="sm" variant="solid" tone="neutral" loading={more} onClick={() => void older()}>
              Older
            </Button>
          </div>
        )}
      </Card>
      {drill.element}
    </div>
  );
}

/** The trail's action as a line starts ("knowledge source added" as "Knowledge source added"). */
export const actionWords = (action: string): string => (action ? action[0].toUpperCase() + action.slice(1) : "Not recorded");

/** A change to the evidence found after it was made (alerts/raised.py `TAMPER_FOUND`): it went through, and nobody allowed it. */
const HAPPENED = "evidence changed or removed";
export const allowedWords = (e: Pick<AuditEvent, "action" | "allowed">): string => (e.action === HAPPENED ? "No, but it happened" : e.allowed ? "Yes" : "No");

export function AuditRow({ e, onOpen }: { e: AuditEvent; onOpen: () => void }) {
  const call = `${e.method} ${e.path}`.trim();
  return (
    <button type="button" onClick={onOpen} className="focusable flex w-full cursor-pointer flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-line px-[18px] py-2 text-left last:border-0 hover:bg-raise/40" data-audit-event={e.id}>
      <span className="w-[250px] max-w-full shrink-0">
        <Status tone={e.allowed && e.action !== HAPPENED ? "neutral" : "err"}>{actionWords(e.action)}</Status>
      </span>
      <span className="flex min-w-0 grow basis-[220px] items-baseline gap-x-3 text-[12px]">
        <span className="w-[230px] max-w-[45%] shrink-0 truncate text-fg">{e.actor}</span>
        {call && <Mono className="min-w-0 truncate text-[10.5px] text-faint">{call}</Mono>}
      </span>
      <span className="tnum ml-auto shrink-0 text-[11px] text-faint">{stamp(e.at) || e.at}</span>
    </button>
  );
}

export function AuditDetail({ e }: { e: AuditEvent }) {
  return (
    <div className="flex flex-col p-4">
      <Fact k="Allowed">{allowedWords(e)}</Fact>
      {typeof e.detail.says === "string" && <Fact k="What happened">{e.detail.says}</Fact>}
      <Fact k="Who">{e.actor}</Fact>
      {e.subject && <Fact k="About">{e.subject}</Fact>}
      {e.permission && <Fact k="Permission">{e.permission}</Fact>}
      {e.path && <Fact k="Request">{`${e.method} ${e.path}`.trim()}</Fact>}
      {e.requestId && <Fact k="Request id">{e.requestId}</Fact>}
      {typeof e.detail.limit === "string" && <Fact k="Limit">{e.detail.limit}</Fact>}
      {movedIn(e).map((m) => (
        <Fact key={m.path} k={m.label}>
          <span data-moved={m.path}>
            {m.from} <span className="text-faint">→</span> {m.to}
          </span>
        </Fact>
      ))}
      {Object.keys(e.detail).length > 0 && (
        <details className="pt-2 text-[12px]">
          <summary className="focusable cursor-pointer text-dim">What was recorded</summary>
          <pre className="mt-2 max-h-[320px] overflow-auto rounded-sm border border-line bg-canvas p-2 text-[11px] whitespace-pre-wrap">{JSON.stringify(e.detail, null, 2)}</pre>
        </details>
      )}
    </div>
  );
}
