"use client";

import { Subagents } from "./subagents";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { downloadEnv, readConnect, said, statusOf, testConnection, type ConnectPage, type ConnectValue, type OwedItem, type TestResult } from "@/lib/api/connect";
import { TestSignIn } from "../app-signin";
import { useViewport } from "../kit/hooks";
import { KeyValue, RelTime, Tag } from "../kit/meta";
import { Bone, Button, ButtonLink, Callout, Card, CardHead, Icon, Segmented, StepLine, Well } from "../kit/primitives";
import { MoreButton, SearchDialog, matches } from "../kit/SearchDialog";
import { useToast } from "../kit/Toast";
import { canApprove, CheckChip, Code, Copy, Failed, Group, HINT, Line, Lines, OwedChip, PAD, SMALL, exact, localTimes, stopsText, whoText } from "./parts";
import { KeyCard, SecretCard } from "./secrets";
import { standingWords } from "./state";
import { AddPeople } from "./team";

/**
 * Everything an app's team needs to connect it, from the service's one answer. `reference` is a workload's id, or `app:<name>` for
 * a sign-in app. `signInTest` is a slot for App sign-in's own "Test sign-in". Used as a tab of the app's record, as its page, and
 * as the only screen of a person who is on its team and holds no role.
 */
export function Connect({ reference, signInTest, onRead }: { reference: string; signInTest?: ReactNode; onRead?: (page: ConnectPage) => void }) {
  const [got, setGot] = useState<{ ref: string; page: ConnectPage | null; error: string; status: number }>({ ref: "", page: null, error: "", status: 0 });
  const [tick, setTick] = useState(0);
  const again = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    let live = true;
    readConnect(reference).then(
      (page) => {
        if (!live) return;
        setGot({ ref: reference, page, error: "", status: 200 });
        onRead?.(page);
      },
      (e: unknown) => live && setGot({ ref: reference, page: null, error: said(e), status: statusOf(e) }),
    );
    return () => {
      live = false;
    };
  }, [reference, tick, onRead]);
  if (got.ref !== reference) return <Loading />;
  if (!got.page)
    return (
      <Card style={{ padding: PAD, display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 10 }}>
        {got.status === 403 || got.status === 404 ? (
          <p style={SMALL}>You cannot open this app&apos;s Connect page. An access admin adds people to an app&apos;s team.</p>
        ) : (
          <>
            <Failed>This page could not be read. {got.error}</Failed>
            <Button h={32} onClick={again}>
              Try again
            </Button>
          </>
        )}
      </Card>
    );
  return <ConnectBody page={got.page} onChanged={again} signInTest={signInTest} />;
}

/** An action in a full sentence wraps on a phone instead of pushing the page sideways. */
const WRAPS = { height: "auto", minHeight: 32, padding: "6px 14px", whiteSpace: "normal", flexShrink: 1 } as const;

export type Where = "cluster" | "outside";

/** Where each app runs, as last chosen in this browser: it says nothing of a person, so it outlives a sign-out. */
const whereSlot = (ref: string) => `saros.connect.where.${ref}`;

/** The choice kept for this app, else what the deployment's addresses suggest. */
export function whereOf(ref: string, addresses: ConnectPage["addresses"]): Where {
  try {
    const kept = window.localStorage.getItem(whereSlot(ref));
    if (kept === "cluster" || kept === "outside") return kept;
  } catch {
    /* no storage in this browser: nothing was kept */
  }
  return addresses.cluster.address || !addresses.outside.address ? "cluster" : "outside";
}

export function keepWhere(ref: string, where: Where): void {
  try {
    window.localStorage.setItem(whereSlot(ref), where);
  } catch {
    /* as above */
  }
}

