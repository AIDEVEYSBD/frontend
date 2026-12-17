"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button, Status, Tag } from "./ui";
import { Dialog } from "./overlays";
import { Section } from "./section";
import { NotConnected, NotConnectedNote, useDoor, Failure } from "./pending";
import { notBuilt, notBuiltOf } from "@/lib/not-built";
import { RegisterDialog, TIER_CHOICES, tierLabel } from "./use-cases-dialog";
import { useDrill } from "./drill";
import { Facts } from "./workload-parts";
import { WorkloadLink } from "./workload-tabs";
import { DATA_CLASS_TONE } from "@/lib/bom";
import { offersOf } from "@/lib/workloads";
import { ask, type Answer, type Door, type UseCase, type UseCaseChange, type UseCaseGate, type UseCaseList, type UseCaseState, type WorkloadList } from "@/lib/api/pending";
import { useResource } from "@/lib/data/resource";
import { useSession } from "@/lib/use-session";
import { readSecondPerson, REGISTER_PATH, registerOf, type RegisterRow } from "@/lib/api/onboarding";

/**
 * Use cases: the register, and a use case for a workload this page lists.
 * A new agent or application gets its use case in the onboarding wizard
 * (/onboarding), which registers both and sends the use case for approval.
 *
 * A use case names who answers for it, the data classes it handles, how much
 * it may do on its own (one of the platform's autonomy tiers), the workload
 * it uses and the gates where a run of it waits for a person: who may
 * answer, what sends a run there, how long it waits and what happens when
 * nobody answers (it escalates or stops; it never proceeds). It is
 * registered as a draft, sent for approval, and approved.
 *
 * Its doors are `useCases`, `useCaseRegister` and `useCase` in
 * lib/api/pending.ts. No row is ever made up.
 *
 * A use case's name opens it in a modal, its workload opens the workload in
 * a modal, and registering, sending for approval and approving are dialogs.
 */

type Notice = { tone: "ok" | "err"; text: string } | { door: Door };

const WHAT = "Registered use cases appear here.";
const th = "px-3 py-2 font-medium whitespace-nowrap";

const STATE: Record<UseCaseState, { tone: "ok" | "warn" | "neutral"; label: string }> = {
  draft: { tone: "neutral", label: "Draft" },
  awaiting_approval: { tone: "warn", label: "Awaiting approval" },
  approved: { tone: "ok", label: "Approved" },
};
const ORDER: UseCaseState[] = ["awaiting_approval", "draft", "approved"];

/** A gate's wait as a person says it: 45 minutes, 2 hours, 1 day. */
function waitText(minutes: number): string {
  if (!(minutes > 0)) return "no timeout recorded";
  const say = (n: number, unit: string) => `${n.toLocaleString("en-GB")} ${unit}${n === 1 ? "" : "s"}`;
  if (minutes % 1440 === 0) return say(minutes / 1440, "day");
  if (minutes % 60 === 0) return say(minutes / 60, "hour");
  return say(minutes, "minute");
}

function Gate({ gate: g }: { gate: UseCaseGate }) {
  return (
    <li className="flex flex-col gap-0.5">
      <span className="flex flex-wrap items-baseline gap-x-2">
        <span className="font-medium text-fg">{g.name}</span>
        <span className="text-dim">{g.approver_role ? `answered by ${g.approver_role}` : "no approver role recorded"}</span>
      </span>
      {g.threshold && <span className="leading-[1.45] text-dim">Applies when: {g.threshold}</span>}
      <span className="leading-[1.45] text-dim">
        Recorded: waits {waitText(g.timeout_minutes)}, then {g.on_timeout === "stop" ? "the run stops" : g.escalate_to ? `escalates to ${g.escalate_to}` : "escalates"}.
      </span>
    </li>
  );
}

/** Who answers for a use case, as recorded. */
const ownerText = (u: UseCase): string => (u.owner ? u.owner.name || u.owner.email || u.owner.sub : "");

