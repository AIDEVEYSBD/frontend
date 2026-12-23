"use client";

import { Tag } from "./ui";
import { Named } from "./named";
import { DrillLink } from "./drill";
import { tierLabel } from "./use-cases-dialog";
import { workloadHref } from "@/lib/workloads";
import { NotConnected, NotBuiltValue, useDoor } from "./pending";
import { notBuilt } from "@/lib/not-built";
import type { RunAuthority, RunUseCase } from "@/lib/api/pending";

/**
 * The authority a run was started under (door `runAuthority`,
 * `GET /api/runs/{id}/authority`): who started it and what they held at
 * that moment (`held`), the run it was started under when it was, the
 * approved use case it started under (or why it has none), its gates, and,
 * where the platform builds them, its tool grants, what was narrowed and its
 * data class ceiling. A field the answer names in `not_built` reads "not
 * built", never "none". Opened from the run's page and from a row of the run
 * tree. The run it was started under and its use case open over the page.
 */

const FROM: Record<RunAuthority["grants"][number]["from"], string> = {
  spec: "its own spec",
  caller: "its caller",
};

const TH = "px-2 py-1 text-left text-[10px] font-medium text-faint";
const TD = "px-2 py-1 align-top text-[11px]";

/** The authority as the door answers it. Presentational. */
const VIA: Record<string, string> = { iap: "signed in through Google Identity-Aware Proxy", key: "calling with an API key", issuer: "signing in with a workload token" };

/** The use case a run started under: present, none (with the platform's reason), or not in the answer at all (an older platform). */
function UseCaseRow({ a }: { a: RunAuthority }) {
  const u: RunUseCase | null | undefined = a.use_case;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-[10.5px] font-semibold text-dim">Use case</span>
      {u === undefined ? (
        <span className="text-[11px] text-faint">—</span>
      ) : u === null ? (
        <span className="text-[11px] text-faint">None</span>
      ) : (
        <span className="flex flex-col gap-1 text-[11px] text-dim">
          <span className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-medium text-fg">{u.name || u.id}</span>
            <span className="font-mono text-[10.5px] text-faint">{u.id}</span>
            {u.workload && (
              // The use case opens over the run, picked out among the use cases; its card's Open page goes to the workload.
              <DrillLink href={workloadHref(u.workload)} label={u.id} className="focusable rounded-sm font-mono text-[10.5px] text-dim hover:underline">
                <Named id={u.workload} />
              </DrillLink>
            )}
          </span>
          <span className="flex flex-wrap items-center gap-1">
            <span className="text-faint">Data classes</span>
            {Array.isArray(u.data_classes) && u.data_classes.length ? u.data_classes.map((c) => <Tag key={c}>{c}</Tag>) : <span className="text-faint">none declared</span>}
            <span className="ml-2 text-faint">Autonomy</span>
            {u.autonomy ? <Tag>{tierLabel(u.autonomy)}</Tag> : <span className="text-faint">not set</span>}
          </span>
          <span className="text-faint" title={u.approved_by?.email}>
            Approved{u.approved_by ? ` by ${u.approved_by.name || u.approved_by.email}` : ""}
            {u.approved_at ? `, ${u.approved_at.replace("T", " ").slice(0, 16)}` : ""}
          </span>
        </span>
      )}
    </div>
  );
}

/** Who started a run, by the kind the platform records, with its article: "an attached agent", "a person". */
export const starterKind = (kind: string): string => (kind === "attached" ? "an attached agent" : `${/^[aeiou]/i.test(kind) ? "an" : "a"} ${kind.replace(/_/g, " ")}`);

