"use client";
import { Failure } from "./pending";

import { useMemo, useState, type ReactNode } from "react";
import {
  CLASS_LABEL,
  GATEWAY_PATH,
  autonomyLabel,
  patchApplication,
  type Activity,
  type Application,
  type AnswerMode,
  type ApplicationClass,
  type Policy,
} from "@/lib/api/l4";
import { agentHref } from "@/lib/agent-link";
import { useMachineOrigin } from "@/lib/use-session";
import { machineAddress, machineLine } from "@/lib/site";
import { GroupHeader } from "./page-tabs";
import { Button, Mono, Status, TableScroll, Tag } from "./ui";
import { DrillLink, RecordModal, useDrill } from "./drill";
import { SearchBox } from "./filters";
import { usePageFacts } from "./assistant";
import { useApplicationsRegister } from "./onboarding/use-applications";

/**
 * The applications register: the chatbots and RAG apps registered here, and
 * the agents deployed here beside them, in one list.
 *
 * A chatbot or RAG app is onboarded through the onboarding wizard
 * (/onboarding), which registers it with its policy and use case and shows
 * its key once. It calls models through the gateway with that key, and the
 * gateway holds every call to the policy and journals it. A deployed agent
 * is listed here and governed on the Agents page; its calls are runs.
 *
 * The figures beside a registered application (last seen, cost, controls
 * fired over 30 days) are read from its own metrics and conversations
 * addresses, two reads an application. They are read when its row is opened
 * or on "Read 30-day activity", never on load, so the first load does not grow
 * with the register; until then they read "not read", never 0. A cost is null
 * when its calls had no price set, and says so.
 */

const CLASS_TONE: Record<ApplicationClass, "queue" | "ok" | "run" | "warn"> = { chatbot: "queue", rag: "ok", agent: "run", multi_agent: "warn" };

