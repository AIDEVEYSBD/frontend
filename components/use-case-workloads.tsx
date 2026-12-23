"use client";

import { RUNS_HIDDEN } from "@/lib/runs-hidden";
import dynamic from "next/dynamic";
import { PageHeader } from "./section";
import { Card, CardHead, Chip, type ChipTone } from "./kit/primitives";
import { KeyValue, absoluteTime, relativeTime } from "./kit/meta";
import { DrillLink } from "./drill";
import { AgentRef } from "./agent-ref";
import { OwnConsole } from "./apps/own-console";
import { useConsoleLinks } from "@/lib/use-links";
import { runHref } from "./observability-shared";
import { ErrorBlock, LoadingBlock, NONE_YOU_CAN_SEE, UnavailableBlock, EmptyBlock } from "./shell/states";
import { useResource, type Resource } from "./shell/resource";
import { REGISTER_PATH } from "@/lib/api/onboarding";
import { STAGES, STAGE_WORDS, cardsOf, type LastRun, type UseCaseCard, type UseCaseCards } from "@/lib/use-case-cards";

/* The record is loaded when a card's record is first opened, as an agent name's is (components/agent-ref.tsx). */
const RecordDrill = dynamic(() => import("./apps/record-drill").then((m) => m.RecordDrillBody), {
  ssr: false,
  loading: () => <p className="m-0 px-[22px] py-4 text-[12.5px] text-faint">Reading its record…</p>,
});

/**
 * Workloads (`/use-cases`): one card per use-case workload on the workload register, which rows and how each card reads
 * them as lib/use-case-cards.ts says. One read, `GET /api/workloads/register`; a failed or refused read is said as such,
 * never as an empty page.
 */
export function UseCaseWorkloadsPage() {
  const r = useResource<UseCaseCards>(REGISTER_PATH, cardsOf);
  return (
    <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-4 px-5 py-7">
      <PageHeader title="Workloads">How far each security workload has got, and where its own console is.</PageHeader>
      <UseCaseWorkloadsBody r={r} />
    </div>
  );
}

/** What the page shows for one state of the register read: the failure, the cards, or why there are none. */
export function UseCaseWorkloadsBody({ r }: { r: Resource<UseCaseCards> }) {
  const { status, data, error, reload, retryAt = null, refreshing, scoped } = r;
  if (status === "loading") return <LoadingBlock rows={4} label="Reading the workload register" />;
  if (status === "unavailable" && error) return <UnavailableBlock error={error} what="The workload register" />;
  const failed = status === "error" && error ? <ErrorBlock error={{ status: error.status, text: `The workload register could not be read: ${error.text}` }} onRetry={reload} retryAt={retryAt} asking={refreshing} /> : null;
  if (!data) return failed ?? <LoadingBlock rows={4} label="Reading the workload register" />;
  const cards = data.cards.length ? (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {data.cards.map((c) => (
        <UseCaseCardView key={c.id} c={c} />
      ))}
    </div>
  ) : (
    <EmptyBlock>{scoped === true ? NONE_YOU_CAN_SEE : data.onRegister ? "No workload on the register is a use case yet." : "The workload register holds nothing yet."}</EmptyBlock>
  );
  if (!failed) return cards;
  // A failed re-read keeps the cards it had, marked out of date, under the failure.
  return (
    <div className="flex flex-col gap-2" data-state="stale">
      {failed}
      <div data-stale="" className="opacity-60">
        <span className="sr-only">Out of date: the last answer before this failure.</span>
        {cards}
      </div>
    </div>
  );
}

const STAGE_TONE: Record<UseCaseCard["stage"], ChipTone> = { registered: "neutral", approved: "neutral", set_up: "neutral", live: "ok" };

export function UseCaseCardView({ c }: { c: UseCaseCard }) {
  const reached = STAGES.indexOf(c.stage);
  const { links } = useConsoleLinks();
  return (
    <Card as="section" aria-label={c.name} data-workload={c.id} style={{ display: "flex", flexDirection: "column" }}>
      <CardHead
        title={c.name}
        sub={c.line || "No description on the register."}
        right={
          c.blocked ? (
            <Chip tone="err" title={c.blocked}>
              Blocked
            </Chip>
          ) : (
            <Chip tone={STAGE_TONE[c.stage]}>{STAGE_WORDS[c.stage]}</Chip>
          )
        }
      />
      <div className="flex grow flex-col gap-3 px-[18px] py-3.5">
        <ol aria-label="Stages" className="m-0 flex list-none flex-wrap items-center gap-x-2 gap-y-1 p-0 text-[11.5px]">
          {STAGES.map((s, i) => (
            <li key={s} className={i <= reached ? "font-medium text-fg" : "text-faint"} aria-current={i === reached ? "step" : undefined}>
              {i > 0 && <span className="mr-2 text-faint" aria-hidden>›</span>}
              {STAGE_WORDS[s]}
            </li>
          ))}
        </ol>
        {c.blocked ? <p className="m-0 text-[12.5px] text-err">Blocked: {c.blocked}</p> : c.next && <p className="m-0 text-[12.5px] text-dim">{c.next}</p>}
        <KeyValue
          layout="rows"
          items={[
            { label: "Owner", value: c.owner || <span className="text-faint" title="No owner named on the register">—</span> },
            ...(c.runner ? [{ label: "Run by", value: <AgentRef id={c.runner} className="focusable rounded-sm underline decoration-line underline-offset-2 hover:text-fg" /> }] : []),
            { label: "Last run", value: <LastRunCell run={c.lastRun} /> },
          ]}
        />
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-line px-[18px] py-3">
        {c.console.kind === "none" ? <span className="text-[12.5px] text-dim">No console address registered yet</span> : <OwnConsole url={c.console.kind === "link" ? c.console.href : c.console.raw} />}
        {c.console.kind !== "none" && links?.from_deployment?.includes(c.id) && <span className="text-[11.5px] text-faint">Set in the deployment</span>}
        <span className="grow" />
        <DrillLink href={c.record} title={c.name} subtitle="Apps and agents" size="xl" modal={() => <RecordDrill id={c.id} />} className="focusable rounded-sm text-[12.5px] font-medium text-dim underline decoration-line underline-offset-2 hover:text-fg">
          Open record
        </DrillLink>
      </div>
    </Card>
  );
}

function LastRunCell({ run }: { run: LastRun }) {
  if (run.kind === "unknown") return <span className="text-err">Could not be read: the register&apos;s answer does not carry it</span>;
  if (run.kind === "none") return <span className="text-faint">No run yet</span>;
  if (run.kind === "hidden") return <span className="text-faint">{RUNS_HIDDEN}</span>;
  const state = run.state.replace(/_/g, " ");
  const said = [state && state[0].toUpperCase() + state.slice(1), relativeTime(run.at)].filter(Boolean).join(" · ");
  return (
    <span title={absoluteTime(run.at) || undefined}>
      <DrillLink href={runHref(run.id)} label={run.id} className="focusable rounded-sm underline decoration-line underline-offset-2 hover:text-fg">
        {said || run.id}
      </DrillLink>
    </span>
  );
}
