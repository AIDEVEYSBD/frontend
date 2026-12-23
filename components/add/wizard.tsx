"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button, ButtonLink, TextField } from "../kit/primitives";
import { DrillModal } from "../drill";
import { PickOne } from "../pick/pick";
import { Part, RadioCards, WizardModal } from "../pick/wizard";
import { ActionsStep, AccessForm, AddressStep, ClientStep, NOBODY_YET, halfAdded, type Adding } from "../onboard/wizard";
import { WHAT_OPTIONS, type SigninDraft, type What } from "../onboard/logic";
import { ConnectFields, LimitsStep, ModelsStep, ToolsStep, UseCaseStep, type Choices } from "../onboarding/steps";
import type { Draft } from "../onboarding/logic";
import { connectHref } from "../connect/home";
import { catalogueOf, readListedCases } from "@/lib/api/onboarding";
import { useModels } from "@/lib/use-models";
import { checkRequest, editRequest, refusalOf, sendAgain, sendRequest, type AddKind, type AddRequest, type PersonRef, type Problem, type Start } from "@/lib/api/add-requests";
import { PeopleSearch, TeamStep } from "./people";
import { nextLine } from "./request-view";
import { ReviewLine, SecurityQuestion } from "./parts";
import { InsideList } from "../connect/subagents";
import { STEPS, answerOf, approversLine, bodyOf, draftOf, joinListed, listedOf, namesListed, nameBody, nameOfKind, nameProblem, needsOf, newDraft, noModelLine, ownerRoleOf, OWNER_SHUT_OUT, partOf, partsOf, scopesOfPlaces, withModel, withTeam, withTools, type AddDraft, type FlowContext, type ListedCase, type PartId } from "./flow";

const KIND_OF: Partial<Record<What, AddKind>> = { agent: "agent", system: "agent", signin: "webapp" };
const WHAT_OF: Record<AddKind, What> = { agent: "agent", webapp: "signin" };
/** The pick for "no role": no role of an app can be named so. */
const NO_ROLE = "-";
const NONE = { value: [], error: "" as const };

/** The draft closed without sending, kept while this page stays open and only for the person who typed it. */
let unsent: { me: string; what: What | ""; d: AddDraft } | null = null;

/** What the service said of a name: "" when free; `unread` when it could not be asked. */
type NameSaid = { key: string; taken: string; unread: string; listed?: ListedCase };

/**
 * Add an agent or a web app in three steps: name, team, review. Everything else is filled in and listed on the review,
 * each with Change. `edit`: a request sent earlier, opened at its review.
 */