function ago(iso: string | null, now: number): string {
  if (!iso) return "never";
  const mins = Math.round((now - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const h = Math.round(mins / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

export const money = (c: number) => (c === 0 ? "$0.00" : c < 0.01 ? `$${c.toFixed(6).replace(/0+$/, "")}` : c < 100 ? `$${c.toFixed(2)}` : `$${Math.round(c).toLocaleString("en-GB")}`);

/** A cost the service answered: a sum, or "no price set" when every call in it was unpriced. Unpriced calls beside a sum are named. */
export function costLine(cost: number | null, unpriced: number): string {
  if (cost === null) return unpriced ? "no price set" : "unknown";
  return unpriced ? `${money(cost)} + ${unpriced} unpriced` : money(cost);
}

/** How a chatbot may answer a person in the console's chat (the policy's `answers`); the choices and what they mean. */
export const ANSWER_OPTIONS: { value: AnswerMode; label: string }[] = [
  { value: "text", label: "Text" },
  { value: "blocks", label: "Text and blocks" },
];
export const ANSWERS_HINT = "Blocks: tiles, tables, charts or steps, checked before they are shown.";

/** A policy in one line: data class, models, rate, budget. */
export function policyLine(p: Policy): string {
  const rate = p.rate_per_minute === null ? "no rate limit" : `${p.rate_per_minute}/min`;
  const budget = p.budget ? `${money(p.budget.amount_usd)} a ${p.budget.period}` : "no budget";
  return `${p.data_class} · ${rate} · ${budget}`;
}

export function Applications() {
  const [now] = useState(() => Date.now());
  const { apps, notBuilt, error, setError, activity, asking, load, readActivity } = useApplicationsRegister();
  const [cls, setCls] = useState<ApplicationClass | "">("");
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState("");
  const machine = useMachineOrigin();
  const gateway = machineAddress(machine, GATEWAY_PATH);
  // A row's Open and Agent buttons show its card over the register; the card's Open page goes on to its page.
  const drill = useDrill();
  const openRecord = (href: string) => drill.open((close) => <RecordModal href={href} onClose={close} />);

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (apps ?? []).filter((a) => (!cls || a.class === cls) && (!term || a.name.toLowerCase().includes(term) || a.id.toLowerCase().includes(term) || a.owner.toLowerCase().includes(term)));
  }, [apps, cls, q]);

  const registered = (apps ?? []).filter((a) => a.source === "application");
  const count = (c: ApplicationClass) => (apps ?? []).filter((a) => a.class === c).length;
  const blocked = registered.filter((a) => a.blocked).length;
  const known = registered.map((a) => activity[a.id]).filter((a): a is Activity => Boolean(a) && !a.unknown);
  // Asked and not yet answered; everything else without a known figure (not asked, or its read failed) is "not read".
  const pending = registered.filter((a) => asking[a.id] && !activity[a.id]).length;
  const unread = registered.length - known.length - pending;
  const fired = known.reduce((s, a) => s + a.controls_fired, 0);
  const priced = known.filter((a) => a.cost !== null);
  const cost = priced.reduce((s, a) => s + (a.cost ?? 0), 0);
  const unpriced = known.reduce((s, a) => s + a.unpriced, 0);
  // The register could not be read: the page says so and counts nothing.
  const off = Boolean(error) && (apps?.length ?? 0) === 0;

  usePageFacts({
    applications: off ? "not read" : apps ? apps.length : "loading",
    byClass: apps ? Object.fromEntries((["chatbot", "rag", "agent", "multi_agent"] as ApplicationClass[]).map((c) => [c, count(c)])) : null,
    blocked,
    controlsFired30d: pending ? "reading" : unread && !known.length ? "not read" : fired,
    spend30d: pending ? "reading" : unread && !known.length ? "not read" : { priced_usd: cost, unpriced_calls: unpriced, unreadable_applications: unread },
    filter: cls || null,
  });

  const toggleBlock = async (a: Application) => {
    setBusy(a.id);
    try {
      await patchApplication(a.id, { blocked: !a.blocked });
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  };

  const tiles: { id: ApplicationClass | "blocked" | "fired" | "cost"; label: string; value: string; sub: string; tone?: "warn" | "err" }[] = [
    { id: "chatbot", label: "Chatbots", value: apps ? String(count("chatbot")) : "…", sub: "registered, through the gateway" },
    { id: "rag", label: "RAG apps", value: apps ? String(count("rag")) : "…", sub: "registered, through the gateway" },
    { id: "agent", label: "Agents", value: apps ? String(count("agent")) : "…", sub: "deployed on the Agents page" },
    { id: "multi_agent", label: "Multi-agent systems", value: apps ? String(count("multi_agent")) : "…", sub: "deployed agents that start sub-runs" },
    { id: "blocked", label: "Blocked", value: apps ? String(blocked) : "…", sub: "the gateway refuses every call", tone: blocked ? "err" : undefined },
    { id: "fired", label: "Controls fired", value: apps && !pending ? (unread && !known.length ? "not read" : fired.toLocaleString("en-GB")) : "…", sub: unread ? `last 30 days · ${unread} not read` : "last 30 days, refusals and screening hits", tone: fired ? "warn" : undefined },
    {
      id: "cost",
      label: "Spend",
      // An application whose metrics were not read is left out of the sum and named; none read is "not read", never $0.00.
      value: apps && !pending ? (unread && !known.length ? "not read" : priced.length || !unpriced ? money(cost) : "no price set") : "…",
      sub: [
        "last 30 days",
        unpriced ? `${unpriced} call${unpriced === 1 ? "" : "s"} with no price set` : "",
        unread ? `${unread} not read` : "",
      ].filter(Boolean).join(" · ") + (unpriced || unread ? "" : ", registered applications"),
      tone: unread ? "warn" : undefined,
    },
  ];

  return (
    <div className="min-h-full" data-hue="blue">
      <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-5 px-5 py-7">
        <GroupHeader
          group="agents"
          tab="applications"
          actions={
            <>
              <Button size="sm" variant="solid" tone="neutral" loading={pending > 0} disabled={!registered.length} onClick={() => readActivity(registered.map((a) => a.id))}>
                Read 30-day activity
              </Button>
              <Button size="sm" variant="solid" tone="ink" permission="configure" href="/workloads?onboard=1&kind=application">
                Onboard an application
              </Button>
            </>
          }
        >
          Chatbots and RAG apps registered here, and the agents deployed here.
        </GroupHeader>

        {error && <Failure what="The applications register could not be read" message={error} />}

        {/* ── the band ── */}
        <div className="grid grid-cols-2 overflow-hidden rounded-md border border-line bg-surface sm:grid-cols-4 xl:grid-cols-7">
          {tiles.map((t, i) => {
            const isClass = t.id === "chatbot" || t.id === "rag" || t.id === "agent" || t.id === "multi_agent";
            const active = isClass && cls === t.id;
            return (
              <div
                key={t.id}
                role="button"
                tabIndex={0}
                onClick={() => {
                  if (t.id === "chatbot" || t.id === "rag" || t.id === "agent" || t.id === "multi_agent") setCls(cls === t.id ? "" : t.id);
                  else setCls("");
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    (e.currentTarget as HTMLElement).click();
                  }
                }}
                aria-pressed={active}
                className={`focusable -mr-px -mb-px flex min-w-0 cursor-pointer flex-col gap-1 border-r border-b border-line px-3 py-2.5 text-left transition-colors ${i === tiles.length - 1 && tiles.length % 2 === 1 ? "col-span-2 xl:col-span-1" : ""} ${active ? "bg-raise/80" : "hover:bg-raise/50"}`}
              >
                {/* The figure stays plain; a tone is a dot beside the label. */}
                <span className="flex min-w-0 items-center gap-1.5 text-[10.5px] text-faint">
                  {t.tone && !off && <span aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ background: `var(--color-${t.tone})` }} />}
                  <span className="truncate">{t.label}</span>
                </span>
                {off ? (
                  <span className="flex h-[22px] items-center text-[12px] text-faint">Not read</span>
                ) : (
                  <span className="tnum text-[22px] leading-none font-semibold tracking-[-0.02em] text-fg">{t.value}</span>
                )}
                <span className="line-clamp-2 text-[10px] leading-[1.35] break-words text-ghost" title={t.sub}>{t.sub}</span>
              </div>
            );
          })}
        </div>

        {/* ── the register ── */}
        <section className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1">
          <RegisterBar off={off} shown={shown.length} total={apps ? apps.length : null} q={q} onQ={setQ} filtered={Boolean(cls)} onEveryClass={() => setCls("")} />
          <TableScroll stack stickyFirst className="af-list af-list-tall">
            <table className="w-full min-w-[1000px] border-collapse text-[11.5px]">
              <thead className="sticky top-0 z-10 bg-surface">
                <tr className="border-b border-line text-left text-[10.5px] text-faint">
                  <th className="px-4 py-2 font-medium">Application</th>
                  <th className="px-2 py-2 font-medium">Class</th>
                  <th className="px-2 py-2 font-medium">Autonomy</th>
                  <th className="px-2 py-2 font-medium">Owner</th>
                  <th className="px-2 py-2 font-medium">Identity</th>
                  <th className="min-w-[180px] px-2 py-2 font-medium">Policy</th>
                  <th className="px-2 py-2 font-medium">Last seen</th>
                  <th className="px-2 py-2 text-right font-medium">Cost</th>
                  <th className="px-2 py-2 text-right font-medium">Controls fired</th>
                  <th className="px-2 py-2 font-medium">State</th>
                  <th className="px-2 py-2 font-medium sm:sticky sm:right-0 sm:bg-surface sm:shadow-[inset_1px_0_0_var(--color-line)]"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {shown.map((a) => {
                  const own = a.source === "application";
                  const act = activity[a.id];
                  // Not read yet: "…" while asked, else "not read" (never a 0 the page did not read).
                  const waiting = asking[a.id] ? "…" : <span className="text-ghost">not read</span>;
                  return (
                    <tr key={a.id} className="group border-b border-line last:border-0 hover:bg-raise/50">
                      <td data-label="" className="px-4 py-2 align-top">
                        <DrillLink href={own ? `/applications/${encodeURIComponent(a.id)}` : agentHref(a.id)} className="focusable flex flex-col">
                          <span className="text-[12px] font-medium text-fg">{a.name}</span>
                          <span className="font-mono text-[10.5px] whitespace-nowrap text-faint" title={a.id}>{a.id}</span>
                        </DrillLink>
                      </td>
                      <td className="px-2 py-2 align-top"><Tag tone={CLASS_TONE[a.class]}>{CLASS_LABEL[a.class]}</Tag></td>
                      <td className="px-2 py-2 align-top text-dim">{autonomyLabel(a.autonomy)}</td>
                      <td className="px-2 py-2 align-top text-dim">{a.owner || <span className="text-ghost">not recorded</span>}</td>
                      <td className="px-2 py-2 align-top">
                        <span className="flex flex-col">
                          <Mono className="text-[10.5px]">{a.key_prefix ? `${a.key_prefix}…` : "—"}</Mono>
                          <span className="text-[10px] text-ghost">{own ? "application key" : "deployed agent"}</span>
                        </span>
                      </td>
                      <td className="min-w-[180px] px-2 py-2 align-top">
                        {own ? (
                          <span className="flex flex-col">
                            <span className="text-dim">{policyLine(a.policy)}</span>
                            <span
                              className="line-clamp-2 text-[10px] text-ghost"
                              title={[a.policy.models.join(", "), a.policy.knowledge_stores.length ? `stores ${a.policy.knowledge_stores.join(", ")}` : ""].filter(Boolean).join(" · ")}
                            >
                              {a.policy.models.join(", ")}
                              {a.policy.knowledge_stores.length ? ` · stores ${a.policy.knowledge_stores.join(", ")}` : ""}
                              {a.class === "chatbot" ? (a.policy.system_prompt ? " · registered prompt" : " · no registered prompt") : ""}
                              {a.class === "chatbot" && a.policy.answers === "blocks" ? " · answers in blocks" : ""}
                            </span>
                          </span>
                        ) : (
                          <span className="text-ghost">its definition&rsquo;s policy</span>
                        )}
                      </td>
                      <td className="px-2 py-2 align-top whitespace-nowrap text-dim">{!own ? <span className="text-ghost">runs</span> : act ? (act.unknown ? "not read" : ago(act.last_seen, now)) : waiting}</td>
                      <td className="tnum px-2 py-2 text-right align-top">{!own ? <span className="text-ghost">on Costs</span> : act ? (act.unknown ? "not read" : costLine(act.cost, act.unpriced)) : waiting}</td>
                      <td className="tnum px-2 py-2 text-right align-top">
                        {!own ? <span className="text-ghost">—</span> : act ? act.unknown ? <span className="text-ghost">not read</span> : <span className={act.controls_fired ? "text-warn" : "text-ghost"}>{act.controls_fired.toLocaleString("en-GB")}</span> : waiting}
                      </td>
                      <td className="px-2 py-2 align-top">{!own ? <Status tone="ok">deployed</Status> : a.blocked ? <Status tone="err">blocked</Status> : <Status tone="ok">admitted</Status>}</td>
                      {/* Held at the right edge while the row scrolls under it; the two buttons stack so the column stays narrow. */}
                      <td className="px-2 py-2 align-top sm:sticky sm:right-0 sm:z-[1] sm:bg-surface sm:shadow-[inset_1px_0_0_var(--color-line)] sm:group-hover:bg-[color-mix(in_srgb,var(--color-raise)_50%,var(--color-surface))]">
                        <RowActions
                          a={a}
                          busy={busy === a.id}
                          onOpen={(href) => {
                            if (own && !activity[a.id] && !asking[a.id]) readActivity([a.id]);
                            openRecord(href);
                          }}
                          onToggle={() => toggleBlock(a)}
                        />
                      </td>
                    </tr>
                  );
                })}
                {apps && shown.length === 0 && (
                  <tr>
                    <td colSpan={11} className="px-4 py-8 text-center text-[11.5px] text-faint">
                      {off ? "The register was not read." : apps.length ? "Nothing matches." : "Nothing registered or deployed yet."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </TableScroll>
        </section>

        {Object.keys(notBuilt).length > 0 && (
          <section className="flex flex-wrap items-baseline gap-x-2 gap-y-1 rounded-md border border-line bg-surface px-4 py-3 text-[11.5px] leading-[1.55] text-faint">
            <span className="font-medium text-dim">Not built:</span>
            {Object.keys(notBuilt).map((k) => (
              <Mono key={k} className="text-[10.5px]">{k}</Mono>
            ))}
          </section>
        )}

        <p className="pb-2 text-[10.5px] text-ghost">{gateway ? `Gateway: ${gateway}` : machineLine(machine, GATEWAY_PATH, "applications cannot reach the gateway")}</p>
      </div>

      {drill.element}
    </div>
  );
}

/** The register's bar: its count, the search, and "Every class" while a class filter is on. */
export function RegisterBar({ off, shown, total, q, onQ, filtered, onEveryClass }: { off: boolean; shown: number; /** Rows read; null while the register is being read. */ total: number | null; q: string; onQ: (q: string) => void; filtered: boolean; onEveryClass: () => void }) {
  return (
    <div className="flex w-full flex-wrap items-center gap-3 border-b border-line bg-raise/55 px-4 py-2.5">
      <span className="text-[12.5px] font-semibold tracking-[-0.005em]">Register</span>
      <span className="max-w-[110ch] text-[11px] leading-[1.55] text-faint">
        {off ? "" : total !== null ? `${shown} of ${total} · ` : "reading the register… · "}last 30 days
      </span>
      <span className="grow" />
      <SearchBox value={q} onChange={onQ} placeholder="Name, id or owner" width="w-full sm:w-[220px]" />
      {filtered && (
        <Button size="sm" variant="solid" tone="neutral" onClick={onEveryClass}>
          Every class
        </Button>
      )}
    </div>
  );
}

/** A row's actions, held at its right edge: Open and Block (or Unblock) for a registered application, Agent for a deployed agent. */
export function RowActions({ a, busy, onOpen, onToggle }: { a: Application; busy: boolean; onOpen: (href: string) => void; onToggle: () => void }) {
  return (
    <span className="flex items-center gap-1.5 max-sm:pt-1 sm:flex-col sm:items-stretch">
      {a.source === "application" ? (
        <>
          <RecordButton href={`/applications/${encodeURIComponent(a.id)}`} onOpen={onOpen}>
            Open
          </RecordButton>
          <Button size="sm" variant="solid" tone={a.blocked ? "ok" : "err"} permission="configure" loading={busy} onClick={onToggle}>
            {a.blocked ? "Unblock" : "Block"}
          </Button>
        </>
      ) : (
        <RecordButton href={agentHref(a.id)} onOpen={onOpen}>
          Agent
        </RecordButton>
      )}
    </span>
  );
}

/** A solid button that stays a link (a middle or Cmd click opens the page in a new tab) and, on a plain click, shows the record's card over the register. */
function RecordButton({ href, onOpen, children }: { href: string; onOpen: (href: string) => void; children: ReactNode }) {
  return (
    <span
      className="contents"
      onClickCapture={(e) => {
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        e.stopPropagation();
        onOpen(href);
      }}
    >
      <Button size="sm" variant="solid" tone="neutral" href={href}>
        {children}
      </Button>
    </span>
  );
}