export function ConnectBody({ page, onChanged, signInTest }: { page: ConnectPage; onChanged: () => void; signInTest?: ReactNode }) {
  const [where, setWhere] = useState<Where>(() => whereOf(page.app.ref, page.addresses));
  const pick = (w: Where) => {
    keepWhere(page.app.ref, w);
    setWhere(w);
  };
  return (
    <div data-connect={page.app.ref} style={{ display: "flex", flexDirection: "column", gap: 14, minWidth: 0 }}>
      <Missing page={page} onChanged={onChanged} />
      <Values page={page} where={where} onWhere={pick} />
      {where === "cluster" && <OwnSide page={page} />}
      {page.keys && <KeyCard page={page} onChanged={onChanged} />}
      <SecretCard page={page} onChanged={onChanged} />
      <Test page={page} where={where} />
      {signInTest ?? <SignIn page={page} />}
      <May page={page} />
      <Subagents reference={page.app.ref} />
      <Told page={page} />
    </div>
  );
}

/* ═══════════════════ sign-in ═══════════════════ */

/**
 * The test, for those who may read sign-in settings. A team is told who runs it, and, while no sign-in is registered, who registers
 * it and what to send them.
 */
function SignIn({ page }: { page: ConnectPage }) {
  if (page.app.retired || !page.signin) return null;
  const { clients, app, saml } = page.signin;
  if (page.via === "permission") return clients.length ? <TestSignIn app={app} /> : null;
  const names = page.access_admins.people ?? [];
  const admins = <p style={SMALL}>{names.length ? <>Access admins: <b>{names.join(", ")}</b>.</> : "Nobody is an access admin on this Saros now. Ask DevOps."}</p>;
  if (clients.length || saml)
    return (
      <Card as="section" data-sign-in="test">
        <CardHead title="Test sign-in" />
        <div style={{ padding: PAD, display: "grid", gap: 6 }}>
          <p style={SMALL}>Only an access admin can run Test sign-in. Ask one when your app is ready.</p>
          {admins}
        </div>
      </Card>
    );
  return (
    <Card as="section" data-sign-in="missing">
      <CardHead title="Sign-in" sub="Only for an app people sign in to through Saros." />
      <div style={{ padding: PAD, display: "grid", gap: 6 }}>
        <p style={SMALL}>
          Your app&apos;s sign-in is not registered, so nobody can sign in to it through Saros. Only an access admin can register it. Send them these two addresses of your app:
        </p>
        <ul style={{ ...SMALL, paddingLeft: 18 }}>
          <li>
            <b>Return address</b>: where your app receives a finished sign-in, letter for letter. Example: <Code>https://app.example.com/callback</Code>
          </li>
          <li>
            <b>Sign-out address</b>: the page people land on after they sign out. Example: <Code>https://app.example.com/</Code>
          </li>
        </ul>
        {admins}
      </div>
    </Card>
  );
}

/* ═══════════════════ what is missing ═══════════════════ */

export function headline(page: ConnectPage): ReactNode {
  if (page.app.retired) return "This app is retired. Its key and sign-in no longer work.";
  const waits = page.approval?.state === "awaiting" ? page.approval : null;
  if (waits)
    return (
      <>
        {waits.enforced === false ? (
          <>
            <b>Not approved yet.</b> Its calls go on meanwhile.
          </>
        ) : (
          <>
            <b>It waits for approval</b> since {exact(waits.since)}. Its calls are refused until then, and testing its connection works now.
          </>
        )}{" "}
        {canApprove(waits.approvers)}
      </>
    );
  const words = standingWords(page.standing, page.app.sort === "signin");
  if (!words) return null;
  return (
    <>
      <b>{words.word}.</b> {words.said}
      {page.standing.state === "ready" && " Fill in the env file, then run the check where your app runs."}
    </>
  );
}