/** One use case in a modal, from the row the register already gave. */
function UseCaseBody({ useCase: u, workloadName }: { useCase: UseCase; workloadName: (id: string) => string }) {
  const s = STATE[u.state] ?? { tone: "neutral" as const, label: String(u.state) };
  const classes = Array.isArray(u.data_classes) ? u.data_classes : [];
  const gates = Array.isArray(u.gates) ? u.gates : [];
  const tier = TIER_CHOICES.find((t) => t.value === u.autonomy);
  return (
    <div className="flex flex-col gap-4 p-4" data-use-case={u.id}>
      <Facts
        items={[
          { k: "State", v: <span className="flex flex-wrap items-center gap-2"><Status tone={s.tone}>{s.label}</Status>{u.state === "approved" && u.approved_by && <span className="text-[11.5px] text-faint">by {u.approved_by.name || u.approved_by.email || u.approved_by.sub}</span>}</span> },
          { k: "Owner", v: u.owner ? <span>{ownerText(u)}{(u.owner.team || (u.owner.name && u.owner.email)) && <span className="text-faint"> · {u.owner.team || u.owner.email}</span>}</span> : <span className="text-faint">not recorded</span> },
          { k: "Data classes", v: classes.length ? <span className="flex flex-wrap gap-1">{classes.map((c) => <Tag key={c} tone={DATA_CLASS_TONE[c] ?? "neutral"}>{c}</Tag>)}</span> : <span className="text-faint">none declared</span> },
          { k: "Autonomy level", v: u.autonomy ? <span>{tierLabel(u.autonomy)}{tier?.means && <span className="text-faint"> · {tier.means}</span>}</span> : <span className="text-faint">not set</span> },
          { k: "Workload", v: u.workload ? <WorkloadLink id={u.workload} className="focusable rounded-sm text-fg underline decoration-line-strong underline-offset-2 hover:decoration-fg">{workloadName(u.workload)}</WorkloadLink> : <span className="text-faint">not set</span> },
        ]}
      />
      <div className="flex flex-col gap-2">
        <span className="text-[11px] font-semibold text-dim">Gates</span>
        {gates.length ? (
          <ul className="flex flex-col gap-2.5 rounded-md border border-line bg-canvas px-3 py-2.5 text-[12px]">
            {gates.map((g, i) => (
              <Gate key={`${g.name}:${i}`} gate={g} />
            ))}
          </ul>
        ) : (
          <span className="text-[12px] text-faint">No gate: no run waits for a person.</span>
        )}
      </div>
    </div>
  );
}

/**
 * The workloads a use case can name: every workload on the register that is not retired (agents and applications
 * onboarded with no console address included), else, on a service without the register, every workload the workloads
 * door offers. No workload is named by the console itself.
 */
export function workloadChoicesOf(register: RegisterRow[] | undefined, offers: Answer<WorkloadList> | null): { value: string; label: string }[] {
  if (register) return register.filter((w) => !w.retired).map((w) => ({ value: w.id, label: w.name || w.id }));
  return offersOf(offers).map((o) => ({ value: o.id, label: o.name || o.id }));
}

/**
 * Why this person may not approve a use case: they registered it while a second person must approve. "" when they may
 * (the service still decides). Unknown control (not read) counts as on, the service's default.
 */
export function approveBar(u: UseCase, me: string, secondPerson: boolean | null): string {
  if (secondPerson === false || !me) return "";
  const by = (u.registered_by?.email || "").toLowerCase();
  return by && by === me.toLowerCase() ? "You registered this use case, so someone else approves it" : "";
}

