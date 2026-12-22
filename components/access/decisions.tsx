"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Mono, Tag } from "../ui";
import { Field, Input } from "../forms";
import { Chips, type Chip } from "../filters";
import { DrillModal } from "../drill";
import { explain, probe, readApps, readDecisions, readScopeTree, readUsers, sentenceOf, type App, type Decision, type Explained, type Read } from "@/lib/api/access-ui";
import { PickOne } from "../pick/pick";
import type { PickOption } from "../pick/logic";
import { scopeOptions } from "./who-picker";
import { appName, words } from "./people-logic";
import { stamp } from "@/lib/when";
import { useSession } from "@/lib/use-session";
import { AccessPage, Answered, Fact, LIST_POLL_MS, NotAvailable, Problem, RowOpen, StaleLine, nextShown, startPoll, type Shown } from "./parts";

/**
 * The decision log: authorization decisions the service logged (every refusal, every change, every external check
 * and token), newest first, a page of 100 at a time with "Older" from the service's cursor. A row opens the decision
 * in a modal. "Explain a decision" asks the service why it would decide as it would, without acting.
 */
export function DecisionsView() {
  const [allowed, setAllowed] = useState<"" | "true" | "false">("");
  const [pages, setPages] = useState<Decision[][]>([]);
  const [next, setNext] = useState<string | null>(null);
  /** The newest page's answer; a later poll or "Older" that fails keeps the rows and marks them stale (`nextShown`). */
  const [shown, setShown] = useState<Shown<unknown>>({ read: null, at: null, stale: null });
  const read = shown.read;
  const [more, setMore] = useState(false);
  const [open, setOpen] = useState<Decision | null>(null);
  const [explaining, setExplaining] = useState(false);
  /** Whether the service serves "explain": the button stays off, saying why, until the probe answers it does. */
  const [explainDoor, setExplainDoor] = useState<Awaited<ReturnType<typeof probe>> | null>(null);

  // "Explain" needs identity: an auditor who reads this log by audit.read is told so, without a refused request on the record.
  const { can, loaded } = useSession();
  const mayExplain = can("identity");
  useEffect(() => {
    if (!mayExplain) return;
    let live = true;
    probe("explain").then((r) => live && setExplainDoor(r));
    return () => {
      live = false;
    };
  }, [mayExplain]);
  const explainOff = explainDoor?.state !== "served";
  const explainWhy = loaded && !mayExplain ? "Needs the identity permission." : !explainDoor ? "Checking whether the service explains decisions…" : explainDoor.state === "served" ? undefined : sentenceOf(explainDoor);

  /* Every 30 s while visible the newest page is asked again; not while older pages are open (a re-read would drop them). */
  const [tick, setTick] = useState(0);
  const olderOpen = useRef(false);
  useEffect(() => {
    olderOpen.current = pages.length > 1;
  }, [pages]);
  useEffect(() => startPoll(() => !olderOpen.current && setTick((t) => t + 1), LIST_POLL_MS, document), []);

  useEffect(() => {
    let live = true;
    readDecisions({ allowed: allowed || undefined, limit: 100 }).then((r) => {
      if (!live) return;
      // A chip change empties `shown` first, so a failure here replaces only the same list's rows.
      setShown((prev) => nextShown(prev, r, true, Date.now()));
      if (r.state === "ok") {
        setPages([r.data.decisions]);
        setNext(r.data.next);
      }
    });
    return () => {
      live = false;
    };
  }, [allowed, tick]);

  const older = async () => {
    if (!next) return;
    setMore(true);
    const r = await readDecisions({ allowed: allowed || undefined, limit: 100, before: next });
    setMore(false);
    if (r.state === "ok") {
      setPages((p) => [...p, r.data.decisions]);
      setNext(r.data.next);
    } else setShown((prev) => nextShown(prev, r, true, Date.now()));
  };

  const rows = pages.flat();
  const chips: Chip[] = [
    { value: "", label: "All", active: allowed === "" },
    { value: "false", label: "Refused", active: allowed === "false", tone: "err" },
    { value: "true", label: "Allowed", active: allowed === "true", tone: "ok" },
  ];
  return (
    <AccessPage
      title="Decisions"
      line="Every refusal, change and external check, newest first."
      actions={
        <span title={explainWhy} data-explain={explainOff ? "off" : "on"}>
          <Button size="sm" variant="solid" tone="ink" disabled={explainOff} title={explainWhy} onClick={() => setExplaining(true)}>
            Explain a decision
          </Button>
        </span>
      }
    >
      <section className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1">
        <div className="border-b border-line px-4 py-2">
          <Chips
            items={chips}
            onToggle={(v) => {
              setShown({ read: null, at: null, stale: null });
              setAllowed(v as typeof allowed);
            }}
          />
        </div>
        <StaleLine stale={shown.stale} />
        <div className={read?.state === "ok" ? "" : "p-3"}>
          <Answered read={read} what="The decision log could not be read" compact>
            {() =>
              !rows.length ? (
                <p className="px-4 py-3 text-[12px] text-dim">No decision is logged{allowed ? " with this outcome" : ""}.</p>
              ) : (
                <div className="af-scroll-x">
                  <DecisionTable rows={rows} onOpen={setOpen} />
                  {next && (
                    <div className="flex justify-center border-t border-line p-2">
                      <Button size="sm" variant="solid" tone="neutral" loading={more} onClick={older}>
                        Older
                      </Button>
                    </div>
                  )}
                </div>
              )
            }
          </Answered>
        </div>
      </section>
      {open && (
        <DrillModal title={`${open.allowed ? "Allowed" : "Refused"}: ${open.action}`} subtitle={`${open.principal.label} · ${open.principal.kind}`} size="md" onClose={() => setOpen(null)}>
          <DecisionDetail d={open} />
        </DrillModal>
      )}
      {explaining && <ExplainDialog onClose={() => setExplaining(false)} />}
    </AccessPage>
  );
}