function Missing({ page, onChanged }: { page: ConnectPage; onChanged: () => void }) {
  const [adding, setAdding] = useState(false);
  const open = page.owed.filter((i) => i.state !== "done");
  const done = page.owed.filter((i) => i.state === "done");
  const [all, setAll] = useState(false);
  const shown = all ? [...open, ...done] : open;
  return (
    <>
      <Callout>{headline(page)}</Callout>
      {page.owed.length > 0 && (
        <Card as="section">
          <CardHead
            title="What it needs"
            sub={`${done.length} of ${page.owed.length} done`}
            right={
              done.length > 0 &&
              open.length > 0 && (
                <Button variant="ghost" h={28} aria-expanded={all} onClick={() => setAll(!all)}>
                  {all ? "Hide what is done" : "Show what is done"}
                </Button>
              )
            }
          />
          <Lines label="What it needs">
            {(open.length ? shown : done).map((i, n) => (
              <Line
                key={i.id}
                first={n === 0}
                title={i.what}
                chip={<OwedChip state={i.state} word={i.id === "key" && i.state === "not known" && page.standing.key_unused ? "not used yet" : undefined} />}
                right={
                  i.id === "team" && i.state !== "done" ? (
                    // The place to add people, here: a link would lead back to this same page.
                    page.may.team && (
                      <Button h={32} style={WRAPS} onClick={() => setAdding(true)}>
                        {i.action}
                      </Button>
                    )
                  ) :
                  i.state !== "done" &&
                  i.action &&
                  i.who.link && (
                    <ButtonLink href={i.who.link} variant="secondary" h={32} style={WRAPS}>
                      {i.action} <Icon name="arrowRight" />
                    </ButtonLink>
                  )
                }
              >
                <p style={SMALL}>{localTimes(i.detail)}</p>
                {i.state !== "done" && (
                  <p style={HINT}>
                    {(i.id === "team" ? page.may.team : i.who.link) || !i.action ? "" : `${i.action}. `}
                    {whoText(i.who)}
                  </p>
                )}
              </Line>
            ))}
          </Lines>
        </Card>
      )}
      {adding && <AddPeople reference={page.app.ref} on={new Set()} onClose={() => setAdding(false)} onDone={() => (setAdding(false), onChanged())} />}
    </>
  );
}

/* ═══════════════════ the values ═══════════════════ */

const GROUPS: [ConnectValue["group"], string][] = [
  ["address", "Where to call"],
  ["identity", "Who it is"],
  ["models", "Model"],
  ["signin", "Sign-in"],
];

function Values({ page, where, onWhere }: { page: ConnectPage; where: Where; onWhere: (w: Where) => void }) {
  const [client, setClient] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const toast = useToast();
  const { narrow } = useViewport();
  const clients = page.signin?.clients ?? [];
  const save = () => {
    setBusy(true);
    setError("");
    downloadEnv(page.app.ref, where, client)
      .then((name) => toast.show(`Saved ${name}. The secrets in it are empty.`))
      .catch((e: unknown) => setError(said(e)))
      .finally(() => setBusy(false));
  };
  return (
    <Card as="section">
      <CardHead
        title="Values"
        sub="The env file has them all, with the secrets left empty."
        right={
          page.may.env && (
            <Button variant="primary" h={32} disabled={busy} onClick={save}>
              {busy ? "Preparing…" : "Download env file"}
            </Button>
          )
        }
      />
      <div style={{ padding: PAD, display: "flex", flexWrap: "wrap", alignItems: "center", gap: "10px 18px" }}>
        <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, fontSize: 12.5 }}>
          The app runs
          <Segmented
            label="Where the app runs"
            size="filter"
            value={where}
            onChange={onWhere}
            options={[
              { value: "cluster", label: "In Saros's cluster" },
              { value: "outside", label: "Elsewhere" },
            ]}
          />
        </span>
          {clients.length > 1 && clients.length <= 5 && (
            <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, fontSize: 12.5 }}>
              Sign-in client
              <Segmented label="Sign-in client" size="filter" value={client || clients[0].client_id} onChange={setClient} options={clients.map((c) => ({ value: c.client_id, label: c.name }))} />
            </span>
          )}
        <p style={SMALL} data-run-where="">
          Run your {page.app.sort === "agent" ? "agent" : "app"}, and the check, where it is deployed. Saros can&apos;t be reached from a laptop or the office network.
        </p>
        {error && <Failed>The file was not made. {error}</Failed>}
      </div>
      {GROUPS.map(([g, title]) => {
        const of = page.values.filter((v) => v.group === g && (!v.where || v.where === where));
        if (!of.length) return null;
        return (
          <Group key={g} title={title}>
            <KeyValue layout={narrow ? "across" : "rows"} style={narrow ? { flexDirection: "column", gap: 14 } : { gridTemplateColumns: "170px minmax(0, 1fr)", gap: "14px 16px" }} items={of.map((v) => ({ label: v.label, value: <Value v={v} names={v.key === "model" ? page.models.allowed.map((m) => m.id) : []} /> }))} />
          </Group>
        );
      })}
      {page.signin_unread && (
        <Group title="Sign-in">
          <p style={SMALL}>This app has sign-in settings. You need the identity permission to see them.</p>
        </Group>
      )}
    </Card>
  );
}

