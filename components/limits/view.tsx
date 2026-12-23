"use client";

import { useCallback, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  OPEN_FIRST, appsOf, appsShown, atWords, countWords, exactWords, grouped, inForceWords, lowestOf, nowInForce, numberWords, settingsOf, sourceWords, usedWords, waitingHref, waitingWords,
  type AppLimit, type AppLimits, type Apps, type Group, type Limit, type Settings, type Waiting,
} from "@/lib/limits-page";
import { recordHref } from "@/lib/agent-link";
import { useSession } from "@/lib/use-session";
import { Button, Callout, Card, Chevron, Chip, SearchField, Segmented, Switch, TableHead } from "../kit/primitives";
import { useViewport } from "../kit/hooks";
import { useToast } from "../kit/Toast";
import { Empty, HINT, RowBones } from "../access/manage/parts";
import { countingSince } from "../apps/daily-limit";
import { ReadState } from "../security/area";
import { ChangeLink } from "../policy";
import { Pick } from "../select";
import { PageBody } from "../shell/page";
import { ShellPageHeader } from "../shell/header";
import { useResource, type Resource } from "../shell/resource";
import { AppLimitEdit, RestartCount, appsPath, endedWords, mayChange } from "./app-edit";
import { LimitDialog, type Ended } from "./edit";
import { stamp } from "@/lib/when";

/**
 * Limits (`/limits`): every limit of Saros with the number in force, where it comes from and what waits, then each app's own.
 * A limit is changed in a dialog; one kept with an app is changed where it is kept (its policy, its limits rows, its sign-in
 * times, its run depth). Somebody who sees only some apps gets those apps' limits and nothing of Saros's own.
 */

export const UNREADABLE = "Limits could not be read. The numbers below are the last ones known, or the starting values.";
const SETTINGS_PATH = "/api/limits/settings";
const KIND: Record<string, string> = { agent: "Agent", application: "Chatbot or app" };

type View = "defaults" | "apps";

export function LimitsView() {
  const params = useSearchParams();
  const app = params.get("app") ?? "";
  const { can } = useSession();
  const whole = can("view");
  const [picked, setPicked] = useState<View>(app || params.get("view") === "apps" ? "apps" : "defaults");
  const [query, setQuery] = useState("");
  const [only, setOnly] = useState(false);
  const [group, setGroup] = useState("");
  const settings = useResource<Settings>(whole ? SETTINGS_PATH : null, settingsOf);
  // Somebody without the whole view sees their apps' part only: the service refuses them the rest.
  const barred = !whole || settings.error?.status === 403;
  const view: View = barred ? "apps" : picked;
  const apps = useResource<Apps>(view === "apps" ? appsPath(app) : null, appsOf);
  const unreadable = (view === "defaults" ? settings.data?.unreadable : apps.data?.unreadable) ?? "";
  const unread = (view === "defaults" ? settings.data?.unread : apps.data?.unread) ?? [];
  const go = (v: View) => {
    setPicked(v);
    window.history.replaceState(null, "", v === "apps" ? "/limits?view=apps" : "/limits");
  };
  return (
    <PageBody>
      <ShellPageHeader title="Limits">{view === "defaults" ? "These hold for every app without a limit of its own." : app ? undefined : "Each app's limits now, what is used, and which one it reaches first."}</ShellPageHeader>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
        {!barred && (
          <Segmented<View> label="Which limits" size="home" value={view} onChange={go} options={[{ value: "defaults", label: "Defaults" }, { value: "apps", label: "Each app's own" }]} />
        )}
        <SearchField value={query} onChange={setQuery} placeholder={view === "defaults" ? "Search limits" : "Search apps and limits"} style={{ flex: "1 1 220px", maxWidth: 340 }} />
        {view === "defaults" && (settings.data?.groups.length ?? 0) > 0 && (
          <span style={{ width: 230, maxWidth: "100%" }}>
            <Pick size="sm" aria-label="Subject" value={group} onChange={setGroup} options={[{ value: "", label: "All subjects" }, ...grouped(settings.data!, "", false).map((g) => ({ value: g.id, label: g.label }))]} />
          </span>
        )}
        <span style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 12.5, color: "var(--ar-text2)" }}>
          <Switch on={only} onToggle={() => setOnly(!only)} label="Only what differs from default" />
          <span aria-hidden="true">Only what differs from default</span>
        </span>
      </div>
      {unreadable && (
        <div role="alert" data-unreadable="">
          <Callout>{UNREADABLE}</Callout>
        </div>
      )}
      {unread.length > 0 && (
        <div role="alert" data-unread="">
          <Callout>{unread.map((said) => `${said}.`).join(" ")}</Callout>
        </div>
      )}
      {view === "defaults" ? <Defaults resource={settings} query={query} only={only} group={group} /> : <EachApp resource={apps} query={query} only={only} app={app} barred={barred} />}
    </PageBody>
  );
}