export function AddWizard({ start, what: asked, name: under = "", edit, configures, approvesOwn, onChatbot, onClose, onDone, onReview }: {
  start: Start;
  what?: What;
  /** The name to start from. */
  name?: string;
  edit?: AddRequest;
  /** Whether this person may offer models and add a chatbot, which has its own form. */
  configures: boolean;
  /** Whether they could approve their own request, for each kind: nobody else has to, and they hold the right. */
  approvesOwn: Record<AddKind, boolean>;
  onChatbot: (w: What) => void;
  onClose: () => void;
  onDone: (text: string) => void;
  /** Open the request just sent, to approve it. */
  onReview: (r: AddRequest) => void;
}) {
  const me = start.you.user_id;
  // What this person left unsent on this page earlier, unless they came for something else.
  const [left] = useState(() => (!edit && !under && unsent?.me === me && (!asked || asked === unsent.what) ? unsent : null));
  const [raw, setD] = useState<AddDraft>(() => (edit ? draftOf(edit, start) : (left?.d ?? { ...newDraft((asked && KIND_OF[asked]) || "agent", start, under), inside: asked === "system" ? [] : null })));
  const [what, setWhat] = useState<What | "">(edit ? (raw.inside ? "system" : WHAT_OF[edit.kind === "webapp" ? "webapp" : "agent"]) : (left?.what ?? asked ?? ""));
  const [cases, setCases] = useState<{ list: ListedCase[]; error: string } | null>(null);
  const listed = useMemo(() => cases?.list ?? [], [cases]);
  const d = useMemo(() => withTools(raw, listed, start), [raw, listed, start]);
  const [at, setAt] = useState(edit ? 2 : 0);
  const [open, setOpen] = useState<PartId[]>([]);
  const [adding, setAdding] = useState<Adding | null>(d.web.access.length ? null : NOBODY_YET);
  const [searching, setSearching] = useState(false);
  const [found, setFound] = useState<PersonRef[]>([]);
  const [tried, setTried] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<Problem | null>(null);
  const [sent, setSent] = useState<AddRequest | null>(null);
  useEffect(() => {
    if (!edit && !under && d.name.trim()) unsent = { me, what, d };
  }, [edit, under, me, what, d]);
  const patch = (p: Partial<AddDraft>) => {
    setD((x) => ({ ...x, ...p }));
    setTried([]);
    setRefused(null);
  };
  const take = (c: ListedCase | null) => {
    setD((x) => joinListed(x, c));
    setTried([]);
    setRefused(null);
  };
  const setAi = (p: Partial<Draft>) => patch({ ai: { ...d.ai, ...p }, ...(p.grants ? { toolsPicked: true } : {}) });
  const setWeb = (p: Partial<SigninDraft>) => patch({ web: { ...d.web, ...p } });

  const offered = useModels();
  const models = useMemo(() => (offered.read && !offered.error ? catalogueOf(offered.models) : null), [offered.read, offered.error, offered.models]);
  const [filled, setFilled] = useState(Boolean(edit));
  if (!filled && models) {
    setFilled(true);
    setD((x) => withModel(x, models));
  }
  useEffect(() => {
    let live = true;
    readListedCases().then(
      (list) => live && setCases({ list, error: "" }),
      (e: unknown) => live && setCases({ list: [], error: refusalOf(e).error }),
    );
    return () => {
      live = false;
    };
  }, []);
  const scopes = useMemo(() => scopesOfPlaces(start.places), [start.places]);
  // Opened from a listed use case's own page: that one is chosen already.
  const [came, setCame] = useState(!under);
  if (!came && cases) {
    setCame(true);
    const c = namesListed(d, listed);
    if (c && d.name === under) setD((x) => joinListed(x, c));
  }
  const half = d.kind === "webapp" ? halfAdded(adding) : "";
  const others = start.can_approve.webapp.some((p) => p.email.toLowerCase() !== start.you.email.toLowerCase());
  const ownApproval = d.kind === "webapp" && d.owner === me && approvesOwn.webapp ? (others ? "also" : "alone") : "";
  const ctx: FlowContext = { ownApproval, models, useCases: null, listed, dayLimit: start.daily_limit_usd, scopes, halfAdded: half, modelsUnread: offered.error || "", approvers: start.can_approve.agent, offers: configures };
  const noModel = d.kind === "agent" && (what === "agent" || what === "system") ? noModelLine(ctx, d.ai.ceiling) : "";
  const typedListed = namesListed(d, listed);
  const parts = partsOf(d, me, ctx);
  const needs = needsOf(parts, d, listed);
  const marked = d.kind === "agent" ? listedOf(d, listed) : null;

  /* The name, asked as it is typed; Next waits for the answer. */
  const nameKey = JSON.stringify(nameBody(d, listed, edit?.id));
  const [said, setSaid] = useState<NameSaid | null>(null);
  const asking = useRef(new Map<string, Promise<NameSaid>>());
  const askName = (key: string): Promise<NameSaid> => {
    const known = asking.current.get(key);
    if (known) return known;
    const p = checkRequest(JSON.parse(key) as Record<string, unknown>).then(
      ({ problems }) => {
        const wrong = problems.find((x) => partOf(d.kind, x.field) === "name");
        const l = wrong?.listed;
        const known = l && listed.find((c) => c.id === l.short_name || c.id === l.id);
        return { key, taken: wrong?.error ?? "", unread: "", ...(l && known?.open !== false ? { listed: known ?? { id: l.short_name, name: l.name, line: "", security: false, open: true, kept: false } } : {}) };
      },
      (e: unknown) => {
        asking.current.delete(key);
        return { key, taken: "", unread: refusalOf(e).error };
      },
    );
    asking.current.set(key, p);
    return p;
  };
  const nameReady = Boolean(what && KIND_OF[what]) && !nameProblem(d);
  useEffect(() => {
    if (!nameReady) return;
    let live = true;
    const t = setTimeout(() => void askName(nameKey).then((s) => live && setSaid(s)), 350);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the key holds everything the question is made of
  }, [nameKey, nameReady]);
  const name = nameReady && said?.key === nameKey ? said : null;
  // The service knows the listed names even where this page could not read the list.
  const same = typedListed ?? (d.kind === "agent" && !d.listed ? (name?.listed ?? null) : null);
  const nameLine = !d.name.trim() || !nameReady || same ? null : !name ? { text: "Checking the name…", tone: "var(--ar-text3)" } : name.taken ? { text: name.taken, tone: "var(--ar-err)" } : name.unread ? { text: `The name could not be checked: ${name.unread}`, tone: "var(--ar-warn)" } : { text: "This name is free.", tone: "var(--ar-ok)" };

  /* The whole request, checked by the service while the review is open and nothing is missing. */
  const body = JSON.stringify(bodyOf(d, listed));
  const whole = at === 2 && !needs.length;
  const [checked, setChecked] = useState<{ body: string; problems: Problem[]; notes: string[]; unread: string } | null>(null);
  useEffect(() => {
    if (!whole) return;
    let live = true;
    const t = setTimeout(() => {
      checkRequest({ ...(JSON.parse(body) as Record<string, unknown>), ...(edit ? { id: edit.id } : {}) }).then(
        ({ problems, notes }) => live && setChecked({ body, problems, notes, unread: "" }),
        (e: unknown) => live && setChecked({ body, problems: [], notes: [], unread: refusalOf(e).error }),
      );
    }, 400);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [whole, body, edit]);
  const verdict = whole && checked?.body === body ? checked : null;
  const problems = [...(verdict?.problems ?? []), ...(refused ? [refused] : [])];
  // The listed use case chosen on the review answers for its own id; a typed name answers for the name.
  const partAt = (p: Problem) => (p.field === "agent.id" && d.listed ? "usecase" : partOf(d.kind, p.field));
  const problemAt = (id: PartId) => problems.find((p) => partAt(p) === id)?.error ?? "";
  const loose = [...new Set(problems.filter((p) => !partOf(d.kind, p.field)).map((p) => p.error))];

  const next = async () => {
    if (at === 0) {
      if (!what) return setTried(["Choose what it is."]);
      if (!KIND_OF[what]) return onChatbot(what);
      const wrong = nameProblem(d);
      if (wrong) return setTried([wrong]);
      if (same) return;
      setBusy(true);
      const s = await askName(nameKey);
      setBusy(false);
      setSaid(s);
      if (s.taken || s.listed) return;
    }
    setTried([]);
    setAt(at + 1);
    // What has no value to fill in is open from the start.
    if (at === 1) setOpen(d.kind === "webapp" && !d.web.redirects.trim() ? ["addresses"] : []);
  };
  const send = async () => {
    setBusy(true);
    setRefused(null);
    try {
      const b = bodyOf(d, listed);
      let r: AddRequest;
      if (edit) {
        const { kind: _kind, ...rest } = b;
        r = await editRequest(edit.id, edit.version, { note: "", ...rest });
        if (edit.state !== "waiting") r = await sendAgain(r.id, r.version);
      } else {
        r = await sendRequest(b);
        unsent = null;
      }
      setSent(r);
    } catch (e) {
      const p = refusalOf(e);
      setRefused(p);
    } finally {
      setBusy(false);
    }
  };

  if (sent) return <Sent r={sent} me={start.you.email} changed={edit?.state === "waiting"} onReview={() => onReview(sent)} onDone={() => onDone(`${sent.name} ${edit?.state === "waiting" ? "was changed and still waits" : "was sent"} for approval.`)} />;

  const choices: Choices = {
    models: offered.error ? { value: null, error: offered.error } : models ? { value: models, error: "" } : null,
    useCases: NONE,
    tools: { value: start.tools.map((t) => ({ name: t.name, server: t.label, label: t.label, tool: t.name, description: t.description, risk: t.risk })), error: "" },
    presets: NONE,
    stores: NONE,
    appApproval: null,
    bundle: { served: true, reason: "", join: "" },
    issuers: NONE,
    dayLimit: { value: start.daily_limit_usd, error: "" },
  };
  const step = { draft: { ...d.ai, name: d.name }, set: setAi, choices, tried: true };
  const people: PersonRef[] = [...d.team, ...found.filter((p) => !d.team.some((t) => t.user_id === p.user_id))];
  const kinds = WHAT_OPTIONS.filter((o) => (KIND_OF[o.id] ? start.kinds.includes(KIND_OF[o.id] as AddKind) : configures));
  const nameField = (
    <Part label="Name" hint={d.kind === "agent" ? "For example Invoice fraud triage." : "What people see, for example Case Desk."}>
      <TextField value={d.name} onChange={(e) => patch({ name: e.target.value })} h={34} aria-label="Name" autoFocus={at === 0 && Boolean(what)} aria-invalid={Boolean(name?.taken) || undefined} />
      {nameLine && (
        <span role={name?.taken ? "alert" : "status"} data-name-check={name ? (name.taken ? "taken" : name.unread ? "unread" : "free") : "checking"} style={{ fontSize: 12.5, color: nameLine.tone }}>
          {nameLine.text}
        </span>
      )}
      {same && (
        <div role="status" data-listed-offer={same.id} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, fontSize: 12.5 }}>
          <span>{same.name} is listed already.</span>
          <Button h={32} onClick={() => take(same)}>
            This is the listed {same.name}
          </Button>
        </div>
      )}
      {marked && d.listed && (
        <div role="status" data-listed-taken={marked.id} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, fontSize: 12.5, color: "var(--ar-text2)" }}>
          <span>It becomes the listed {marked.name}, so no second one is made.</span>
          <Button variant="ghost" h={28} onClick={() => take(null)}>
            It is another one
          </Button>
        </div>
      )}
    </Part>
  );
  const team = <TeamStep team={d.team} me={me} owner={d.owner} fixed={!configures || Boolean(d.ownerPicked)} onChange={(t) => patch(withTeam(d, t, me, configures))} />;
  const bodyOfPart = (id: PartId) => {
    switch (id) {
      case "name":
        return nameField;
      case "owner":
        return <PickOne label="Owner" options={d.team.map((p) => ({ key: p.user_id, title: p.name || p.email, sub: p.email, also: p.email }))} value={d.owner} onChange={(k) => patch({ owner: k, ownerPicked: true })} moreTitle="Choose the owner" />;
      case "team":
        return team;
      case "inside":
        return <InsideList list={d.inside ?? []} onChange={(inside) => patch({ inside })} />;
      case "usecase":
        return (
          <>
            {listed.some((c) => c.open) && (
              <Part label="Is it for a use case Saros lists already?">
                <PickOne
                  label="Listed use case"
                  options={[{ key: "own", title: "No, it is its own use case" }, ...listed.filter((c) => c.open || c.id === marked?.id).map((c) => ({ key: c.id, title: c.name, sub: c.line || undefined }))]}
                  value={marked ? marked.id : "own"}
                  onChange={(k) => take(listed.find((c) => c.id === k) ?? null)}
                  moreTitle="Choose the use case"
                />
              </Part>
            )}
            {cases?.error && <p style={{ margin: 0, fontSize: 12.5, color: "var(--ar-err)" }}>The listed use cases could not be read. {cases.error}</p>}
            <UseCaseStep {...step} editing={Boolean(marked?.kept)} />
          </>
        );
      case "models":
        return <ModelsStep {...step} />;
      case "tools":
        return <ToolsStep {...step} />;
      case "limits":
        return <LimitsStep {...step} perRun={false} />;
      case "connect":
        return (
          <div className="grid gap-4 md:grid-cols-2">
            <ConnectFields draft={d.ai} set={setAi} />
          </div>
        );
      case "addresses":
        return <AddressStep d={d.web} set={setWeb} shown={parts.map((p) => p.need)} />;
      case "client":
        return <ClientStep d={d.web} set={setWeb} />;
      case "actions":
        return <ActionsStep d={d.web} set={setWeb} />;
      case "ownerAccess":
        return (
          <PickOne
            label="Owner's access"
            options={[...d.web.roles.filter((r) => r.name.trim()).map((r) => ({ key: r.name.trim(), title: r.label.trim() || r.name, sub: "Everywhere" })), { key: NO_ROLE, title: "None", sub: OWNER_SHUT_OUT }]}
            value={ownerRoleOf(d) || NO_ROLE}
            onChange={(k) => patch({ ownerRole: k === NO_ROLE ? "" : k })}
            moreTitle="Choose the owner's role"
          />
        );
      case "access":
        return (
          <>
            <AccessForm
              d={d.web}
              set={setWeb}
              adding={adding}
              setAdding={(a) => (setAdding(a), setRefused(null))}
              scopes={scopes}
              failed={null}
              labelOf={(k) => people.map((p) => ({ k: `user:${p.user_id}`, n: p.name || p.email })).find((x) => x.k === k)?.n ?? "Someone"}
              pick={(value, onPick) => (
                <PickOne label="Who" options={people.map((p) => ({ key: `user:${p.user_id}`, title: p.name || p.email, sub: p.email, also: p.email }))} value={value} onChange={onPick} newLabel="Search for someone else" onNew={() => setSearching(true)} moreTitle="Choose a person" />
              )}
            />
            {searching && (
              <PeopleSearch
                title="Who gets access"
                picked={[]}
                pickedWord="picked"
                once
                onPick={(p) => {
                  setFound((x) => (x.some((y) => y.user_id === p.user_id) ? x : [...x, p]));
                  setAdding({ ...(adding ?? NOBODY_YET), principal: `user:${p.user_id}` });
                }}
                onClose={() => setSearching(false)}
              />
            )}
          </>
        );
      case "note":
        return <TextField value={d.note} onChange={(e) => patch({ note: e.target.value })} h={34} aria-label="Note to the approver" maxLength={500} />;
      default:
        return null;
    }
  };
  const flip = (id: PartId) => setOpen((o) => (o.includes(id) ? o.filter((x) => x !== id) : [...o, id]));
  const off = needs[0]?.error || problems.find((p) => p !== refused)?.error || "";
  const primary = at < 2 ? { label: "Next", onClick: () => void next(), disabled: at === 0 && (Boolean(name?.taken) || Boolean(same)) } : { label: edit?.state === "waiting" ? "Save changes" : "Send for approval", onClick: () => void send(), disabled: Boolean(off), title: off || undefined };
  return (
    <WizardModal
      title={edit ? `Edit ${edit.name}` : what && KIND_OF[what] ? `Add a${what === "agent" ? "n" : ""} ${nameOfKind(d)}` : "Add an app or agent"}
      steps={edit ? ["Review"] : STEPS}
      at={edit ? 0 : at}
      busy={busy}
      busyLabel={at < 2 ? "Checking…" : undefined}
      problems={at < 2 ? tried : loose}
      onClose={onClose}
      onBack={() => (setTried([]), setRefused(null), setAt(at - 1))}
      primary={primary}
    >
      {at === 0 && (
        <>
          <Part label="What is it?">
            <RadioCards<What>
              label="What is it?"
              options={kinds}
              value={what}
              onPick={(w) => {
                setWhat(w);
                const k = KIND_OF[w];
                if (k) patch({ kind: k, inside: w === "system" ? (d.inside ?? []) : null });
                else setTried([]);
              }}
            />
          </Part>
          {what && !KIND_OF[what] ? <p style={{ margin: 0, fontSize: 12.5, color: "var(--ar-text2)" }}>A chatbot has its own short form. It opens next.</p> : nameField}
          {noModel && (
            <p role="alert" data-no-model="" style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5, color: "var(--ar-warn)" }}>
              {noModel}
            </p>
          )}
        </>
      )}
      {at === 1 && team}
      {at === 2 && (
        <>
          <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5, color: "var(--ar-text2)" }}>
            {nameOfKind(d)[0].toUpperCase() + nameOfKind(d).slice(1)}. {edit ? "" : "Saros filled in the rest. "}Change what isn&apos;t right.
          </p>
          <div style={{ border: "1px solid var(--ar-line)", borderRadius: 8, overflow: "hidden", marginTop: -2 }} data-review="">
            {parts.map((p) => (
              <ReviewLine key={p.id} id={p.id} label={p.label} value={p.value} need={p.need || problemAt(p.id)} warn={p.warn || (p.id === "tools" ? verdict?.notes.join(" ") : "")} open={open.includes(p.id)} onToggle={() => flip(p.id)}>
                {bodyOfPart(p.id)}
              </ReviewLine>
            ))}
          </div>
          {d.kind === "agent" && <SecurityQuestion value={answerOf(d, listed)} marked={marked?.security ? marked.name : ""} onPick={(v) => patch({ security: v })} />}
          <p role="status" data-waits="" style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5, color: off ? "var(--ar-warn)" : "var(--ar-text2)" }}>
            {needs.length > 1 ? `${needs.length} things are still needed. First: ${needs[0].error}` : off || (verdict?.unread ? `This could not be checked before sending: ${verdict.unread}` : approversLine(start.can_approve[d.kind], approvesOwn[d.kind], start.you.email))}
          </p>
        </>
      )}
    </WizardModal>
  );
}