/** The explain question as the service takes it: trimmed, with the optional scope and resource left out when empty. */
export function explainQuery(f: { principal: string; app: string; action: string; scope: string; resource: string }) {
  return { principal: f.principal.trim(), app: f.app.trim(), action: f.action.trim(), scope: f.scope.trim() || undefined, resource: f.resource.trim() || undefined };
}

/**
 * Explain is a read (`GET /api/authz/explain`): who, which app, which action, and optionally where (a scope value) or which
 * record. Who, app, action and scope are picked from what the service knows, read live; a record's kind and id are typed.
 * Every field keeps a stable accessible name, so the auditor walk can allowlist and probe them (W3-access-ui-28).
 */
export function ExplainDialog({ onClose }: { onClose: () => void }) {
  const [principal, setPrincipal] = useState("");
  const [app, setApp] = useState("saros");
  const [action, setAction] = useState("");
  const [scope, setScope] = useState("");
  const [resource, setResource] = useState("");
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<Read<Explained> | null>(null);
  const [lists, setLists] = useState<{ people: PickOption[] | null; apps: App[] | null; scopes: PickOption[] | null; failed: string | null }>({ people: null, apps: null, scopes: null, failed: null });
  useEffect(() => {
    let live = true;
    void Promise.all([readUsers(), readApps(), readScopeTree()]).then(([u, a, t]) => {
      if (!live) return;
      setLists({
        people: u.state === "ok" ? u.data.map((x) => ({ key: `user:${x.id}`, title: x.name, sub: x.email ?? undefined, also: x.email ?? undefined })) : null,
        apps: a.state === "ok" ? a.data : null,
        scopes: t.state === "ok" ? [{ key: "", title: "Anywhere (no scope)" }, ...(scopeOptions(t.data) ?? [])] : null,
        failed: u.state !== "ok" ? sentenceOf(u) : a.state !== "ok" ? sentenceOf(a) : null,
      });
    });
    return () => {
      live = false;
    };
  }, []);
  const appRow = lists.apps?.find((x) => x.name === app);
  const go = async () => {
    setBusy(true);
    setAnswer(await explain(explainQuery({ principal, app, action, scope, resource })));
    setBusy(false);
  };
  return (
    <DrillModal title="Explain a decision" subtitle="Why the service would decide as it would; nothing is done." size="md" onClose={onClose}>
      <div className="flex flex-col gap-3 p-4">
        <Field label="Person">
          <PickOne label="Principal" options={lists.people} failed={lists.failed} value={principal} onChange={setPrincipal} moreTitle="Choose a person" />
        </Field>
        <Field label="App">
          <PickOne label="App" options={lists.apps ? lists.apps.map((x) => ({ key: x.name, title: appName(x.name, lists.apps) })) : null} failed={lists.failed} value={app} onChange={(k) => (setApp(k), setAction(""))} moreTitle="Choose an app" />
        </Field>
        <Field label="Action">
          <PickOne label="Action" options={appRow ? (appRow.actions ?? []).map((x) => ({ key: x.name, title: x.means || words(x.name) })) : null} failed={lists.failed} value={action} onChange={setAction} empty="This app has no actions." moreTitle="Choose an action" />
        </Field>
        <Field label="Where" hint="Optional: a scope value, or a record below instead.">
          <PickOne label="Scope" options={lists.scopes} value={scope} onChange={setScope} moreTitle="Choose where" />
        </Field>
        <Field label="A record (optional)" hint="Its kind and id, for example workload:the-id.">
          <Input value={resource} onChange={setResource} mono aria-label="Resource" />
        </Field>
        {answer?.state === "unavailable" && <NotAvailable read={answer} compact />}
        {answer?.state === "error" && <Problem message={answer.message} />}
        {answer?.state === "ok" && (
          <div className="rounded-md border border-line p-3">
            <Fact k="Decision">{answer.data.allowed === null ? "Not given" : answer.data.allowed ? <Tag tone="ok">Allowed</Tag> : <Tag tone="err">Refused</Tag>}</Fact>
            <Fact k="Reason">{answer.data.reason ?? "none given"}</Fact>
            <Fact k="Grants">{answer.data.grants.length ? answer.data.grants.join(", ") : "none"}</Fact>
          </div>
        )}
        <span className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="solid" tone="neutral" onClick={onClose}>
            Close
          </Button>
          <Button size="sm" variant="solid" tone="ink" loading={busy} disabled={!principal.trim() || !app.trim() || !action.trim()} onClick={go}>
            Explain
          </Button>
        </span>
      </div>
    </DrillModal>
  );
}