/** Say how a dialog ended and read the page again. */
function useSaid(reload: () => void): (ended: Ended) => void {
  const { show } = useToast();
  return useCallback(
    (ended) => {
      show(endedWords(ended));
      reload();
    },
    [show, reload],
  );
}

/** What waits, linked to where it is answered. */
function WaitingChip({ waiting, words }: { waiting: Waiting; words: string }) {
  const chip = <Chip tone="warn">{words}</Chip>;
  const title = waiting.by ? `Asked by ${waiting.by}` : undefined;
  return (
    <span title={title} data-waiting={waiting.change}>
      {waiting.request ? (
        <Link href={waitingHref(waiting)} className="focusable rounded-sm">
          {chip}
        </Link>
      ) : (
        <ChangeLink id={waiting.change} className="focusable rounded-sm">
          {chip}
        </ChangeLink>
      )}
    </span>
  );
}

const CELL = { fontSize: 12.5, lineHeight: 1.5, color: "var(--ar-text2)", minWidth: 0, overflowWrap: "anywhere" as const };
const NAME = { fontSize: 13, lineHeight: 1.5, color: "var(--ar-text)", overflowWrap: "anywhere" as const };
const NUMBER = { fontSize: 13, fontWeight: 600, fontVariantNumeric: "tabular-nums" as const, color: "var(--ar-text)" };

/** One row: cells side by side, or on a phone the name with the rest beneath it, each cell named. */
function Row({ template, narrow, name, cells, action, ...rest }: { template: string; narrow: boolean; name: ReactNode; cells: { label: string; cell: ReactNode }[]; action: ReactNode; "data-limit"?: string }) {
  if (narrow)
    return (
      <div {...rest} style={{ padding: "10px 16px", borderBottom: "1px solid var(--ar-raised)", display: "flex", flexDirection: "column", gap: 6 }}>
        <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
          <div style={{ flex: 1, minWidth: 0 }}>{name}</div>
          {action}
        </div>
        {cells.map((c) => (
          <div key={c.label} style={{ display: "flex", gap: 10 }}>
            <span style={{ ...HINT, width: 92, flexShrink: 0 }}>{c.label}</span>
            <div style={{ minWidth: 0 }}>{c.cell}</div>
          </div>
        ))}
      </div>
    );
  return (
    <div {...rest} style={{ display: "grid", gridTemplateColumns: template, gap: "0 14px", alignItems: "center", padding: "9px 16px", borderBottom: "1px solid var(--ar-raised)" }}>
      <div style={{ minWidth: 0 }}>{name}</div>
      {cells.map((c) => (
        <div key={c.label} style={{ minWidth: 0 }}>
          {c.cell}
        </div>
      ))}
      <div style={{ textAlign: "right" }}>{action}</div>
    </div>
  );
}

/* ═══════════════════ the defaults ═══════════════════ */

const LIMITS_T = "minmax(0,2.1fr) minmax(0,1.3fr) minmax(0,1.5fr) minmax(0,1.1fr) 56px";

