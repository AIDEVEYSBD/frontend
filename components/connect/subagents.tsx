"use client";

import { RUNS_HIDDEN } from "@/lib/runs-hidden";
import { useCallback, useEffect, useId, useState, type ReactNode } from "react";
import {
  LONGEST,
  MOST,
  askDeclared,
  changesOf,
  nameProblem,
  parentsFor,
  put,
  readDeclared,
  takeBackDeclared,
  trimmed,
  without,
  type Declared,
  type DeclaredView,
  type ListChange,
  type WaitingList,
} from "@/lib/api/connect-subagents";
import { useSession } from "@/lib/use-session";
import { said, statusOf } from "@/lib/api/connect";
import { Dialog, DialogFoot, DialogHead } from "../kit/Dialog";
import { KebabMenu } from "../kit/Menu";
import { RelTime } from "../kit/meta";
import { Bone, Button, Callout, Card, CardHead, Chip, TextField } from "../kit/primitives";
import { INLINE_MAX, MoreButton, SearchDialog, matches } from "../kit/SearchDialog";
import { useToast } from "../kit/Toast";
import { PickOne } from "../pick/pick";
import { Part } from "../pick/wizard";
import { Code, Failed, Group, HINT, Line, Lines, PAD, SMALL } from "./parts";
import { useAct } from "./secrets";

/**
 * The agents an app declares inside itself: what is in force, what waits and who can approve it, and the names its calls already carry.
 * Changes are gathered here first and sent together, with a reason; whether they then wait is the service's to say. Give it the app's reference (its
 * workload id). Used on the app's Connect page by its team, and on its record by admins.
 */
export function Subagents({ reference }: { reference: string }) {
  const [got, setGot] = useState<{ ref: string; view: DeclaredView | null; error: string; status: number }>({ ref: "", view: null, error: "", status: 0 });
  const [tick, setTick] = useState(0);
  const again = useCallback(() => setTick((t) => t + 1), []);
  const signsIn = reference.startsWith("app:");
  useEffect(() => {
    if (signsIn) return;
    let live = true;
    readDeclared(reference).then(
      (view) => live && setGot({ ref: reference, view, error: "", status: 200 }),
      (e: unknown) => live && setGot({ ref: reference, view: null, error: said(e), status: statusOf(e) }),
    );
    return () => {
      live = false;
    };
  }, [reference, signsIn, tick]);
  // A sign-in app runs nothing through Saros, so it has no agents inside.
  if (signsIn) return null;
  if (got.ref !== reference)
    return (
      <Frame>
        <div role="status" aria-label="Reading the subagents" style={{ padding: PAD, display: "flex", flexDirection: "column", gap: 10 }}>
          <Bone size={13} lineHeight={1.5} width="42%" />
          <Bone size={13} lineHeight={1.5} width="64%" delay={1} />
          <Bone size={13} lineHeight={1.5} width="38%" delay={2} />
        </div>
      </Frame>
    );
  if (!got.view)
    return (
      <Frame>
        <div style={{ padding: PAD, display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 10 }}>
          {got.status === 403 || got.status === 404 ? (
            <p style={SMALL}>You cannot see this app&apos;s subagents. Its team and people with a role can.</p>
          ) : (
            <>
              <Failed>The subagents could not be read. {got.error}</Failed>
              <Button h={32} onClick={again}>
                Try again
              </Button>
            </>
          )}
        </div>
      </Frame>
    );
  return <SubagentsBody key={got.view.base + got.view.waiting.map((w) => w.id).join()} reference={reference} view={got.view} onView={(view) => setGot({ ref: reference, view, error: "", status: 200 })} onAgain={again} />;
}

const SUB = "The agents inside this app, by the names its calls send. Listing one only names it: it gives no rights.";

function Frame({ right, children }: { right?: ReactNode; children: ReactNode }) {
  return (
    <Card as="section" aria-label="Subagents" data-subagents="">
      <CardHead title="Subagents" sub={SUB} right={right} />
      {children}
    </Card>
  );
}