/** What a team in Saros's own cluster does on its side: the network rule, the address, a key from here. */
function OwnSide({ page }: { page: ConnectPage }) {
  return (
    <Card as="section">
      <CardHead title="On your side" sub="Three things only your team can do, for an app in the same cluster as Saros." />
      <ol aria-label="On your side" style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {page.own_side.map((s, i) => (
          <Line
            key={s.id}
            first={i === 0}
            title={
              <>
                {i + 1}. {s.do}
              </>
            }
            right={s.value && <Copy text={s.value} label={s.id === "network" ? "Saros's namespace" : "Saros's address"} />}
          >
            {s.value && <Code>{s.value}</Code>}
            {s.unset && <p style={{ ...SMALL, color: "var(--ar-err)" }}>{s.unset}</p>}
            <p style={HINT}>{s.detail}</p>
          </Line>
        ))}
      </ol>
    </Card>
  );
}

/** `names`: with nothing set, what the app may name in its place; nothing is wrong then. */
function Value({ v, names }: { v: ConnectValue; names: string[] }) {
  return (
    <span data-value={v.key} style={{ display: "flex", flexDirection: "column", gap: 3, minWidth: 0, textAlign: "left" }}>
      <span style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10, minWidth: 0 }}>
        {v.value ? <Code>{v.value}</Code> : <span style={{ fontSize: 12.5, color: names.length ? "var(--ar-text2)" : "var(--ar-err)", minWidth: 0 }}>
            {v.unset} {names.length > 0 && <Code>{`${names.slice(0, 5).join(", ")}${names.length > 5 ? ` and ${names.length - 5} more` : ""}`}</Code>}
          </span>}
        {v.value && <Copy text={v.value} label={v.label} />}
      </span>
      <span style={HINT}>
        {v.what} {v.value && v.note ? `${v.note} ` : ""}
        {v.value ? `From ${v.source}.` : ""}
      </span>
    </span>
  );
}

/* ═══════════════════ the test ═══════════════════ */