function Defaults({ resource, query, only, group }: { resource: Resource<Settings>; query: string; only: boolean; group: string }) {
  const [editing, setEditing] = useState<Limit | null>(null);
  const [opened, setOpened] = useState<string[]>([...OPEN_FIRST]);
  // Whatever is looked for is shown, wherever it stands: a folded group never hides a match.
  const looking = Boolean(query.trim()) || only || Boolean(group);
  const said = useSaid(resource.reload);
  const data = resource.data;
  const groups = useMemo(() => (data ? grouped(data, query, only, group) : []), [data, query, only, group]);
  if (resource.status === "loading")
    return (
      <Card>
        <RowBones template={LIMITS_T} cells={4} rows={8} />
      </Card>
    );
  if (!data) return <ReadState resource={resource} what="The limits" />;
  return (
    <>
      {groups.length === 0 && (
        <Card>
          <Empty title="No limit matches">{only && !query ? "Every limit stands at its starting value." : "Try another word, or clear the filters."}</Empty>
        </Card>
      )}
      {groups.map((g) => (
        <GroupCard key={g.id} group={g} open={looking || opened.includes(g.id)} onToggle={looking ? undefined : () => setOpened((o) => (o.includes(g.id) ? o.filter((x) => x !== g.id) : [...o, g.id]))} onEdit={setEditing} />
      ))}
      {editing && (
        <LimitDialog
          limit={editing}
          onClose={() => setEditing(null)}
          onDone={(ended) => {
            setEditing(null);
            said(ended);
          }}
        />
      )}
    </>
  );
}

/** Numbers that stop nothing stay on the page that uses them; the subject they belong to links there. */
const ELSEWHERE: Record<string, { href: string; label: string }> = {
  alerts: { href: "/guardrails/alerts", label: "Alert rules" },
  runs: { href: "/evals", label: "Evaluations" },
  calls: { href: "/finops/catalogue", label: "Model recommendations" },
};

/** One subject: its name and how many limits it holds; its rows once it is open. `onToggle` undefined: held open by a search or a filter. */
export function GroupCard({ group: g, open, onToggle, onEdit }: { group: Group; open: boolean; onToggle?: () => void; onEdit: (l: Limit) => void }) {
  const note = g.limits.length > 0 && g.limits.every((l) => l.atAdd) ? "Changing these doesn't change apps already added." : "";
  return (
    <Card as="section" aria-label={g.label} data-group={g.id} data-open={open ? "" : undefined}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 12px", padding: "12px 18px", borderBottom: open ? "1px solid var(--ar-line)" : undefined }}>
        <button type="button" aria-expanded={open} disabled={!onToggle} onClick={onToggle} className="focusable rounded-sm" style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, flex: "1 1 240px", textAlign: "left" }}>
          <Chevron dir={open ? "down" : "right"} />
          <span style={{ minWidth: 0 }}>
            <span style={{ display: "block", fontSize: 14, fontWeight: 600 }}>{g.label}</span>
            {note && <span style={{ ...HINT, display: "block" }}>{note}</span>}
          </span>
        </button>
        {ELSEWHERE[g.id] && (
          <Link href={ELSEWHERE[g.id].href} className="focusable rounded-sm text-[12.5px] text-dim underline">
            {ELSEWHERE[g.id].label}
          </Link>
        )}
        <span style={{ ...HINT, fontVariantNumeric: "tabular-nums" }} data-count={g.limits.length}>
          {countWords(g.limits)}
        </span>
      </div>
      {open && <LimitRows limits={g.limits} onEdit={onEdit} />}
    </Card>
  );
}

/** A group's rows, from an answer already read. */
export function LimitRows({ limits, onEdit }: { limits: Limit[]; onEdit: (l: Limit) => void }) {
  const { narrow } = useViewport();
  return (
    <>
      {!narrow && <TableHead template={LIMITS_T} cols={[{ label: "Limit" }, { label: "In force" }, { label: "At the limit" }, { label: "Where from" }, { label: "" }]} />}
      {limits.map((l) => (
        <Row
          key={l.key}
          data-limit={l.key}
          template={LIMITS_T}
          narrow={narrow}
          name={
            <>
              <span style={{ ...NAME, display: "block" }}>{l.name}</span>
              {l.fixed && <span style={{ ...HINT, display: "block" }}>{l.fixed}</span>}
            </>
          }
          cells={[
            {
              label: "In force",
              cell: (
                <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                  <span style={NUMBER} title={exactWords(l.value, l.unit) || undefined}>
                    {inForceWords(l)}
                  </span>
                  {l.waiting && <WaitingChip waiting={l.waiting} words={waitingWords(l.waiting, l.unit, l.act, l.off, l.at, l.value)} />}
                </span>
              ),
            },
            { label: "At the limit", cell: <span style={CELL}>{atWords(l)}</span> },
            { label: "Where from", cell: <span style={CELL}>{sourceWords(l)}</span> },
          ]}
          action={
            l.mayEdit ? (
              <Button variant="secondary" h={28} aria-label={`Edit ${l.name}`} onClick={() => onEdit(l)}>
                Edit
              </Button>
            ) : l.editable ? null : (
              <Chip>Fixed</Chip>
            )
          }
        />
      ))}
    </>
  );
}