export function UseCases({
  workloads,
  calm,
  register: given,
}: {
  /** The workloads door's answer, for the names of the workloads a use case can use (unused when the register answered). */
  workloads: Answer<WorkloadList> | null;
  /** The page already says nothing is connected: say what will appear, and no more. */
  calm: boolean;
  /** The register rows the page already read; given, this section does not read the register again. */
  register?: RegisterRow[];
}) {
  const { answer, reload } = useDoor<UseCaseList>("useCases");
  const [registering, setRegistering] = useState(false);
  const [moving, setMoving] = useState<{ useCase: UseCase; to: UseCaseState } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const drill = useDrill();
  const { session } = useSession();
  const own = useResource<RegisterRow[]>(given ? null : REGISTER_PATH, registerOf);
  const registerRows = given ?? own.data;
  const [secondPerson, setSecondPerson] = useState<boolean | null>(null);
  // The section mounts after the page's own reads, so a link to `#use-cases` lands here once the list has answered.
  const landed = useRef(false);
  useEffect(() => {
    if (landed.current || answer === null) return;
    landed.current = true;
    if (window.location.hash === "#use-cases") document.getElementById("use-cases")?.scrollIntoView({ block: "start" });
  }, [answer]);

  const connected = answer?.state === "ok";
  const rows = useMemo(() => {
    const list = answer?.state === "ok" && Array.isArray(answer.data?.use_cases) ? answer.data.use_cases : [];
    return [...list].sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.name.localeCompare(b.name));
  }, [answer]);
  // Whether a second person must approve matters only to a use case awaiting approval: read it once there is one
  // (until then, and when it cannot be read, a person is barred from approving their own).
  const awaiting = rows.some((u) => u.state === "awaiting_approval");
  useEffect(() => {
    if (!awaiting) return;
    let live = true;
    void readSecondPerson().then((r) => live && setSecondPerson(r.value));
    return () => {
      live = false;
    };
  }, [awaiting]);
  const workloadChoices = useMemo(() => workloadChoicesOf(registerRows, workloads), [registerRows, workloads]);
  const workloadName = (id: string) => workloadChoices.find((w) => w.value === id)?.label ?? id;

  const move = async () => {
    if (!moving || busy) return;
    const { useCase: u, to } = moving;
    setBusy(true);
    const body: UseCaseChange = { state: to };
    const a = await ask<unknown>("useCase", { params: { id: u.id }, body });
    setBusy(false);
    setMoving(null);
    if (a.state === "pending") return setNotice({ door: a.door });
    if (a.state === "error") return setNotice({ tone: "err", text: a.message });
    setNotice({ tone: "ok", text: to === "approved" ? `${u.name} is approved.` : `${u.name} was sent for approval.` });
    reload();
  };

  /* What the register's answer names as not built: the older platform names `enforcement` (nothing is held to a use case); the current one names `gates` and `autonomy` (a run is held to its use case's approval and data classes, not yet to these). */
  const unbuiltList = notBuiltOf(answer?.state === "ok" ? answer.data : null);
  const recordOnly = notBuilt(unbuiltList, "enforcement");
  const unchecked = [
    { field: "gates", words: "registered gates" },
    { field: "autonomy", words: "the autonomy tier" },
  ].filter((u) => notBuilt(unbuiltList, u.field));
  const noticeText: ReactNode = notice ? "door" in notice ? <NotConnectedNote door={notice.door} /> : notice.text : null;
  const waiting = rows.filter((u) => u.state === "awaiting_approval").length;

  return (
    <Section
      id="use-cases"
      title="Use cases"
      hue="workloads"
      meta={connected ? `${rows.length.toLocaleString("en-GB")} registered${waiting ? ` · ${waiting.toLocaleString("en-GB")} awaiting approval` : ""}` : undefined}
      action={
        <span className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="solid" tone="neutral" permission="configure" onClick={() => setRegistering(true)}>
            Register for a listed workload
          </Button>
          <Button size="sm" variant="solid" tone="ink" permission="configure" href="/workloads?onboard=1">
            Onboard an agent or application
          </Button>
        </span>
      }
    >
      {notice && (
        <div className="flex flex-wrap items-center gap-3 rounded-md border border-line bg-surface px-3 py-2">
          {"tone" in notice && <Status tone={notice.tone}>{notice.tone === "err" ? "Refused" : "Done"}</Status>}
          <span className="min-w-0 text-[12.5px] leading-[1.5] text-fg">{noticeText}</span>
          <span className="grow" />
          <Button size="sm" variant="solid" tone="neutral" onClick={() => setNotice(null)}>
            Dismiss
          </Button>
        </div>
      )}

      {answer === null && <p className="text-[12px] text-faint">Reading the registered use cases…</p>}
      {answer?.state === "pending" && (calm ? <p className="text-[12px] text-faint">{WHAT}</p> : <NotConnected door={answer.door} compact>{WHAT}</NotConnected>)}
      {answer?.state === "error" &&
        <Failure what="The registered use cases could not be read" message={answer.message} />}
      {connected && recordOnly && (
        <p className="text-[12px] leading-[1.55] text-dim" data-not-built="enforcement">
          Enforcement on runs: Not built
        </p>
      )}
      {connected && !recordOnly && unchecked.length > 0 && (
        <p className="text-[12px] leading-[1.55] text-dim" data-not-built={unchecked.map((u) => u.field).join(" ")}>
          Run checks of {unchecked.map((u) => u.words).join(" and ")}: Not built
        </p>
      )}
      {connected && rows.length === 0 && <p className="text-[12px] text-faint">No use case is registered.</p>}

      {rows.length > 0 && (
        // Below 1024 each use case is a card of label: value lines; wider, the table scrolls inside the section with the names held in view.
        <div className={`af-sticky-first af-stack-md overflow-x-auto ${notice ? "-mx-4 -mb-4 border-t border-line" : "-m-4"}`}>
          <table className="w-full min-w-[1080px] border-collapse text-[12px]">
            <thead>
              <tr className="border-b border-line text-left text-[10.5px] text-faint">
                <th className={`${th} pl-4`}>Use case</th>
                <th className={th}>Owner</th>
                <th className={th}>Data classes</th>
                <th className={th}>Autonomy level</th>
                <th className={th}>Workload</th>
                <th className={th}>Gates</th>
                <th className={th}>State</th>
                <th className={`${th} pr-4`}>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((u) => {
                const s = STATE[u.state] ?? { tone: "neutral" as const, label: String(u.state) };
                const classes = Array.isArray(u.data_classes) ? u.data_classes : [];
                const gates = Array.isArray(u.gates) ? u.gates : [];
                return (
                  <tr key={u.id} className="border-b border-line align-top last:border-b-0">
                    <td data-label="" className="py-2.5 pr-3 pl-4 lg:max-w-[220px]">
                      <span className="flex flex-col gap-0.5">
                        <button
                          type="button"
                          onClick={() => drill.open(<UseCaseBody useCase={u} workloadName={workloadName} />, { title: u.name, subtitle: <span className="font-mono text-[10.5px]">{u.id}</span>, size: "md" })}
                          className="focusable w-fit cursor-pointer rounded-sm text-left text-[12.5px] font-medium break-words text-fg hover:underline"
                        >
                          {u.name}
                        </button>
                        <span title={u.id} className="font-mono text-[10.5px] break-all text-faint">{u.id}</span>
                      </span>
                    </td>
                    <td data-label="Owner" className="px-3 py-2.5">
                      {u.owner ? (
                        <span className="flex min-w-0 flex-col">
                          <span className="break-words text-fg">{u.owner.name || u.owner.email || u.owner.sub}</span>
                          {(u.owner.team || (u.owner.name && u.owner.email)) && <span className="text-[10.5px] break-words text-faint">{u.owner.team || u.owner.email}</span>}
                        </span>
                      ) : (
                        <span className="text-faint">not recorded</span>
                      )}
                    </td>
                    <td data-label="Data classes" className="px-3 py-2.5 lg:max-w-[170px]">
                      {classes.length ? (
                        <span className="flex flex-wrap gap-1">
                          {classes.map((c) => (
                            <Tag key={c} tone={DATA_CLASS_TONE[c] ?? "neutral"}>
                              {c}
                            </Tag>
                          ))}
                        </span>
                      ) : (
                        <span className="text-faint">none declared</span>
                      )}
                    </td>
                    <td data-label="Autonomy level" className="px-3 py-2.5 whitespace-nowrap text-fg">{u.autonomy ? tierLabel(u.autonomy) : <span className="text-faint">not set</span>}</td>
                    <td data-label="Workload" className="px-3 py-2.5 lg:max-w-[170px]">
                      {u.workload ? (
                        <WorkloadLink id={u.workload} className="focusable rounded-sm text-fg hover:underline">
                          {workloadName(u.workload)}
                        </WorkloadLink>
                      ) : (
                        <span className="text-faint">not set</span>
                      )}
                    </td>
                    <td data-label="Gates" className="px-3 py-2.5 text-[11.5px] lg:min-w-[260px]">
                      {gates.length ? (
                        <ul className="flex flex-col gap-2">
                          {gates.map((g, i) => (
                            <Gate key={`${g.name}:${i}`} gate={g} />
                          ))}
                        </ul>
                      ) : (
                        <span className="text-faint">No gate: no run waits for a person.</span>
                      )}
                    </td>
                    <td data-label="State" className="px-3 py-2.5">
                      <span className="flex flex-col gap-0.5">
                        <Status tone={s.tone}>{s.label}</Status>
                        {u.state === "approved" && u.approved_by && <span className="text-[10.5px] text-faint">by {u.approved_by.name || u.approved_by.email || u.approved_by.sub}</span>}
                      </span>
                    </td>
                    <td data-label="" className="py-2.5 pr-4 pl-3 text-right whitespace-nowrap">
                      {u.state === "draft" && (
                        <Button size="sm" variant="solid" tone="ink" permission="configure" onClick={() => setMoving({ useCase: u, to: "awaiting_approval" })}>
                          Send for approval
                        </Button>
                      )}
                      {u.state === "awaiting_approval" && <ApproveCell u={u} bar={approveBar(u, session?.email ?? "", secondPerson)} onApprove={() => setMoving({ useCase: u, to: "approved" })} />}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {drill.element}
      {registering && (
        <RegisterDialog
          workloads={workloadChoices}
          onClose={() => setRegistering(false)}
          onDone={(_, name) => {
            setRegistering(false);
            setNotice({ tone: "ok", text: `${name} is registered as a draft.` });
            reload();
          }}
        />
      )}
      {moving && (
        <Dialog
          modal
          title={moving.to === "approved" ? `Approve ${moving.useCase.name}?` : `Send ${moving.useCase.name} for approval?`}
          confirm={moving.to === "approved" ? "Approve use case" : "Send for approval"}
          loading={busy}
          onConfirm={() => void move()}
          onClose={() => !busy && setMoving(null)}
        >
          {moving.to === "approved"
            ? recordOnly
              ? "Recorded with your name; runs are not held to it."
              : "Recorded with your name; runs of its workload may then start."
            : recordOnly
              ? "A person with the approve permission decides."
              : "Runs of its workload stay refused until it is approved."}
        </Dialog>
      )}
    </Section>
  );
}

/** A use case's Approve: disabled with the reason for the person who registered it while a second person must approve. */
export function ApproveCell({ u, bar, onApprove }: { u: UseCase; bar: string; onApprove: () => void }) {
  return (
    <span className="flex flex-col items-end gap-0.5">
      <Button size="sm" variant="solid" tone="ink" permission="approve" disabled={Boolean(bar)} title={bar || `Approve the use case ${u.name}`} onClick={onApprove}>
        Approve
      </Button>
      {bar && <span className="text-[10.5px] whitespace-normal text-faint">{bar}.</span>}
    </span>
  );
}