export function RunAuthorityView({ a }: { a: RunAuthority }) {
  const grants = Array.isArray(a.grants) ? a.grants : [];
  const narrowed = Array.isArray(a.narrowed) ? a.narrowed : [];
  const reported = Array.isArray(a.narrowed);
  const gates = Array.isArray(a.gates) ? a.gates : [];
  const unbuilt = Array.isArray(a.not_built) ? a.not_built : [];
  const off = (field: string) => notBuilt(unbuilt, field) || unbuilt.includes(field);
  const held = a.held;
  const starter = a.started_by ? a.started_by.name || a.started_by.email || a.started_by.sub : "";
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <p className="text-[11px] leading-[1.5] text-dim">
        {starter ? <>Started by {starter}.</> : "Started by: not recorded."}
        {a.on_behalf_of?.email &&
          ((a.on_behalf_of as { basis?: string }).basis === "verified" ? (
            <span title="The app passed this person's Saros sign-in when it opened the run. It proves who was signed in, not that they asked for it.">
              {" "}For {a.on_behalf_of.name || a.on_behalf_of.email}, signed in through Saros.
            </span>
          ) : (
            <span title="The agent named this person when it opened the run. The platform did not sign them in.">
              {" "}For {a.on_behalf_of.name || a.on_behalf_of.email}, as the agent states.
            </span>
          )
        )}
        {a.caller && (
          <>
            {" "}Started under run{" "}
            <DrillLink href={`/runs?id=${encodeURIComponent(a.caller.run)}`} className="focusable rounded-sm font-mono text-[10.5px] text-fg hover:underline">
              {a.caller.run}
            </DrillLink>
            {a.caller.agent ? ` (${a.caller.agent})` : ""}.
          </>
        )}
      </p>

      <UseCaseRow a={a} />

      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-[10.5px] font-semibold text-dim">What the starter held when it started</span>
        {held ? (
          <span className="flex flex-col gap-1 text-[11px] text-dim">
            <span className="flex flex-wrap items-center gap-1">
              <span className="text-faint">Roles</span>
              {held.roles.length ? held.roles.map((r) => <Tag key={r}>{r}</Tag>) : <span className="text-faint">none</span>}
            </span>
            <span className="flex flex-wrap items-center gap-1">
              <span className="text-faint">Permissions</span>
              {held.permissions.length ? held.permissions.map((p) => <Tag key={p}>{p}</Tag>) : <span className="text-faint">none</span>}
            </span>
            {(held.via || held.kind) && <span className="text-faint">{[held.kind ? starterKind(held.kind) : "", held.via ? (VIA[held.via] ?? `by ${held.via}`) : ""].filter(Boolean).join(", ")}</span>}
          </span>
        ) : (
          <span className="text-[11px] text-faint">Not recorded.</span>
        )}
      </div>

      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-[10.5px] font-semibold text-dim">
          Grants {off("grants") ? <NotBuiltValue field="grants" className="font-normal" /> : <span className="tnum font-normal text-faint">({grants.length})</span>}
        </span>
        {off("grants") ? null : grants.length ? (
          <div className="af-stack overflow-x-auto rounded-md border border-line bg-surface">
            <table className="w-full min-w-[420px] border-collapse">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Tool</th>
                  <th className={TH}>Scope</th>
                  <th className={TH}>Came from</th>
                </tr>
              </thead>
              <tbody>
                {grants.map((g, i) => {
                  const scope = Object.entries(g.scope ?? {});
                  return (
                    <tr key={`${g.tool}-${i}`} className="border-b border-line/70 last:border-b-0">
                      <td className={`${TD} font-mono text-fg`} data-label="">{g.tool}</td>
                      <td className={`${TD} text-dim`} data-label="Scope">
                        {scope.length ? (
                          <span className="flex flex-col">
                            {scope.map(([arg, values]) => (
                              <span key={arg} className="font-mono text-[10.5px] break-words">
                                {arg}: {Array.isArray(values) && values.length ? values.join(", ") : "nothing permitted"}
                              </span>
                            ))}
                          </span>
                        ) : (
                          <span className="text-faint">no scope limit</span>
                        )}
                      </td>
                      <td className={`${TD} text-dim`} data-label="Came from">{FROM[g.from] ?? g.from}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <span className="text-[11px] text-faint">This run was granted no tool.</span>
        )}
      </div>

      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-[10.5px] font-semibold text-dim">
          Narrowed {off("narrowed") ? <NotBuiltValue field="narrowed" className="font-normal" /> : reported && <span className="tnum font-normal text-faint">({narrowed.length})</span>}
        </span>
        {off("narrowed") ? null : narrowed.length ? (
          <ul className="flex flex-col gap-0.5">
            {narrowed.map((n, i) => (
              <li key={`${n.tool}-${i}`} className="flex flex-wrap items-baseline gap-x-2 text-[11px]">
                <span className="font-mono text-fg line-through decoration-err/70">{n.tool}</span>
                <span className="min-w-0 text-dim">{n.reason}</span>
                {n.entry && (
                  <DrillLink href={`/runs?id=${encodeURIComponent(a.run)}&entry=${encodeURIComponent(n.entry)}`} className="focusable rounded-sm text-[10.5px] text-dim underline">
                    See the refusal
                  </DrillLink>
                )}
              </li>
            ))}
          </ul>
        ) : !reported ? (
          <span className="text-[11px] text-faint">Not reported.</span>
        ) : (
          <span className="text-[11px] text-faint">Nothing its spec asked for was withheld.</span>
        )}
      </div>

      <div className="flex flex-wrap items-start gap-x-8 gap-y-2">
        <div className="flex flex-col gap-1">
          <span className="text-[10.5px] font-semibold text-dim">Data class ceiling</span>
          {a.max_data_class ? (
            <span className="inline-flex">
              <Tag>up to {a.max_data_class}</Tag>
            </span>
          ) : (
            // No ceiling is a fact about the run, not a part that is not built.
            <span className="text-[11px] text-faint">No ceiling</span>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-[10.5px] font-semibold text-dim">
            Gates <span className="tnum font-normal text-faint">({gates.length})</span>
          </span>
          {gates.length ? (
            <ul className="flex flex-col gap-0.5">
              {gates.map((g, i) => (
                <li key={`${g.name}-${i}`} className="text-[11px] text-dim">
                  <span className="font-medium text-fg">{g.name}</span>
                  {Array.isArray(g.approvers) && g.approvers.length ? `: answered by ${g.approvers.join(", ")}` : ": no approver named"}
                </li>
              ))}
            </ul>
          ) : (
            <span className="text-[11px] text-faint">None</span>
          )}
          {unbuilt.some((f) => f.startsWith("gates[")) && <span className="text-[10.5px] text-faint">Gates on tool calls: not built</span>}
        </div>
      </div>
    </div>
  );
}

/** Asks the door for one run's authority and shows it, or that nothing serves the door yet. */
export function RunAuthorityPanel({ run }: { run: string }) {
  const { answer } = useDoor<RunAuthority>("runAuthority", { params: { id: run } });
  if (!answer) return <p className="text-[11px] text-faint">Reading the authority…</p>;
  if (answer.state === "pending") return <NotConnected door={answer.door} compact title="Run authority: not built yet" />;
  if (answer.state === "error") return <p className="text-[11px] text-err">The authority could not be read: {answer.message}</p>;
  return <RunAuthorityView a={answer.data} />;
}