/** A recorded word as a label: its first letter capital. */
const cap = (s: string): string => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** How a decision was asked, in words: `sso` an app's sign-in, `check` an app's own check; any other as recorded. */
const VIA: Record<string, string> = { sso: "Sign-in", check: "App check" };
export const viaWords = (via: string): string => VIA[via] ?? cap(via);

/** Where a decision applies: a recorded word ("anywhere") as a label, a scope value as recorded; none recorded reads Anywhere. */
const scopeWords = (scope: string | null): string => (!scope ? "Anywhere" : /^[a-z]+$/.test(scope) ? cap(scope) : scope);

/** The log's rows: when, who, app, action, where, via (`sso` for an app entry, `check` for an app's check) and outcome. */
export function DecisionTable({ rows, onOpen }: { rows: Decision[]; onOpen: (d: Decision) => void }) {
  return (
    <table className="w-full border-collapse text-[12px]">
      <thead>
        <tr className="border-b border-line text-left text-[10.5px] text-faint">
          <th className="px-4 py-2 font-medium">When</th>
          <th className="px-4 py-2 font-medium">Who</th>
          <th className="px-4 py-2 font-medium">App</th>
          <th className="px-4 py-2 font-medium">Action</th>
          <th className="px-4 py-2 font-medium">Where</th>
          <th className="px-4 py-2 font-medium">Via</th>
          <th className="px-4 py-2 font-medium">Outcome</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((d) => (
          <tr key={d.id} className="cursor-pointer border-b border-line last:border-0 hover:bg-raise/50" onClick={() => onOpen(d)}>
            <td className="tnum px-4 py-2 whitespace-nowrap text-dim">
              <RowOpen label={`Open the decision on ${d.action} for ${d.principal.label}`} onOpen={() => onOpen(d)}>
                {d.at ? stamp(d.at, { zone: false }) : "—"}
              </RowOpen>
            </td>
            <td className="px-4 py-2 text-fg">{d.principal.label}</td>
            <td className="px-4 py-2 text-dim">{d.app ? appName(d.app, null) : "—"}</td>
            <td className="px-4 py-2">
              <Mono className="text-[11.5px]">{d.action}</Mono>
            </td>
            <td className="px-4 py-2 text-dim">{d.resource ? `${d.resource.kind} ${d.resource.id}` : scopeWords(d.scope)}</td>
            <td className="px-4 py-2 text-dim">{d.via ? viaWords(d.via) : "—"}</td>
            <td className="px-4 py-2">{d.allowed ? <Tag tone="ok">Allowed</Tag> : <Tag tone="err">Refused</Tag>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** One decision in full, in the drill-down: the reason in the service's words, the grants it used, the caller that asked. */
export function DecisionDetail({ d }: { d: Decision }) {
  return (
    <div className="p-4">
      <Fact k="When">{d.at ? stamp(d.at) : "unknown"}</Fact>
      <Fact k="App">{d.app ? appName(d.app, null) : "—"}</Fact>
      <Fact k="Scope">{scopeWords(d.scope)}</Fact>
      {d.resource && <Fact k="Resource">{`${d.resource.kind} ${d.resource.id}`}</Fact>}
      <Fact k="Reason">{d.reason ?? "the log gives none"}</Fact>
      <Fact k="Grants">{d.grants.length ? d.grants.map((g) => <Mono key={g} className="mr-1 text-[11px]">{g}</Mono>) : "none"}</Fact>
      <Fact k="Via">{d.via ? viaWords(d.via) : "—"}</Fact>
      {d.caller && (
        <Fact k="Caller">
          <Mono className="text-[11px]">{d.caller}</Mono>
        </Fact>
      )}
      {d.method && d.path && (
        <Fact k="Request">
          <Mono className="text-[11px]">
            {d.method} {d.path}
          </Mono>
        </Fact>
      )}
      {d.skipped ? <Fact k="Folded in">{`${d.skipped} like it in the minute before`}</Fact> : null}
    </div>
  );
}
