"use client";

import { useEffect, useMemo, useState } from "react";
import { DEPLOYMENT_CONTROLS_PATH, deploymentControlsOf, type ControlValue, type DeploymentControl, type DeploymentControls as Answer } from "@/lib/api/connections";
import { ApiError, getJson, sendJson } from "@/lib/api/shell";
import { controlSourcesOf, sentForApprovalOf, type SentForApproval } from "@/lib/api/security-ui";
import { stamp } from "@/lib/when";
import { useSession } from "@/lib/use-session";
import { Button, Tag } from "./ui";
import { Input } from "./forms";
import { Failure } from "./pending";
import { ServerListControl, isServerList } from "./security/server-list-control";
import { SentForApprovalLine } from "./security/sent-for-approval";

/**
 * The body of Configuration's Controls panel (components/configuration.tsx, id "controls"): how strictly the
 * platform holds, one row per control, drawn from the service's own list (`GET /api/controls/settings`).
 * A save posts only the keys that changed (`POST /api/controls/settings`, configure). A tightening applies at once; a
 * loosening answers 202 `{change}` while loosening takes two admins, and the row says "sent for
 * approval" until a second person decides. A value the deployment starts at (CONTROL_DEFAULTS) is marked as such. A
 * person without "configure" sees every field disabled, with the reason.
 */

/** The controls answer with each row's source (stored, deployment default, code), as GET/POST /api/controls/settings give it. */
export interface ControlsRead {
  answer: Answer;
  sources: ReturnType<typeof controlSourcesOf>;
}

export function controlsReadOf(body: unknown, method: string): ControlsRead {
  const o = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  if (!Array.isArray(o.controls)) throw new Error(`${method} ${DEPLOYMENT_CONTROLS_PATH} answered without a list of controls`);
  return { answer: deploymentControlsOf(body), sources: controlSourcesOf(body) };
}

/** A save's outcome: applied (the controls as stored now) or sent for approval (with the controls as they still are). */
export type SaveOutcome = { applied: ControlsRead; sent: SentForApproval | null };

/** POST only the changed keys; a 202 `{change}` is a request waiting for a second person, not a failure. */
export async function saveControls(changed: Record<string, ControlValue>): Promise<SaveOutcome> {
  const body = await sendJson("POST", DEPLOYMENT_CONTROLS_PATH, changed, { read: (b) => b });
  const sent = sentForApprovalOf(body);
  const o = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  return { applied: Array.isArray(o.controls) ? controlsReadOf(body, "POST") : { answer: { controls: [], updated_at: null, updated_by: "" }, sources: {} }, sent };
}

/** What the row holds while it is edited: a choice's value, or a number as typed. */
type Draft = Record<string, string>;

const draftOf = (a: Answer): Draft => Object.fromEntries(a.controls.map((c) => [c.key, String(c.value)]));

/** The draft as the value it would save, or null when a number is not one the control takes. */
function parsed(c: DeploymentControl, raw: string): ControlValue | null {
  if (c.kind === "choice") return c.options.some((o) => o.value === raw) ? raw : null;
  if (c.kind === "list") {
    const names = raw.split(",").map((n) => n.trim().toLowerCase()).filter(Boolean);
    return names.every((n) => (isServerList(c.key) ? /^[a-z][a-z0-9-]{0,62}$/ : /^[a-z][a-z0-9-]{0,40}[a-z0-9]$/).test(n)) ? Array.from(new Set(names)).join(", ") : null;
  }
  if (raw.trim() === "") return null;
  const n = Number(raw);
  if (!Number.isInteger(n)) return null;
  if ((c.min !== null && n < c.min) || (c.max !== null && n > c.max)) return null;
  return n;
}

const range = (c: DeploymentControl) => [c.min !== null && c.max !== null ? `${c.min}–${c.max}` : c.min !== null ? `${c.min} or more` : c.max !== null ? `up to ${c.max}` : "", c.unit].filter(Boolean).join(" ");

/** Which rows a panel draws: the changes that can take two admins, or every other control. */
export type ControlRows = "two" | "rest";