/* ═══════════════════ each app's own ═══════════════════ */

const APP_T = "minmax(0,1.8fr) minmax(0,1.4fr) minmax(0,.9fr) minmax(0,1.5fr) minmax(0,1fr) 72px";

function EachApp({ resource, query, only, app, barred }: { resource: Resource<Apps>; query: string; only: boolean; app: string; barred: boolean }) {
  const { can } = useSession();
  const [open, setOpen] = useState<string[]>(app ? [app] : []);
  const [editing, setEditing] = useState<{ app: AppLimits; limit: AppLimit } | null>(null);
  const [restarting, setRestarting] = useState<AppLimits | null>(null);
  const said = useSaid(resource.reload);
  const data = resource.data;
  const shown = useMemo(() => (data ? appsShown(data.apps, query, only) : []), [data, query, only]);
  if (resource.status === "loading")
    return (
      <Card>
        <RowBones template={APP_T} cells={4} rows={5} />
      </Card>
    );
  if (!data) return <ReadState resource={resource} what="The apps' limits" />;
  // One app asked for by its address, and one found by a limit's name, are shown open.
  const isOpen = (id: string) => Boolean(app) || shown.length === 1 || open.includes(id);
  return (
    <>
      {app && !barred && (
        <span>
          <Link href="/limits?view=apps" className="focusable rounded-sm text-[12.5px] text-dim underline">
            All apps
          </Link>
        </span>
      )}
      {shown.length === 0 && (
        <Card>
          <Empty title={data.apps.length ? "No app matches" : data.scoped ? "No app you can see" : "No app is added yet"}>{data.apps.length ? (only && !query ? "Every app follows the defaults." : "Try another word, or clear the filters.") : undefined}</Empty>
        </Card>
      )}
      {shown.map((a) => {
        // Which one it reaches first is said of the whole app, whatever the filter leaves.
        const all = data.apps.find((x) => x.id === a.id) ?? a;
        return <AppCard key={a.id} app={a} all={all} open={isOpen(a.id)} onToggle={() => setOpen((o) => (o.includes(a.id) ? o.filter((x) => x !== a.id) : [...o, a.id]))} mayIam={can("iam")} onEdit={(limit) => setEditing({ app: all, limit })} onRestart={() => setRestarting(all)} />;
      })}
      {restarting && <RestartCount app={restarting} onClose={() => setRestarting(null)} onDone={() => (setRestarting(null), resource.reload())} />}
      {editing && (
        <AppLimitEdit
          app={editing.app}
          limit={editing.limit}
          onClose={() => setEditing(null)}
          onDone={(ended) => {
            setEditing(null);
            if (ended) said(ended);
            else resource.reload();
          }}
        />
      )}
    </>
  );
}

/** What is used, what is left, and, once it is reached, when there is room again. */
function Used({ l }: { l: AppLimit }) {
  const more = [
    l.reached ? (l.roomAt ? `Room again ${stamp(l.roomAt)}` : "") : l.left !== null && l.metric ? `${numberWords(Math.max(l.left, 0), l.unit).replace(/ a minute$/, "")} left` : "",
    l.uncounted > 0 ? `${l.uncounted.toLocaleString("en-GB")} with no price, not counted` : "",
  ].filter(Boolean);
  return (
    <span style={{ ...CELL, fontVariantNumeric: "tabular-nums" }}>
      {usedWords(l) || "–"}
      {more.map((m) => (
        <span key={m} style={{ ...HINT, display: "block" }}>
          {m}
        </span>
      ))}
    </span>
  );
}