const counted = (n: number, one: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : `${one}s`}`;
/** Its calls as a run counts them: model and tool calls, and the refused ones apart. */
export const callsText = (s: DeclaredView["seen"][number]): string =>
  s.runs_hidden ? RUNS_HIDDEN : [s.model_calls || !s.tool_calls ? counted(s.model_calls, "model call") : "", s.tool_calls ? counted(s.tool_calls, "tool call") : "", s.refused ? `${s.refused.toLocaleString("en-US")} refused` : ""].filter(Boolean).join(", ");

type Open = { what: "edit"; was: string; start: Declared } | { what: "remove"; agent: Declared } | { what: "send" | "all" | "seen" } | { what: "asked"; list: WaitingList };

/** The card from the service's answer. */
export function SubagentsBody({ reference, view, onView, onAgain }: { reference: string; view: DeclaredView; onView: (v: DeclaredView) => void; onAgain: () => void }) {
  const kept = view.stored ?? view.in_force;
  const [list, setList] = useState<Declared[]>(kept);
  const [open, setOpen] = useState<Open | null>(null);
  const act = useAct();
  const toast = useToast();
  const { session } = useSession();
  if (!view.holds)
    return (
      <Frame>
        <p style={{ ...SMALL, padding: "16px 18px" }}>{view.why}</p>
      </Frame>
    );
  const first = view.waiting.find((w) => w.kind === "first");
  const asked = view.waiting.filter((w) => w.kind === "change");
  // One change of the list waits at a time: until it is answered or taken back, the list is read only.
  const may = view.may && !asked.length;
  const full = list.length >= MOST;
  const draft = changesOf(kept, list);
  const now = new Map(draft.map((c) => [c.name, c.what]));
  const missing = view.seen.filter((s) => !list.some((a) => a.name === s.name) && !asked.some((w) => w.subagents.some((a) => a.name === s.name)));
  const close = () => setOpen(null);
  const row = (a: Declared, i: number) => (
    <AgentLine
      key={a.name}
      agent={a}
      list={list}
      first={i === 0}
      change={now.get(a.name)}
      menu={may ? { onEdit: () => setOpen({ what: "edit", was: a.name, start: a }), onRemove: () => setOpen({ what: "remove", agent: a }) } : null}
    />
  );
  // What is not sent yet stays in view, however long the list is.
  const inOrder = [...list.filter((a) => now.has(a.name)), ...list.filter((a) => !now.has(a.name))];
  const seenRow = (s: DeclaredView["seen"][number], i: number) => (
    <Line
      key={s.name}
      first={i === 0}
      title={<Code>{s.name}</Code>}
      right={
        may && (
          <Button h={28} disabled={full} aria-label={`Add ${s.name} to the list`} onClick={() => setList((l) => put(l, "", { name: s.name }))}>
            Add
          </Button>
        )
      }
    >
      <p style={HINT}>
        {callsText(s)}
        {s.last_seen && (
          <>
            , last <RelTime iso={s.last_seen} />
          </>
        )}
      </p>
    </Line>
  );
  return (
    <Frame
      right={
        may && (
          <Button h={32} disabled={full} title={full ? `The list holds ${MOST} at most.` : undefined} onClick={() => setOpen({ what: "edit", was: "", start: { name: "" } })}>
            Add a subagent
          </Button>
        )
      }
    >
      {asked.map((w) => (
        <div key={w.id} style={{ padding: PAD, borderBottom: "1px solid var(--ar-raised)" }}>
          <Callout>
            <div data-waiting={w.id} style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0, overflowWrap: "anywhere" }}>
              <span>
                <b>A change waits for approval.</b> {changeWords(changesOf(view.in_force, w.subagents))}
              </span>
              <span style={HINT}>
                Asked by {w.asked_by}
                {w.asked_at && (
                  <>
                    {" "}
                    <RelTime iso={w.asked_at} />
                  </>
                )}
                {w.reason ? `: ${w.reason}` : "."}
              </span>
              <span style={HINT}>{approverWords(w.approvers, session)}</span>
              <span style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 4 }}>
                <Button h={28} onClick={() => setOpen({ what: "asked", list: w })}>
                  See the new list
                </Button>
                {w.yours && view.may && (
                  <Button
                    variant="ghost"
                    h={28}
                    disabled={act.busy}
                    onClick={() =>
                      act.run(async () => {
                        const v = await takeBackDeclared(reference, w.id);
                        toast.show("Your change is taken back");
                        onView(v);
                      })
                    }
                  >
                    {act.busy ? "Taking it back…" : "Take it back"}
                  </Button>
                )}
              </span>
              {act.error && <Failed>It still waits. {act.error}</Failed>}
            </div>
          </Callout>
        </div>
      ))}
      {first && (
        <p style={{ ...SMALL, padding: PAD, borderBottom: "1px solid var(--ar-raised)" }}>
          This app waits for its first approval, and this list is approved with it. {approverWords(first.approvers, session)}
        </p>
      )}
      {!asked.length && !first && view.last && <Last last={view.last} />}

      {list.length ? (
        <>
          <Lines label={first ? "Subagents waiting with the app" : "Subagents in force"}>{inOrder.slice(0, INLINE_MAX).map(row)}</Lines>
          {list.length > INLINE_MAX && (
            <MoreButton onClick={() => setOpen({ what: "all" })} label={`More subagents: ${list.length} in all`}>
              More subagents ({list.length - INLINE_MAX})
            </MoreButton>
          )}
        </>
      ) : (
        <p style={{ ...SMALL, padding: "16px 18px" }}>
          {asked.length ? "None is in force yet." : missing.length ? "None listed. The names below come from its calls." : "None listed, and no call has named one. Add the agents this app runs, by the names its calls send."}
        </p>
      )}

      {missing.length > 0 && (
        <Group title="Seen but not listed">
          <p style={{ ...HINT, marginBottom: 4 }}>
            Its calls sent these names in the last {view.seen_days} days. Runs show them as Undeclared.
          </p>
          <div style={{ margin: "0 -18px -14px" }}>
            <Lines label="Seen but not listed">{missing.slice(0, INLINE_MAX).map(seenRow)}</Lines>
            {missing.length > INLINE_MAX && (
              <MoreButton onClick={() => setOpen({ what: "seen" })} label={`More names: ${missing.length} in all`}>
                More names ({missing.length - INLINE_MAX})
              </MoreButton>
            )}
          </div>
        </Group>
      )}

      {draft.length > 0 && (
        <div role="status" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px 12px", padding: PAD, borderTop: "1px solid var(--ar-line)", background: "var(--ar-raised)", borderRadius: "0 0 10px 10px" }}>
          <span style={{ ...SMALL, flex: "1 1 220px", minWidth: 0, overflowWrap: "anywhere" }}>
            <b>Not sent yet.</b> {changeWords(draft)}
          </span>
          <span style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <Button variant="ghost" h={32} onClick={() => setList(kept)}>
              Undo all
            </Button>
            <Button h={32} onClick={() => setOpen({ what: "send" })}>
              {first ? "Save the list" : view.if_sent?.in_force ? "Put in force" : "Send for approval"}
            </Button>
          </span>
        </div>
      )}

      {open?.what === "all" && (
        <Listed title="Subagents" list={inOrder} onClose={close}>
          {row}
        </Listed>
      )}
      {open?.what === "asked" && (
        <Listed title="The new list" list={open.list.subagents} note={open.list.subagents.length ? null : "The new list is empty."} onClose={close}>
          {(a, i) => <AgentLine key={a.name} agent={a} list={open.list.subagents} first={i === 0} menu={null} />}
        </Listed>
      )}
      {open?.what === "seen" && (
        <SearchDialog
          title="Seen but not listed"
          label="Search names"
          placeholder="Name"
          note={missing.length ? null : "Every name is on the list now."}
          count={(q) => ({ shown: missing.filter((s) => matches(q, s.name)).length, total: missing.length })}
          onClose={close}
        >
          {(q) => <Lines label="Seen but not listed">{missing.filter((s) => matches(q, s.name)).map(seenRow)}</Lines>}
        </SearchDialog>
      )}
      {open?.what === "edit" && (
        <EditAgent
          was={open.was}
          start={open.start}
          list={list}
          onClose={close}
          onDone={(a) => {
            setList((l) => put(l, open.was, a));
            close();
          }}
        />
      )}
      {open?.what === "remove" && (
        <RemoveAgent
          agent={open.agent}
          under={list.filter((a) => a.parent === open.agent.name)}
          onClose={close}
          onDone={() => {
            setList((l) => without(l, open.agent.name));
            close();
          }}
        />
      )}
      {open?.what === "send" && (
        <Send
          reference={reference}
          list={list}
          base={view.base}
          draft={draft}
          first={Boolean(first)}
          ifSent={view.if_sent ?? null}
          onClose={close}
          onAgain={onAgain}
          onDone={(v) => {
            toast.show(first ? "The list is saved" : sentWords(v, session));
            onView(v);
          }}
        />
      )}
    </Frame>
  );
}

const named = (a: Declared) => a.title || a.name;

function AgentLine({ agent: a, list, first, change, menu }: { agent: Declared; list: Declared[]; first: boolean; change?: ListChange["what"]; menu: { onEdit: () => void; onRemove: () => void } | null }) {
  const parent = a.parent ? list.find((x) => x.name === a.parent) : undefined;
  return (
    <Line
      first={first}
      title={a.title ? a.title : <Code>{a.name}</Code>}
      chip={change ? <Chip tone="warn">{change === "added" ? "added, not sent" : "changed, not sent"}</Chip> : undefined}
      right={menu && <KebabMenu label={`Actions for ${named(a)}`} items={[{ label: "Edit", onSelect: menu.onEdit }, "divider", { label: "Remove", danger: true, onSelect: menu.onRemove }]} />}
    >
      {a.title && <Code>{a.name}</Code>}
      {a.purpose && <p style={{ ...SMALL, overflowWrap: "anywhere" }}>{a.purpose}</p>}
      {a.parent && <p style={{ ...HINT, overflowWrap: "anywhere" }}>Usually started by {parent ? named(parent) : a.parent}</p>}
    </Line>
  );
}

function Listed({ title, list, note, onClose, children }: { title: string; list: Declared[]; note?: string | null; onClose: () => void; children: (a: Declared, i: number) => ReactNode }) {
  const found = (q: string) => list.filter((a) => matches(q, a.name, a.title, a.purpose));
  return (
    <SearchDialog title={title} label="Search subagents" placeholder="Name or purpose" note={note} count={(q) => ({ shown: found(q).length, total: list.length })} onClose={onClose}>
      {(q) => <Lines label={title}>{found(q).map(children)}</Lines>}
    </SearchDialog>
  );
}

function Last({ last }: { last: NonNullable<DeclaredView["last"]> }) {
  return (
    <p style={{ ...HINT, padding: PAD, borderBottom: "1px solid var(--ar-raised)", overflowWrap: "anywhere" }} data-last={last.outcome}>
      The last change was <b>{last.outcome}</b>
      {last.by ? ` by ${last.by}` : ""}
      {last.at && (
        <>
          {" "}
          <RelTime iso={last.at} />
        </>
      )}
      {last.why ? `: ${last.why}` : "."}
    </p>
  );
}

/** "Adds a and b. Changes c." Five names of each at most, then how many more. */
export function changeWords(changes: ListChange[]): string {
  const of = (what: ListChange["what"], verb: string) => {
    const names = changes.filter((c) => c.what === what).map((c) => c.name);
    return names.length ? `${verb} ${names.slice(0, INLINE_MAX).join(", ")}${names.length > INLINE_MAX ? ` and ${names.length - INLINE_MAX} more` : ""}.` : "";
  };
  return [of("added", "Adds"), of("changed", "Changes"), of("removed", "Removes")].filter(Boolean).join(" ") || "Only the order changes.";
}

/** Who can approve, from the service's list. The reader is "you": the service lists them only where they may answer it. */
export function approverWords(people: string[], me: { name: string; email: string } | null = null): string {
  if (!people.length) return "Nobody can approve it yet. An access admin can give someone the right to approve.";
  const others = people.filter((p) => !me || (p !== me.name && p !== me.email));
  if (!others.length) return "You can approve it.";
  const named = `${others.slice(0, 3).join(", ")}${others.length > 3 ? ` and ${others.length - 3} more` : ""}`;
  return others.length < people.length ? `You can approve it, or: ${named}.` : `Can approve: ${named}.`;
}

/** Before sending: what will happen, as the service says it for this person; without its word, only what always holds. */
export function beforeWords(ifSent: DeclaredView["if_sent"], me: { name: string; email: string } | null = null): string {
  const then = ifSent?.in_force ? "It is in force as soon as you send it." : ifSent ? `It waits for approval. ${approverWords(ifSent.approvers, me)}` : "It is in force once it is approved.";
  return `${then} A run that is open keeps the list it started with.`;
}

/** After sending: what did happen, read from the service's answer. */
export function sentWords(v: DeclaredView, me: { name: string; email: string } | null = null): string {
  const waits = v.waiting.find((w) => w.kind === "change");
  return waits ? `Waits for approval. ${approverWords(waits.approvers, me)}` : "In force now";
}

/* ═══════════════════ dialogs ═══════════════════ */

const NOBODY = "-";

function EditAgent({ was, start, list, onClose, onDone }: { was: string; start: Declared; list: Declared[]; onClose: () => void; onDone: (a: Declared) => void }) {
  const id = useId();
  const [a, setA] = useState<Declared>(start);
  const [tried, setTried] = useState(false);
  const others = list.filter((x) => x.name !== was);
  const wrong = nameProblem(a.name, others);
  const parents = parentsFor(was, list);
  const done = () => {
    setTried(true);
    if (!wrong) onDone(trimmed(a));
  };
  return (
    <Dialog onClose={onClose} labelledBy={id} width={520} scroll>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          done();
        }}
      >
        <DialogHead id={id} title={was ? `Edit ${named(start)}` : "Add a subagent"} />
        <div style={{ padding: "16px 22px 4px", display: "flex", flexDirection: "column", gap: 16 }}>
          <Part label="Name" hint="Exactly as the app's calls send it.">
            <TextField autoFocus aria-label="Name" aria-invalid={tried && Boolean(wrong)} maxLength={LONGEST.name} value={a.name} onChange={(e) => setA({ ...a, name: e.target.value })} />
            {tried && wrong && <Failed>{wrong}</Failed>}
          </Part>
          <Part label="Title" hint="Optional. What people read in its place.">
            <TextField aria-label="Title" maxLength={LONGEST.title} value={a.title ?? ""} onChange={(e) => setA({ ...a, title: e.target.value })} />
          </Part>
          <Part label="What it does" hint="Optional. One sentence.">
            <TextField aria-label="What it does" maxLength={LONGEST.purpose} value={a.purpose ?? ""} onChange={(e) => setA({ ...a, purpose: e.target.value })} />
          </Part>
          {parents.length > 0 && (
            <Part label="Usually started by" hint="Optional.">
              <PickOne
                label="Usually started by"
                moreTitle="Who usually starts it"
                options={[{ key: NOBODY, title: "Not said" }, ...parents.map((p) => ({ key: p.name, title: named(p), sub: p.title ? p.name : undefined }))]}
                value={a.parent ?? NOBODY}
                onChange={(k) => setA({ ...a, parent: k === NOBODY ? undefined : k })}
              />
            </Part>
          )}
        </div>
        <DialogFoot>
          <Button h={32} onClick={onClose}>
            Cancel
          </Button>
          <Button h={32} variant="primary" type="submit">
            {was ? "Keep" : "Add"}
          </Button>
        </DialogFoot>
      </form>
    </Dialog>
  );
}

/** The agents inside a system that is being added: nothing is sent from here, the list goes with the request. */
export function InsideList({ list, onChange }: { list: Declared[]; onChange: (list: Declared[]) => void }) {
  const [open, setOpen] = useState<{ was: string; start: Declared } | null>(null);
  // An agent renamed or taken out is no longer anybody's starter under its old name.
  const follow = (rest: Declared[], was: string, now?: string) => rest.map((a) => (a.parent === was ? { ...a, parent: now } : a));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }} data-inside-list={list.length}>
      {list.length > 0 && (
        <div style={{ border: "1px solid var(--ar-line)", borderRadius: 8 }}>
          {list.map((a, i) => (
            <AgentLine key={a.name} agent={a} list={list} first={i === 0} menu={{ onEdit: () => setOpen({ was: a.name, start: a }), onRemove: () => onChange(follow(list.filter((x) => x.name !== a.name), a.name)) }} />
          ))}
        </div>
      )}
      <span>
        <Button h={32} onClick={() => setOpen({ was: "", start: { name: "" } })}>
          Add an agent
        </Button>
      </span>
      {open && (
        <EditAgent
          was={open.was}
          start={open.start}
          list={list}
          onClose={() => setOpen(null)}
          onDone={(a) => {
            onChange(open.was ? follow(list.map((x) => (x.name === open.was ? a : x)), open.was, a.name) : [...list, a]);
            setOpen(null);
          }}
        />
      )}
    </div>
  );
}

function RemoveAgent({ agent, under, onClose, onDone }: { agent: Declared; under: Declared[]; onClose: () => void; onDone: () => void }) {
  const id = useId();
  const lost = [agent.title && "title", agent.purpose && "purpose"].filter(Boolean).join(" and ");
  return (
    <Dialog onClose={onClose} labelledBy={id} width={440} danger>
      <DialogHead
        id={id}
        title={`Remove ${named(agent)}?`}
        sub={`${lost ? `Its ${lost} go from the list. ` : ""}It keeps running, and new runs show it as Undeclared.${under.length ? ` ${under.slice(0, 3).map(named).join(", ")}${under.length > 3 ? ` and ${under.length - 3} more` : ""} will no longer say who starts them.` : ""} Nothing changes until you send it.`}
      />
      <DialogFoot>
        <Button h={32} onClick={onClose}>
          Cancel
        </Button>
        <Button h={32} variant="danger" onClick={onDone}>
          Remove
        </Button>
      </DialogFoot>
    </Dialog>
  );
}

function Send({ reference, list, base, draft, first, ifSent, onClose, onAgain, onDone }: { reference: string; list: Declared[]; base: string; draft: ListChange[]; first: boolean; ifSent: NonNullable<DeclaredView["if_sent"]> | null; onClose: () => void; onAgain: () => void; onDone: (v: DeclaredView) => void }) {
  const id = useId();
  const [why, setWhy] = useState("");
  const [stale, setStale] = useState(false);
  const act = useAct();
  const { session } = useSession();
  return (
    <Dialog onClose={() => !act.busy && onClose()} labelledBy={id} width={480}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!why.trim() || act.busy) return;
          act.run(async () => {
            try {
              onDone(await askDeclared(reference, list, base, why.trim()));
            } catch (e) {
              setStale(statusOf(e) === 409);
              throw e;
            }
          });
        }}
      >
        <DialogHead id={id} title={first ? "Save the list" : ifSent?.in_force ? "Put the list in force" : "Send for approval"} sub={first ? "It is approved with the app." : beforeWords(ifSent, session)} />
        <div style={{ padding: "16px 22px 4px", display: "flex", flexDirection: "column", gap: 14 }}>
          <p style={{ ...SMALL, overflowWrap: "anywhere" }}>{changeWords(draft)}</p>
          <Part label="Why" hint="Kept with the change, for whoever reads it.">
            <TextField autoFocus aria-label="Why" maxLength={500} value={why} onChange={(e) => setWhy(e.target.value)} />
          </Part>
          {act.error && <Failed>It was not sent. {act.error}</Failed>}
          {stale && (
            <span>
              <Button h={32} onClick={onAgain}>
                Read the list again
              </Button>
              <span style={{ ...HINT, display: "block", marginTop: 6 }}>Your unsent changes are dropped.</span>
            </span>
          )}
        </div>
        <DialogFoot>
          <Button h={32} disabled={act.busy} onClick={onClose}>
            Cancel
          </Button>
          <Button h={32} variant={why.trim() ? "primary" : "disabled"} type="submit" disabled={act.busy || !why.trim()}>
            {act.busy ? "Sending…" : first ? "Save" : "Send"}
          </Button>
        </DialogFoot>
      </form>
    </Dialog>
  );
}