export function DeploymentControls({ rows = "rest" }: { rows?: ControlRows }) {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [sources, setSources] = useState<ControlsRead["sources"]>({});
  const [sent, setSent] = useState<SentForApproval | null>(null);
  const [unread, setUnread] = useState("");
  const [draft, setDraft] = useState<Draft>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [refused, setRefused] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let live = true;
    getJson(DEPLOYMENT_CONTROLS_PATH, { read: (b) => controlsReadOf(b, "GET") })
      .then((r) => live && (setAnswer(r.answer), setSources(r.sources), setDraft(draftOf(r.answer)), setUnread("")))
      .catch((e) => live && (e as Error)?.name !== "AbortError" && setUnread(e instanceof ApiError ? `${e.text} (${e.status || "no answer"} from GET ${DEPLOYMENT_CONTROLS_PATH})` : (e as Error).message));
    return () => {
      live = false;
    };
  }, []);
  return <DeploymentControlsView rows={rows} answer={answer} sources={sources} unread={unread} draft={draft} setDraft={setDraft} busy={busy} setBusy={setBusy} error={error} setError={setError} refused={refused} setRefused={setRefused} saved={saved} setSaved={setSaved} sent={sent} setSent={setSent} setAnswer={setAnswer} setSources={setSources} />;
}