function Test({ page, where }: { page: ConnectPage; where: Where }) {
  const [state, setState] = useState<{ busy: boolean; got: TestResult | null; error: string }>({ busy: false, got: null, error: "" });
  const run = () => {
    setState({ busy: true, got: null, error: "" });
    testConnection(page.app.ref).then(
      (got) => setState({ busy: false, got, error: "" }),
      (e: unknown) => setState({ busy: false, got: null, error: said(e) }),
    );
  };
  const { busy, got, error } = state;
  const wrong = got?.checks.filter((c) => c.state !== "ok") ?? [];
  const known = page.addresses[where].address;
  const door = `${known ?? "$SAROS"}/api/sdk/connect/check`;
  const holdsKey = page.keys !== null;
  const curl = holdsKey
    ? `curl -s -X POST ${door} -H "Authorization: Bearer $${page.app.sort === "agent" ? "AGENTFACTORY_KEY" : "SAROS_WORKLOAD_KEY"}" -H "Content-Type: application/json" -d "{}"`
    : `curl -s -X POST ${door} -u "$SAROS_CLIENT_ID:$SAROS_CLIENT_SECRET" -H "Content-Type: application/json" -d "{}"`;
  return (
    <Card as="section">
      <CardHead
        title="Test the connection"
        sub="Free. No model is called and nothing is recorded as the app's work."
        right={
          page.may.test && (
            <Button h={32} disabled={busy} onClick={run}>
              {busy ? "Testing…" : got ? "Test again" : "Test from Saros"}
            </Button>
          )
        }
      />
      <div style={{ padding: PAD, display: "flex", flexDirection: "column", gap: 12 }}>
        <div role="status" aria-live="polite" style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: busy || got || error ? 0 : -12 }}>
          {busy && <StepLine state="next">Checking the key, approval, model, limits and screening</StepLine>}
          {error && <Failed>The test did not run. {error}</Failed>}
          {got && <Outcome got={got} />}
          {got && wrong.length > 0 && (
            <div style={{ margin: "0 -18px" }}>
              <Lines label="What the test found">
                {wrong.map((c, i) => (
                  <Line
                    key={c.id}
                    first={i === 0}
                    title={c.label}
                    chip={<CheckChip state={c.state} waits={c.waits} />}
                    right={
                      c.who?.link && c.state !== "not known" ? (
                        <ButtonLink href={c.who.link} variant="secondary" h={32} style={WRAPS}>
                          {c.waits ? "Open approvals" : "Go and fix it"} <Icon name="arrowRight" />
                        </ButtonLink>
                      ) : undefined
                    }
                  >
                    <p style={c.id === "refused" ? { ...SMALL, color: "var(--ar-err)" } : SMALL}>{localTimes(c.said)}</p>
                    {c.fix && (
                      <p style={HINT}>
                        {c.fix} {whoText(c.who)}
                      </p>
                    )}
                  </Line>
                ))}
              </Lines>
            </div>
          )}
          {got && got.checks.some((c) => c.state === "ok") && (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {got.checks
                .filter((c) => c.state === "ok")
                .map((c) => (
                  <StepLine key={c.id} state="done">
                    {c.label}: {localTimes(c.said)}
                  </StepLine>
                ))}
            </div>
          )}
          {got && <p style={HINT}>{got.not_tested}</p>}
        </div>
        <Command title="Run this where the app runs" text={`python -m agentfactory_sdk check --env-file ${page.env_file}`} label="The command" />
        <Command title="Without Python" text={curl} label="The curl command" />
        {!known && <p style={HINT}>No address is set yet. Put the Saros address in place of $SAROS.</p>}
      </div>
    </Card>
  );
}

/** What the button may say: Saros's own side, then, apart, whether the app itself came with its current key. Never "connected" from here. */
export function Outcome({ got }: { got: TestResult }) {
  const waits = !got.checks.some((c) => c.state === "fail") && got.checks.some((c) => c.waits);
  return (
    <div data-test-outcome="" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <p style={{ ...SMALL, fontWeight: 600, color: got.ready ? "var(--ar-ok)" : "var(--ar-text)" }}>{got.ready ? "Saros is ready for this app." : waits ? got.summary || "Waiting for approval by a platform admin." : "Saros is not ready for this app yet."}</p>
      {(got.connected ?? []).map((c) => (
        <p key={c.what} style={SMALL} data-connected={c.last_at ? "yes" : "no"}>
          {c.what}: {localTimes(c.said)}
        </p>
      ))}
    </div>
  );
}

function Command({ title, text, label }: { title: string; text: string; label: string }) {
  return (
    <Well style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <span style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, fontSize: 12.5, color: "var(--ar-text2)" }}>
        {title}
        <Copy text={text} label={label} />
      </span>
      <Code>{text}</Code>
    </Well>
  );
}

/* ═══════════════════ what it may use ═══════════════════ */