export function AppCard({ app: a, all = a, open, onToggle, mayIam, onEdit, onRestart }: { app: AppLimits; /** The same app with every limit, when `app` holds only the ones looked for. */ all?: AppLimits; open: boolean; onToggle: () => void; mayIam: boolean; onEdit: (l: AppLimit) => void; onRestart: () => void }) {
  const lowest = lowestOf(all);
  // Its daily dollars, said when nothing refuses on dollars.
  const alertAt = all.limits.find((l) => l.key === "usd_per_day");
  const reached = all.limits.filter((l) => l.reached);
  const { narrow } = useViewport();
  return (
    <Card as="section" aria-label={a.name} data-app={a.id}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 12px", padding: "12px 18px", borderBottom: open ? "1px solid var(--ar-line)" : undefined }}>
        <button type="button" aria-expanded={open} onClick={onToggle} className="focusable rounded-sm" style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0, flex: "1 1 240px", textAlign: "left" }}>
          <Chevron dir={open ? "down" : "right"} />
          <span style={{ minWidth: 0 }}>
            <span style={{ display: "block", fontSize: 14, fontWeight: 600, overflowWrap: "anywhere" }}>{a.name}</span>
            <span style={{ ...HINT, display: "block" }}>
              {[KIND[a.kind], !a.approved && "waiting for approval"].filter(Boolean).join(", ")}
            </span>
          </span>
        </button>
        {reached.length > 0 && <Chip tone="err">Limit reached</Chip>}
        <span style={CELL} data-lowest={lowest?.key ?? ""}>
          {lowest ? (
            <>
              Reached first: <span style={NUMBER}>{numberWords(nowInForce(lowest), lowest.unit)}</span> a {lowest.window}
              {lowest.used !== null && `, ${usedWords(lowest)} used`}
            </>
          ) : (
            // Nothing stops it on dollars: the number that raises an alert is said, never "no limit".
            alertAt && (
              <>
                <span style={NUMBER}>{numberWords(alertAt.value, alertAt.unit)}</span> a day, alert only
              </>
            )
          )}
        </span>
        {a.mayEdit && all.limits.some((l) => l.restartable) && (
          <Button variant="secondary" h={28} aria-label={`Start counting again for ${a.name}`} onClick={onRestart}>
            Start counting again
          </Button>
        )}
        <Link href={recordHref(a.id)} className="focusable rounded-sm text-[12.5px] text-dim underline" aria-label={`Open ${a.name}`}>
          Open the app
        </Link>
      </div>
      {open && all.countingSince && <p style={{ ...HINT, margin: 0, padding: "8px 18px", borderBottom: "1px solid var(--ar-raised)" }}>{countingSince({ counting_since: all.countingSince, restarted_by: "", restarted_used_usd: null })}</p>}
      {open && !narrow && <TableHead template={APP_T} cols={[{ label: "Limit" }, { label: "In force" }, { label: "Used" }, { label: "At the limit" }, { label: "Where from" }, { label: "" }]} />}
      {open &&
        a.limits.map((l) => (
          <Row
            key={l.key}
            data-limit={l.key}
            template={APP_T}
            narrow={narrow}
            name={<span style={NAME}>{l.name}</span>}
            cells={[
              {
                label: "In force",
                cell: (
                  <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                    <span style={NUMBER}>{numberWords(nowInForce(l), l.unit)}</span>
                    {l.raisedTo !== null && <span style={HINT}>Raised for now from {numberWords(l.value, l.unit)}</span>}
                    {l.reached && <Chip tone="err">Reached</Chip>}
                    {lowest?.key === l.key && <Chip>Reached first</Chip>}
                    {l.waiting && <WaitingChip waiting={l.waiting} words={waitingWords(l.waiting, l.unit)} />}
                  </span>
                ),
              },
              { label: "Used", cell: <Used l={l} /> },
              { label: "At the limit", cell: <span style={CELL}>{l.at}</span> },
              { label: "Where from", cell: <span style={CELL}>{l.own ? "Its own" : "Default"}</span> },
            ]}
            action={
              mayChange(a, l, mayIam) ? (
                <Button variant="secondary" h={28} aria-label={`Edit ${l.name} for ${a.name}`} onClick={() => onEdit(l)}>
                  {l.own ? "Edit" : "Set own"}
                </Button>
              ) : null
            }
          />
        ))}
    </Card>
  );
}