/** The panel itself, from state the caller holds (apart so a recorded answer renders on its own). */
export function DeploymentControlsView({
  rows = "rest",
  answer,
  sources,
  unread,
  draft,
  setDraft,
  busy,
  setBusy,
  error,
  setError,
  refused,
  setRefused,
  saved,
  setSaved,
  sent,
  setSent,
  setAnswer,
  setSources,
}: {
  rows?: ControlRows;
  answer: Answer | null;
  sources: ControlsRead["sources"];
  unread: string;
  draft: Draft;
  setDraft: (f: (d: Draft) => Draft) => void;
  busy: boolean;
  setBusy: (b: boolean) => void;
  error: string;
  setError: (s: string) => void;
  refused: string;
  setRefused: (s: string) => void;
  saved: boolean;
  setSaved: (b: boolean) => void;
  sent: SentForApproval | null;
  setSent: (s: SentForApproval | null) => void;
  setAnswer: (a: Answer) => void;
  setSources: (s: ControlsRead["sources"]) => void;
}) {
  const { session, loaded } = useSession();
  // A person without "configure" may read every control but change none: each field is disabled, with the reason.
  const denied = loaded && session !== null && !session.permissions.includes("configure");
  const deniedWhy = denied ? `Needs the "configure" permission. Your roles: ${session?.appRoles.join(", ") || "none"}.` : undefined;

  const controls = useMemo(() => (answer?.controls ?? []).filter((c) => (rows === "two" ? c.secondAdmin : !c.secondAdmin && !c.replaced)), [answer, rows]);
  /** Only what differs from the value as stored. */
  const changed = useMemo(() => {
    const out: Record<string, ControlValue> = {};
    for (const c of controls) {
      const v = parsed(c, draft[c.key] ?? String(c.value));
      if (v !== null && v !== c.value) out[c.key] = v;
    }
    return out;
  }, [controls, draft]);
  const invalid = controls.filter((c) => parsed(c, draft[c.key] ?? String(c.value)) === null);
  const dirty = controls.some((c) => (draft[c.key] ?? String(c.value)) !== String(c.value));

  const set = (key: string, raw: string) => {
    setSaved(false);
    setRefused("");
    setDraft((d) => ({ ...d, [key]: raw }));
  };
  const undo = () => {
    if (answer) setDraft(() => draftOf(answer));
    setError("");
    setRefused("");
  };

  const save = async () => {
    setBusy(true);
    setError("");
    setRefused("");
    setSaved(false);
    setSent(null);
    try {
      const out = await saveControls(changed);
      if (out.applied.answer.controls.length) {
        setAnswer(out.applied.answer);
        setSources(out.applied.sources);
        setDraft(() => draftOf(out.applied.answer));
      }
      if (out.sent) setSent(out.sent);
      else setSaved(true);
    } catch (e) {
      if (e instanceof ApiError) {
        setError(`${e.text} (${e.status || "no answer"} from POST ${DEPLOYMENT_CONTROLS_PATH})`);
        const field = e.body && typeof e.body === "object" ? (e.body as Record<string, unknown>).field : undefined;
        setRefused(typeof field === "string" ? field : "");
      } else setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col">
      {unread && (
        <div className="px-4 py-2.5">
          <Failure inline what="The controls could not be read" message={unread} />
        </div>
      )}
      {!answer && !unread && <span className="px-4 py-2.5 text-[11.5px] text-faint">Reading the controls&hellip;</span>}
      {answer && controls.length === 0 && <span className="px-4 py-2.5 text-[11.5px] text-dim">The service lists no control.</span>}
      {controls.map((c) => {
        const raw = draft[c.key] ?? String(c.value);
        const v = parsed(c, raw);
        const fromDefault = String(v ?? raw) !== String(c.default);
        const bad = v === null || refused === c.key;
        const onDeploymentDefault = sources[c.key]?.source === "deployment";
        const locked = busy || denied;
        return (
          <div key={c.key} className={`flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-line px-4 py-2 first:border-t-0 ${refused === c.key ? "bg-err/5" : ""}`}>
            <span className="flex min-w-0 grow basis-[16rem] flex-col gap-0.5">
              <span className="flex flex-wrap items-center gap-2 text-[12px] text-fg">
                {c.label}
                {fromDefault && (
                  <span title={`Default: ${c.kind === "choice" ? (c.options.find((o) => o.value === c.default)?.label ?? c.default) : c.kind === "list" ? c.default || (isServerList(c.key) ? "not set" : "any") : `${c.default}${c.unit ? ` ${c.unit}` : ""}`}`}>
                    <Tag tone="warn">changed</Tag>
                  </span>
                )}
                {onDeploymentDefault && (
                  <span title="This deployment starts this control at another value than the platform's default; nobody has stored a value." data-deployment-default={c.key}>
                    <Tag tone="neutral">deployment default</Tag>
                  </span>
                )}
              </span>
              {c.about && <span className="text-[10.5px] leading-[1.45] text-faint">{aboutShown(c.about)}</span>}
            </span>
            {c.kind === "choice" ? (
              <span role="radiogroup" aria-label={c.label} className="inline-flex max-w-full shrink-0 flex-wrap gap-px rounded-md border border-line bg-raise p-px">
                {c.options.map((o) => (
                  <button
                    key={o.value}
                    type="button"
                    role="radio"
                    aria-checked={raw === o.value}
                    disabled={locked}
                    title={deniedWhy}
                    onClick={() => set(c.key, o.value)}
                    className={`focusable cursor-pointer rounded-sm px-2.5 py-0.5 text-[11.5px] font-medium disabled:cursor-not-allowed ${raw === o.value ? (o.value === c.default ? "bg-ink text-on-ink" : "bg-warn text-on-solid") : "bg-surface text-dim hover:text-fg"}`}
                  >
                    {o.label}
                  </button>
                ))}
              </span>
            ) : isServerList(c.key) ? (
              <ServerListControl label={c.label} value={raw} disabled={locked} title={deniedWhy} onChange={(x) => set(c.key, x)} />
            ) : c.kind === "list" ? (
              <span className="block w-[260px] max-w-full shrink-0">
                <Input value={raw} onChange={(x) => set(c.key, x)} invalid={bad} disabled={locked} aria-label={c.label} autoComplete="off" placeholder="Any" />
              </span>
            ) : (
              <span className="flex shrink-0 items-center gap-2">
                <span className="block w-[92px]">
                  <Input type="number" value={raw} onChange={(x) => set(c.key, x)} invalid={bad} disabled={locked} aria-label={c.label} autoComplete="off" />
                </span>
                {range(c) && <span className="tnum text-[11px] text-faint">{range(c)}</span>}
              </span>
            )}
          </div>
        );
      })}
      {error && (
        <div className="border-t border-line px-4 py-2">
          <Failure inline message={error} />
        </div>
      )}
      {answer && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-2.5">
          {invalid.length > 0 ? (
            <span className="min-w-0 grow text-[11px] text-err">{invalid[0].kind === "choice" ? `${invalid[0].label}: pick one.` : invalid[0].kind === "list" ? `${invalid[0].label}: names in lower case, separated by commas.` : `${invalid[0].label} takes a whole number${range(invalid[0]) ? `, ${range(invalid[0])}` : ""}.`}</span>
          ) : (
            <span className="min-w-0 grow text-[10.5px] text-faint">{answer.updated_at ? `Last changed ${stamp(answer.updated_at) || answer.updated_at}${answer.updated_by ? ` by ${answer.updated_by}` : ""}` : "As the platform ships."}</span>
          )}
          {saved && <span className="text-[11px] text-ok">Saved.</span>}
          {sent && <SentForApprovalLine sent={sent} what={rows === "two" ? "Turning this to one admin" : "Loosening a control"} who={rows === "two" ? "another platform admin" : undefined} />}
          {dirty && (
            <Button size="sm" variant="solid" tone="neutral" disabled={busy || denied} onClick={undo}>
              Undo
            </Button>
          )}
          <Button size="sm" variant="solid" tone="ink" permission="configure" loading={busy} disabled={Object.keys(changed).length === 0 || invalid.length > 0} title={invalid.length > 0 ? "Fix the marked value first" : Object.keys(changed).length === 0 ? "Nothing changed yet" : undefined} onClick={save}>
            Save
          </Button>
        </div>
      )}
    </div>
  );
}

/** A control's one line as a reader sees it: a source file the service names in brackets is left out. */
function aboutShown(about: string): string {
  return about.replace(/\s*\([\w./-]+\.(?:py|ts|tsx)\)/g, "");
}