function May({ page }: { page: ConnectPage }) {
  const { models, granted } = page;
  if (page.app.sort === "signin") return null;
  const agent = page.app.sort === "agent";
  return (
    <Card as="section">
      <CardHead title="What it may use" sub="Use these names exactly." />
      <List
        title="Models"
        first
        rows={models.allowed.map((m) => ({ key: m.id, name: m.id, sub: `${m.location ? `Runs in ${m.location}` : "Its location is not known"}${m.kind === "embeddings" ? ". For embeddings" : ""}${m.id === models.default ? ". The default" : ""}` }))}
        none="None yet. A platform admin allows models in its policy."
      />
      {agent && <List title="Tools" rows={granted.tools.map((t) => ({ key: t, name: t, sub: "" }))} none="None granted." />}
      <List title="Datasets" rows={granted.datasets.map((d) => ({ key: d.id, name: d.id, sub: `${d.name}: ${d.how}` }))} none="None granted." />
      {granted.stores.length > 0 && <List title="Knowledge" rows={granted.stores.map((s) => ({ key: s, name: s, sub: "" }))} none="" />}
    </Card>
  );
}

interface Row {
  key: string;
  name: string;
  sub: string;
}

/** Up to five names in place; the rest behind More, in a search dialog. */
function List({ title, rows, none, first = false }: { title: string; rows: Row[]; none: string; first?: boolean }) {
  const [more, setMore] = useState(false);
  const found = (q: string) => rows.filter((r) => matches(q, r.name, r.sub));
  const row = (r: Row) => (
    <li key={r.key} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 10px", padding: "6px 0", minWidth: 0 }}>
      <Tag mono style={{ maxWidth: "100%", whiteSpace: "normal", overflowWrap: "anywhere", height: "auto" }}>
        {r.name}
      </Tag>
      {r.sub && <span style={HINT}>{r.sub}</span>}
      <span style={{ marginLeft: "auto" }}>
        <Copy text={r.name} label={r.name} />
      </span>
    </li>
  );
  return (
    <div style={first ? { marginTop: -1 } : undefined}>
      <Group title={title}>
        {rows.length ? <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>{rows.slice(0, 5).map(row)}</ul> : <p style={SMALL}>{none}</p>}
        {rows.length > 5 && (
          <MoreButton onClick={() => setMore(true)}>
            More {title.toLowerCase()} ({rows.length - 5})
          </MoreButton>
        )}
      </Group>
      {more && (
        <SearchDialog title={title} label={`Search ${title.toLowerCase()}`} placeholder="Search by name" count={(q) => ({ shown: found(q).length, total: rows.length })} onClose={() => setMore(false)}>
          {(q) => <ul style={{ listStyle: "none", margin: 0, padding: "4px 14px" }}>{found(q).map(row)}</ul>}
        </SearchDialog>
      )}
    </div>
  );
}

/* ═══════════════════ what was told ═══════════════════ */

function Told({ page }: { page: ConnectPage }) {
  return (
    <Card as="section">
      <CardHead title="What changed" sub={page.channels.says} />
      {page.notices.length ? (
        <Lines label="What changed">
          {page.notices.slice(0, 5).map((n, i) => (
            <Line key={`${n.at}-${i}`} first={i === 0} title={n.what}>
              <p style={HINT}>
                <RelTime iso={n.at} />
                {n.by ? ` by ${n.by}` : ""}. {stopsText(n.at, n.old_stops_at)}
                {n.queued.length ? ` Queued for ${n.queued.join(" and ")}.` : ""}
              </p>
            </Line>
          ))}
        </Lines>
      ) : (
        <p style={{ ...SMALL, padding: "16px 18px" }}>Nothing yet. A new key, a revoked key or a new secret shows here, with who did it.</p>
      )}
    </Card>
  );
}

/* ═══════════════════ loading ═══════════════════ */

export function Loading() {
  return (
    <div role="status" aria-label="Reading the app's values" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <Bone h={42} />
      {[4, 5, 2].map((rows, c) => (
        <Card key={c}>
          <div style={{ padding: PAD, borderBottom: "1px solid var(--ar-raised)" }}>
            <Bone size={15} lineHeight={1.5} width={150} delay={c} />
          </div>
          <div style={{ padding: PAD, display: "flex", flexDirection: "column", gap: 12 }}>
            {Array.from({ length: rows }, (_, i) => (
              <Bone key={i} size={12.5} lineHeight={1.5} width={`${88 - i * 9}%`} delay={c + i} />
            ))}
          </div>
        </Card>
      ))}
    </div>
  );
}