/** What happened and what is next, once it is sent. */
export function Sent({ r, me, changed, onReview, onDone }: { r: AddRequest; /** The reader's email. */ me: string; changed: boolean; onReview: () => void; onDone: () => void }) {
  return (
    <DrillModal
      title={changed ? "Changes saved" : "Sent for approval"}
      size="md"
      onClose={onDone}
      foot={
        <>
          <Button h={32} onClick={onDone}>
            Done
          </Button>
          {r.you.can_approve && (
            <Button h={32} onClick={onReview}>
              Review and approve
            </Button>
          )}
          {r.connect_ref && (
            <ButtonLink h={32} href={connectHref(r.connect_ref)}>
              Connect it
            </ButtonLink>
          )}
        </>
      }
    >
      <div data-sent={r.id} style={{ padding: "16px 22px 20px", display: "flex", flexDirection: "column", gap: 8, fontSize: 13, lineHeight: 1.5 }}>
        <p style={{ margin: 0 }}>
          {r.name} waits for approval. {approversLine(r.can_approve, r.you.can_approve, me)}
        </p>
        <p style={{ margin: 0, color: "var(--ar-text2)" }}>
          {r.connect_ref ? nextLine(r) : r.kind === "webapp" ? "Once it is approved, its team opens its Connect page and sees its secret there, once." : ""}
        </p>
      </div>
    </DrillModal>
  );
}

