"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { refusalOf, type PersonRef, type RuleModeId } from "@/lib/api/add-requests";
import { addTool, readOffer, searchOwners, type Added, type Changes, type Offer, type Placement, type ToolOffer, type ToolSettings } from "@/lib/api/tools-add";
import { ReviewLine } from "../add/parts";
import { PeopleSearch } from "../add/people";
import { DrillModal } from "../drill";
import { absoluteTime } from "../kit/metaText";
import { Bone, Button, ButtonLink, TextField } from "../kit/primitives";
import { PickOne, PickSome } from "../pick/pick";
import { Part, RadioCards, WizardModal } from "../pick/wizard";
import { HandOver } from "./hand-over";

/**
 * Add a tool: which one, who it is for, where it runs, and one button. The rest comes from the settings Saros keeps for it,
 * one line each. What a person adds for themselves lands on its Connect page;
 * what they add for somebody else ends with a message to send. Anything else goes on to the three-step form (`onOther`).
 */

export const OTHER = "other";
const TITLE = "Add an app or agent";
const TEXT = { margin: 0, fontSize: 13, lineHeight: 1.5 } as const;

/** "Ana, Bo or Cem". */
export const anyOf = (people: readonly { name: string }[], most = 3): string => {
  const names = people.slice(0, most).map((p) => p.name);
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}` : (names[0] ?? "");
};

/** A tool in a few words: its description up to the first comma or full stop. */
export const toolSays = (description: string): string => description.split(/[,.;:(]/)[0].trim();

/** What the answer to Security testing means for the tool. */
export const TESTING_SAYS: Record<RuleModeId, string> = {
  monitor: "Saros flags and alerts. It never stops a call for its content.",
  enforce: "Saros stops a call that breaks a content rule.",
};

/** What pressing Add does, said beside the button. */
export function addSays(o: Pick<Offer, "approves" | "approvers">): string {
  if (o.approves) return "Adding it also approves it, with the settings above. It is live at once.";
  const who = anyOf(o.approvers);
  return who ? `Then ${who} approves it, with one click. Saros sends no email: tell them.` : "Then a platform admin approves it. Nobody else can right now.";
}

const STATE_SAYS = { live: "", waiting: " It waits for approval.", blocked: " It is blocked.", disconnected: " It is disconnected.", named: "" } as const;

/** Who added it and when. */
export function addedSays(t: ToolOffer): string {
  const a = t.added;
  if (!a) return "";
  if (a.state === "named") return t.why_not;
  return `Added${a.name && a.name !== t.name ? ` as ${a.name}` : ""}${a.by?.name ? ` by ${a.by.name}` : ""}${a.at ? `, ${absoluteTime(a.at)}` : ""}.${STATE_SAYS[a.state]}`;
}

/** Said before an admin's press moves the use case to somebody else, naming who owns it now; "" when nobody changes. */
export function ownerSays(o: Pick<Offer, "adds_people">, t: Pick<ToolOffer, "name" | "owner" | "owned_by">, next: { user_id?: string; name: string } | null): string {
  if (!o.adds_people || !next?.name.trim() || (t.owner && next.user_id === t.owner.user_id)) return "";
  return `${next.name.trim()} becomes the owner of ${t.name}${t.owned_by ? `, in place of ${t.owned_by}` : ""}.`;
}

/** Only what differs from the settings kept. */
export function changesOf(was: ToolSettings, now: ToolSettings): Changes | undefined {
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
  const out: Changes = {
    ...(same(was.models, now.models) ? {} : { models: now.models, ...(now.models.includes(now.default_model) ? { default_model: now.default_model } : {}) }),
    ...(same(was.tools, now.tools) ? {} : { tools: now.tools }),
    ...(now.mode && now.mode !== was.mode ? { mode: now.mode } : {}),
    ...(now.day_limit_usd !== null && now.day_limit_usd !== was.day_limit_usd ? { day_limit_usd: now.day_limit_usd } : {}),
  };
  return Object.keys(out).length ? out : undefined;
}

export function AddTool({ offer, tool: first = "", onClose, onOther, onAdded }: {
  offer: Offer;
  /** The tool to start on. */
  tool?: string;
  onClose: () => void;
  /** Something that is no listed use case: its own form. */
  onOther: () => void;
  /** It is added; the person is on the way to its Connect page, or done with the message for its owner. */
  onAdded?: () => void;
}) {
  const router = useRouter();
  const open = offer.tools.filter((t) => t.may_add);
  const taken = offer.tools.filter((t) => t.added);
  const only = open.length === 1 && !offer.something_else && !taken.length ? open[0].id : "";
  const [tool, setTool] = useState(open.some((t) => t.id === first) ? first : only || (open.length === 1 && !offer.adds_people ? open[0].id : ""));
  /** Null: whoever owns the use case. */
  const [picked, setPicked] = useState<PersonRef | null>(null);
  const [fresh, setFresh] = useState<{ name: string; email: string } | null>(null);
  const [placement, setPlacement] = useState<Placement | "">("");
  const [edits, setEdits] = useState<Record<string, ToolSettings>>({});
  const [shown, setShown] = useState<string[]>([]);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [done, setDone] = useState<Added | null>(null);
  /** Somebody else goes on with it: who. */
  const [handed, setHanded] = useState<{ name: string; email: string } | null>(null);

  const t = open.find((x) => x.id === tool) ?? null;
  const now = t ? (edits[t.id] ?? t.settings) : null;
  const changes = t && now ? changesOf(t.settings, now) : undefined;
  // An admin who picks nobody adds it for its owner; an owner adds it for themselves.
  const owner = picked ?? t?.owner ?? (offer.adds_people ? null : offer.you);
  const set = (patch: Partial<ToolSettings>) => t && now && (setProblem(""), setEdits((e) => ({ ...e, [t.id]: { ...now, ...patch } })));
  const needs = !t
    ? tool === OTHER ? "" : "Pick which one."
    : fresh ? (!fresh.name.trim() ? "Give their name." : !/^\S+@\S+\.\S+$/.test(fresh.email.trim()) ? "Give their email." : "") || (!placement ? "Say where it runs." : "")
    : !owner ? "Pick who it is for." : !placement ? "Say where it runs."
    : now && !now.models.length ? "Pick at least one model." : now && now.day_limit_usd !== null && !(now.day_limit_usd > 0) ? "The daily limit is an amount above 0." : "";

  const go = (r: Added) => {
    onAdded?.();
    router.push(`/connect/${encodeURIComponent(r.ref)}`);
  };
  const press = async () => {
    if (tool === OTHER) return onOther();
    if (!t || needs || !placement) return setProblem(needs);
    setBusy(true);
    setProblem("");
    try {
      const r = await addTool({ tool: t.id, read: t.read, placement, ...(fresh ? { new_person: { name: fresh.name.trim(), email: fresh.email.trim() } } : owner ? { owner } : {}), ...(changes ? { changes } : {}) });
      const to = fresh ? { name: fresh.name.trim(), email: fresh.email.trim() } : owner;
      if (to && to.email.toLowerCase() !== offer.you.email.toLowerCase()) {
        setHanded(to);
        setDone(r);
      } else if (r.why) setDone(r);
      else go(r);
    } catch (e) {
      setProblem(refusalOf(e).error);
    } finally {
      setBusy(false);
    }
  };

  if (done && handed) return <HandOver added={done} to={handed} onClose={onAdded ?? onClose} />;
  if (done)
    return (
      <DrillModal title={`${done.name} is added, not approved yet`} size="md" onClose={() => go(done)} foot={<Button variant="primary" h={32} onClick={() => go(done)}>Open its Connect page</Button>}>
        <p role="status" style={{ ...TEXT, padding: "16px 22px 20px" }}>{done.why}</p>
      </DrillModal>
    );

  /** An admin is shown where to retire what runs now; a request still waiting is refused in the inbox instead. */
  const retires = (x: ToolOffer) => offer.adds_people && Boolean(x.added?.ref) && x.added?.state !== "waiting";
  const label = (id: string) => offer.models.find((m) => m.id === id)?.label ?? id;
  const flip = (id: string) => setShown((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const line = (id: string) => ({ id, need: "", open: shown.includes(id), onToggle: () => flip(id) });
  return (
    <WizardModal
      title={TITLE}
      steps={["Add"]}
      at={0}
      busy={busy}
      busyLabel="Adding…"
      note={problem ? <span role="alert" style={{ color: "var(--ar-err)" }}>{problem}</span> : t ? <span role="status" data-says="">{addSays(offer)}</span> : undefined}
      onClose={onClose}
      primary={{ label: tool === OTHER ? "Next" : "Add", onClick: () => void press(), disabled: Boolean(needs), title: needs || undefined }}
    >
      {(open.length > 0 || offer.something_else) && (
        <Part label="Which one?">
          <PickOne
            label="Which one?"
            options={[...open.map((x) => ({ key: x.id, title: x.name, sub: x.line || undefined })), ...(offer.something_else ? [{ key: OTHER, title: "Something else", sub: "A short form asks for its name, team and settings." }] : [])]}
            value={tool}
            onChange={(k) => (setTool(k), setProblem(""), setShown([]))}
            moreTitle="Choose what to add"
          />
        </Part>
      )}
      {taken.length > 0 && (
        <Part label="Added already">
          <ul aria-label="Added already" style={{ margin: 0, padding: 0, listStyle: "none", border: "1px solid var(--ar-line)", borderRadius: 8 }}>
            {taken.map((x) => (
              <li key={x.id} data-added={x.id} style={{ display: "flex", alignItems: "center", gap: 12, padding: "8px 12px", borderBottom: x === taken[taken.length - 1] ? undefined : "1px solid var(--ar-raised)" }}>
                <span style={{ flex: 1, minWidth: 0, fontSize: 13, overflowWrap: "anywhere" }}>
                  {x.name}
                  <span style={{ display: "block", fontSize: 12, color: "var(--ar-text2)" }}>{addedSays(x)}</span>
                  {retires(x) && <span style={{ display: "block", fontSize: 12, color: "var(--ar-text2)" }}>To add it again, retire this one first.</span>}
                </span>
                {x.added?.ref && retires(x) && (
                  <ButtonLink variant="secondary" h={32} href={`/workloads/${encodeURIComponent(x.added.ref)}?tab=policy`}>
                    Retire
                  </ButtonLink>
                )}
                {x.added?.ref && (
                  <ButtonLink variant="secondary" h={32} href={`/connect/${encodeURIComponent(x.added.ref)}`}>
                    Open
                  </ButtonLink>
                )}
              </li>
            ))}
          </ul>
        </Part>
      )}
      {t && now && (
        <>
          <Part label="Who is it for?" hint="They own it, connect it and see what it does.">
            {fresh ? (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                <span style={{ flex: "1 1 180px" }}>
                  <TextField h={34} style={{ width: "100%" }} autoFocus aria-label="Their name" placeholder="Name" value={fresh.name} onChange={(e) => (setProblem(""), setFresh({ ...fresh, name: e.target.value }))} />
                </span>
                <span style={{ flex: "1 1 220px" }}>
                  <TextField h={34} style={{ width: "100%" }} type="email" aria-label="Their email" placeholder="Email they sign in with" value={fresh.email} onChange={(e) => (setProblem(""), setFresh({ ...fresh, email: e.target.value }))} />
                </span>
                <Button h={34} onClick={() => setFresh(null)}>
                  Pick someone instead
                </Button>
              </div>
            ) : (
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, padding: "8px 12px", border: "1px solid var(--ar-line)", borderRadius: 8 }}>
                <span data-owner="" style={{ flex: "1 1 180px", minWidth: 0, fontSize: 13, overflowWrap: "anywhere", color: owner ? "var(--ar-text)" : "var(--ar-text3)" }}>
                  {owner ? `${owner.name}${owner.user_id === offer.you.user_id ? " (you)" : ""}` : "Nobody picked yet"}
                  {owner && owner.email !== owner.name && <span style={{ display: "block", fontSize: 11.5, color: "var(--ar-text3)" }}>{owner.email}</span>}
                </span>
                <Button h={28} onClick={() => setSearching(true)}>
                  {owner ? "Change" : "Pick a person"}
                </Button>
                {offer.adds_people && (
                  <Button h={28} onClick={() => setFresh({ name: "", email: "" })}>
                    Someone new to Saros
                  </Button>
                )}
              </div>
            )}
          </Part>
          {ownerSays(offer, t, fresh ?? owner) && (
            <p role="status" data-becomes="" style={{ ...TEXT, marginTop: -8, overflowWrap: "anywhere" }}>
              {ownerSays(offer, t, fresh ?? owner)}
            </p>
          )}
          <Part label="Where does it run?" hint="You can change this later. The key stays the same.">
            <RadioCards<Placement>
              label="Where does it run?"
              value={placement}
              onPick={(p) => (setPlacement(p), setProblem(""))}
              options={[
                { id: "cluster", name: "Same cluster as Saros", gloss: "It uses the address inside the cluster." },
                { id: "elsewhere", name: "Somewhere else", gloss: "Another cluster, Cloud Run or any other place." },
              ]}
            />
          </Part>
          <Part label="Filled in for you">
            <div data-settings="" style={{ border: "1px solid var(--ar-line)", borderRadius: 8, overflow: "hidden", marginTop: 2 }}>
              <ReviewLine {...line("models")} label="Models" value={now.models.map(label).join(", ") || "None"}>
                <PickSome label="Models" options={offer.models.map((m) => ({ key: m.id, title: m.label }))} value={now.models} onChange={(models) => set({ models })} moreTitle="Choose models" />
              </ReviewLine>
              <ReviewLine {...line("mode")} label="Security testing" value={now.mode === "monitor" ? `Yes. ${TESTING_SAYS.monitor}` : `No. ${TESTING_SAYS.enforce}`}>
                <RadioCards<RuleModeId>
                  label="Security testing"
                  value={now.mode ?? ""}
                  onPick={(mode) => set({ mode })}
                  options={[
                    { id: "monitor", name: "Yes", gloss: TESTING_SAYS.monitor },
                    { id: "enforce", name: "No", gloss: TESTING_SAYS.enforce },
                  ]}
                />
              </ReviewLine>
              <ReviewLine {...line("tools")} label="Tools" value={now.tools.map((x) => toolSays(offer.grantable.find((g) => g.name === x)?.description ?? "") || x).join(". ") || "None"}>
                <PickSome label="Tools" options={offer.grantable.map((g) => ({ key: g.name, title: g.description || g.name, sub: g.risk ? `Risk: ${g.risk}` : undefined, also: g.name }))} value={now.tools} onChange={(tools) => set({ tools })} moreTitle="Choose tools" />
              </ReviewLine>
              <ReviewLine {...line("limit")} label="Daily limit" value={now.day_limit_usd === null ? "The usual one for a new agent" : `$${now.day_limit_usd.toLocaleString("en-US")} a day`}>
                <TextField h={34} type="number" min={1} aria-label="Daily limit in US dollars" value={now.day_limit_usd ?? ""} onChange={(e) => set({ day_limit_usd: e.target.value === "" ? 0 : Number(e.target.value) })} />
              </ReviewLine>
            </div>
          </Part>
          {t.problem && !changes && (
            <p role="alert" style={{ ...TEXT, color: "var(--ar-warn)" }}>
              {t.problem}
            </p>
          )}
        </>
      )}
      {searching && (
        <PeopleSearch
          title="Who is it for?"
          picked={owner ? [owner.user_id] : []}
          pickedWord="picked"
          pickWord="Pick"
          once
          search={searchOwners}
          nobody={offer.adds_people ? "Nobody matches. Close this and choose Someone new to Saros." : `Nobody matches. Ask ${anyOf(offer.admins) || "a platform admin"} to add them to Saros.`}
          onPick={(p) => (setPicked(p), setProblem(""))}
          onClose={() => setSearching(false)}
        />
      )}
    </WizardModal>
  );
}

/* ═══════════════════ opening it ═══════════════════ */

const AddEntry = dynamic(() => import("../add/entry").then((m) => m.AddEntry), { ssr: false });
type EntryProps = Parameters<typeof import("../add/entry").AddEntry>[0];

/** The tools offered to this person, read when `skip` is off. `offer` undefined while it is read. */
export function useOffer(skip = false): { offer: Offer | null | undefined; error: string; again: () => void } {
  const [got, setGot] = useState<{ offer: Offer | null | undefined; error: string }>({ offer: undefined, error: "" });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (skip) return;
    let live = true;
    readOffer().then(
      (offer) => live && setGot({ offer, error: "" }),
      (e: unknown) => live && setGot({ offer: undefined, error: refusalOf(e).error }),
    );
    return () => {
      live = false;
    };
  }, [skip, tick]);
  return { ...got, again: () => (setGot({ offer: undefined, error: "" }), setTick((n) => n + 1)) };
}

/** Whether there is a use case this person may add now. */
export const addsATool = (o: Offer | null | undefined): boolean => Boolean(o?.tools.some((t) => t.may_add));

/** The one screen first; an edit, a named kind, or a person with no use case to add goes straight to the form that asks for everything. */
export function AddStart(p: EntryProps) {
  const [other, setOther] = useState(false);
  const formOnly = other || Boolean(p.edit || p.request) || (p.start !== undefined && !p.name);
  const { offer, error, again } = useOffer(formOnly);
  if (formOnly) return <AddEntry {...p} />;
  if (offer === undefined)
    return (
      <DrillModal title={TITLE} size="lg" onClose={p.onClose}>
        <div style={{ padding: "18px 22px", display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 12 }}>
          {error ? (
            <>
              <p role="alert" style={{ ...TEXT, color: "var(--ar-err)" }}>What can be added could not be read. {error}</p>
              <Button h={32} onClick={again}>Try again</Button>
            </>
          ) : (
            <div role="status" aria-label="Getting it ready" style={{ width: "100%", display: "flex", flexDirection: "column", gap: 10 }}>
              {[44, 44, 44, 72].map((h, i) => <Bone key={i} h={h} radius={8} delay={i * 80} />)}
            </div>
          )}
        </div>
      </DrillModal>
    );
  const name = (p.name ?? "").toLowerCase();
  const named = offer?.tools.find((t) => name && [t.id, t.short_name, t.name].some((x) => x.toLowerCase() === name));
  const asksFor = name ? Boolean(named) : addsATool(offer) || Boolean(offer?.adds_people && offer.tools.length);
  if (!offer || !asksFor) return <AddEntry {...p} />;
  return <AddTool offer={offer} tool={named?.id} onClose={p.onClose} onOther={() => setOther(true)} onAdded={() => p.onDone("")} />;
}

/** A button for whoever may add a use case's tool, drawn only for them: a person with no Saros role who owns one gets it here. */
export function AddToolButton({ label = TITLE, primary = true, onAdded }: { label?: string; primary?: boolean; onAdded?: () => void }) {
  const [open, setOpen] = useState(false);
  const { offer, again } = useOffer();
  if (!offer || !addsATool(offer)) return null;
  return (
    <>
      <Button variant={primary ? "primary" : "secondary"} h={32} style={{ alignSelf: "flex-start" }} onClick={() => setOpen(true)}>
        {label}
      </Button>
      {open && (
        <AddStart
          onClose={() => {
            setOpen(false);
            again();
          }}
          onDone={() => {
            setOpen(false);
            onAdded?.();
          }}
        />
      )}
    </>
  );
}
