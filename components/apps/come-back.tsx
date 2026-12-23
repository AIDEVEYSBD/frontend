"use client";

import { ConfirmModal } from "../drill";
import { TestAppLine } from "./test-app";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Dialog, DialogFoot, DialogHead } from "../kit/Dialog";
import { FIELD, HINT, LABEL, RadioCard } from "../kit/formParts";
import { KeyValue, absoluteTime, relativeTime } from "../kit/meta";
import { Bone, Button, Callout, Chip, Well } from "../kit/primitives";
import { HiddenSecret } from "../kit/HiddenSecret";
import { connectHref } from "../connect/home";
import { useSession } from "@/lib/use-session";
import { refreshNames } from "@/lib/names";
import { bringBack, disconnect, freeNames, readNames, reconnect, refusalText, type CameBack, type Cards, type WorkloadName } from "@/lib/api/names";
import type { RegisterRow } from "@/lib/api/onboarding";

/**
 * Stopping an app or agent for a while and bringing it back (backend workloads/revive.py). One dialog per action; a new key
 * is shown once, in the dialog that made it.
 */

const REASON_MAX = 1000;

function Problem({ children }: { children: ReactNode }) {
  return (
    <p role="alert" style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5, color: "var(--ar-err)" }}>
      {children}
    </p>
  );
}

function Reason({ id, value, onChange, label = "Reason", hint = "Kept on its record." }: { id: string; value: string; onChange: (v: string) => void; label?: string; hint?: string }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <label htmlFor={id} style={LABEL}>
        {label}
      </label>
      <textarea id={id} value={value} onChange={(e) => onChange(e.target.value)} rows={2} maxLength={REASON_MAX} aria-describedby={`${id}-hint`} style={{ ...FIELD, height: "auto", padding: "8px 12px", resize: "vertical", lineHeight: 1.5 }} />
      <span id={`${id}-hint`} style={HINT}>
        {hint}
      </span>
    </div>
  );
}

/** Arrow keys move along a group of radio cards, choosing as they go. */
function arrows<T extends string>(e: KeyboardEvent<HTMLElement>, values: readonly T[], chosen: T, pick: (v: T) => void) {
  const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
  if (!step || values.length < 2) return;
  e.preventDefault();
  const next = (values.indexOf(chosen) + step + values.length) % values.length;
  pick(values[next]);
  e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
}

const BODY = { display: "flex", flexDirection: "column", gap: 16, padding: "16px 22px 0" } as const;

/** Disconnect until someone reconnects it. */
export function DisconnectDialog({ id, name, onClose, onDone }: { id: string; name: string; onClose: () => void; onDone: (text: string) => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const go = async () => {
    setBusy(true);
    setProblem("");
    const r = await disconnect(id, reason);
    setBusy(false);
    if (r.state !== "ok") return setProblem(`Not disconnected. ${refusalText(r)}`);
    refreshNames(true);
    const runs = r.data.stopped ? ` ${r.data.stopped} open run${r.data.stopped === 1 ? " was" : "s were"} stopped.` : "";
    const left = r.data.notStopped.length ? ` ${r.data.notStopped.length} had ended or could not be stopped.` : "";
    onDone(`${name} is disconnected.${runs}${left}`);
  };
  return (
    <Dialog onClose={() => !busy && onClose()} labelledBy="disconnect-title" width={480} danger>
      <DialogHead id="disconnect-title" title={`Disconnect ${name}?`} sub="It stops now and stays stopped until someone reconnects it." />
      <div style={BODY}>
        <KeyValue
          layout="rows"
          items={[
            { label: "Ends for good", value: "Its keys and sign-in secrets, open runs and waiting approvals" },
            { label: "Stays", value: "Its name, settings, access and history" },
          ]}
        />
        <Reason id="disconnect-reason" value={reason} onChange={setReason} hint="Anyone using its old key is told this." />
        {problem && <Problem>{problem}</Problem>}
      </div>
      <DialogFoot>
        <Button variant="secondary" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        <Button variant={busy || !reason.trim() ? "disabled" : "danger"} disabled={busy || !reason.trim()} onClick={() => void go()}>
          {busy ? "Disconnecting" : "Disconnect"}
        </Button>
      </DialogFoot>
    </Dialog>
  );
}

/** The new key, once and hidden until Show, whether it must be passed on at all, and what it still waits for. */
export function NewKey({ back, id, name, onDone }: { back: CameBack; id: string; name: string; onDone: () => void }) {
  const [copied, setCopied] = useState<"" | "yes" | "no">("");
  const copy = () =>
    navigator.clipboard.writeText(back.key).then(
      () => setCopied("yes"),
      () => setCopied("no"),
    );
  return (
    <Dialog onClose={onDone} labelledBy="came-back-title" width={520}>
      <DialogHead id="came-back-title" title={`${name} is back`} sub={back.approved ? (back.key ? "It is approved and can work now." : "It is approved, and has no working key until its team makes one.") : "It can do nothing until it is approved."} />
      <div style={BODY}>
        {back.key && (
          <>
            <Callout>Its old keys never work again. This is its new key, and it is not shown again.</Callout>
            <Well>
              <span data-new-key="">
                <HiddenSecret value={back.key} label="the new key" />
              </span>
            </Well>
            <span style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <Button variant="secondary" onClick={() => void copy()}>
                Copy key
              </Button>
              <span role="status" style={HINT}>
                {copied === "yes" ? "Copied" : copied === "no" ? "The browser did not allow copying. Press Show and select the key instead." : ""}
              </span>
            </span>
            <p style={{ ...HINT, margin: 0 }}>
              You need not pass this key on: its team can make its own on{" "}
              <a href={connectHref(id)} target="_blank" rel="noreferrer" className="focusable" style={{ color: "var(--ar-text)", textDecoration: "underline" }}>
                its Connect page
              </a>
              .
            </p>
          </>
        )}
        {!back.key && back.note && <Callout>{back.note}</Callout>}
        {back.warning && <Problem>{back.warning}</Problem>}
      </div>
      <DialogFoot>
        <Button variant="primary" onClick={onDone}>
          Done
        </Button>
      </DialogFoot>
    </Dialog>
  );
}

/** Reconnect in one click: the button does it, the dialog shows the new key. */
export function ReconnectButton({ id, name, onDone, h = 32 }: { id: string; name: string; onDone: () => void; h?: 28 | 32 }) {
  const { can } = useSession();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [back, setBack] = useState<CameBack | null>(null);
  const [asking, setAsking] = useState(false);
  const may = can("configure");
  const go = async () => {
    setBusy(true);
    setProblem("");
    const r = await reconnect(id);
    setBusy(false);
    setAsking(false);
    if (r.state !== "ok") return setProblem(`Not reconnected. ${refusalText(r)}`);
    refreshNames(true);
    setBack(r.data);
  };
  return (
    <>
      <Button variant={may && !busy ? "primary" : "disabled"} h={h} disabled={!may || busy} title={may ? undefined : "Your role cannot reconnect it."} onClick={() => setAsking(true)}>
        {busy ? "Reconnecting" : "Reconnect"}
      </Button>
      {asking && (
        <ConfirmModal title={`Reconnect ${name}?`} go="Reconnect now" loading={busy} permission="configure" onGo={() => void go()} onClose={() => setAsking(false)}>
          <p style={{ ...HINT, margin: 0 }}>Its old keys stay ended. It has no working key until its team makes one on its Connect page.</p>
        </ConfirmModal>
      )}
      {problem && <Problem>{problem}</Problem>}
      {back && (
        <NewKey
          back={back}
          id={id}
          name={name}
          onDone={() => {
            setBack(null);
            onDone();
          }}
        />
      )}
    </>
  );
}

/**
 * What a record offers: Disconnect while it is connected; while it is not, who disconnected it, why, and Reconnect. Nothing
 * for a declared workload (it holds no key) or a retired one.
 */
export function ComeBackActions({ row, onChanged }: { row: RegisterRow | null; onChanged: () => void }) {
  const { can } = useSession();
  const [asking, setAsking] = useState(false);
  const [said, setSaid] = useState("");
  if (!row || row.retired || (row.kind !== "agent" && row.kind !== "application")) return null;
  const d = row.disconnected;
  const may = can("configure");
  if (d)
    return (
      <Section id={row.id}>
        <Callout>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
            <span style={{ flex: "1 1 220px", minWidth: 0, overflowWrap: "anywhere" }}>
              <span style={{ fontWeight: 600 }}>Disconnected</span> <span title={absoluteTime(d.at) || undefined}>{relativeTime(d.at)}</span>
              {d.by ? ` by ${d.by}` : ""}: {d.reason}
            </span>
            <ReconnectButton
              id={row.id}
              name={row.name}
              onDone={() => {
                focusOn = row.id;
                onChanged();
              }}
            />
          </div>
        </Callout>
      </Section>
    );
  return (
    <Section id={row.id}>
      <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
        <Button variant={may ? "secondary" : "disabled"} h={32} disabled={!may} title={may ? undefined : "Your role cannot disconnect it."} onClick={() => setAsking(true)}>
          Disconnect
        </Button>
        {said && (
          <span role="status" style={HINT}>
            {said}
          </span>
        )}
        {asking && (
          <DisconnectDialog
            id={row.id}
            name={row.name}
            onClose={() => setAsking(false)}
            onDone={(text) => {
              setAsking(false);
              setSaid(text);
              focusOn = row.id;
              onChanged();
            }}
          />
        )}
      </span>
    </Section>
  );
}

/** The record whose action just closed its dialog: the button that had the focus is gone, so its section takes it. */
let focusOn: string | null = null;

/** Takes the focus after an action here, so it never falls to the page behind the record. */
function Section({ id, children }: { id: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusOn !== id || !box.current || box.current.contains(document.activeElement)) return;
    box.current.focus({ preventScroll: true });
  });
  return (
    <div ref={box} tabIndex={-1} style={{ outline: "none" }} onBlur={(e) => { if (e.relatedTarget) focusOn = null; /* moved on; a removed button names no next one */ }}>
      {children}
    </div>
  );
}

type Choice = "same" | "new";

/**
 * Whether another one's hold on the name keeps this one away. An empty use-case card steps aside for the one that comes back; the
 * service refuses, saying who holds it, when that card is in use. Pure.
 */
export const nameHeldAgainst = (n: WorkloadName): boolean => n.state === "name_given_away" && n.heldBy !== null && n.heldBy.kind !== "declared";

/** A retired one's two ways on: the same one again, or its name for a new one. */
export function ComeBackDialog({ n, onClose, onDone, onNew }: { n: WorkloadName; onClose: () => void; onDone: () => void; /** The name is free: set up the new one now. */ onNew?: (name: string) => void }) {
  const app = n.kind === "application";
  const away = nameHeldAgainst(n);
  const [choice, setChoice] = useState<Choice>("same");
  const [reason, setReason] = useState("");
  const [cards, setCards] = useState<Cards>("fresh");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [back, setBack] = useState<CameBack | null>(null);
  const [freed, setFreed] = useState(false);
  const used = n.cards.filter((c) => c.runs);
  const go = async () => {
    setBusy(true);
    setProblem("");
    if (choice === "same") {
      const r = await bringBack(n.id, reason);
      setBusy(false);
      if (r.state !== "ok") return setProblem(`Not brought back. ${refusalText(r)}`);
      refreshNames(true);
      return setBack(r.data);
    }
    const r = await freeNames([n.id], reason, cards);
    setBusy(false);
    if (r.state !== "ok") return setProblem(`The name was not given away. ${refusalText(r)}`);
    refreshNames(true);
    setFreed(true);
  };
  if (back) return <NewKey back={back} id={n.id} name={n.name} onDone={onDone} />;
  if (freed)
    return (
      <Dialog onClose={onDone} labelledBy="freed-title" width={480}>
        <DialogHead id="freed-title" title={`The name ${n.name} is free`} sub={`The retired one keeps its records, shown as ${n.label}.`} />
        <DialogFoot>
          <Button variant="secondary" onClick={onDone}>
            Done
          </Button>
          {onNew && n.kind === "agent" && (
            <Button variant="primary" onClick={() => onNew(n.name)}>
              Onboard the new one
            </Button>
          )}
        </DialogFoot>
      </Dialog>
    );
  return (
    <Dialog onClose={() => !busy && onClose()} labelledBy="come-back-title" width={520} scroll>
      <DialogHead id="come-back-title" title={`Use the name ${n.name} again`} sub={`${n.label}${n.why ? `: ${n.why}` : ""}`} />
      <div style={BODY}>
        <div role="radiogroup" aria-label="Who gets the name" onKeyDown={(e) => arrows<Choice>(e, app || !n.burned ? ["same"] : ["same", "new"], choice, setChoice)} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <RadioCard
            on={choice === "same"}
            onPick={() => setChoice("same")}
            label="Bring the same one back"
            gloss={n.kind === "declared" ? "Its history returns. Its use case waits for approval again." : "Its settings and history return, as a new version. It gets a new key and waits for approval."}
          />
          {!app && (
            <RadioCard on={choice === "new"} onPick={() => setChoice("new")} disabled={!n.burned} label="Give the name to a new one" gloss="The new one starts empty: no access, runs, findings or costs of the old one. The old records stay with the old one." />
          )}
        </div>
        {away && <Problem>{`${n.heldBy?.name ?? "A new one"} has this name now. Retire it first to bring this one back.`}</Problem>}
        {choice === "new" && used.length > 0 && (
          <div role="radiogroup" onKeyDown={(e) => arrows<Cards>(e, ["fresh", "keep"], cards, setCards)} aria-label={`What happens to ${used.map((c) => c.name).join(", ")}`} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <span style={LABEL}>{`It ran ${used.map((c) => c.name).join(", ")}`}</span>
            <RadioCard on={cards === "fresh"} onPick={() => setCards("fresh")} label="Start that workload again, empty" gloss="Its runs, findings and use case stay with the old one." />
            <RadioCard on={cards === "keep"} onPick={() => setCards("keep")} label="Keep it as it is" gloss="The next team's results are filed beside the old ones." />
          </div>
        )}
        <Reason id="come-back-reason" value={reason} onChange={setReason} />
        {problem && <Problem>{problem}</Problem>}
      </div>
      <DialogFoot>
        <Button variant="secondary" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        <Button variant={busy || !reason.trim() || (away && choice === "same") ? "disabled" : "primary"} disabled={busy || !reason.trim() || (away && choice === "same")} onClick={() => void go()}>
          {busy ? "Working" : choice === "same" ? "Bring it back" : "Give the name away"}
        </Button>
      </DialogFoot>
    </Dialog>
  );
}

/** The record page of an id the live registers do not hold: a retired one says so and can come back; anything else, nothing. */
export function RetiredRecord({ id, onChanged, missing }: { id: string; onChanged: () => void; missing: ReactNode }) {
  const [got, setGot] = useState<{ n: WorkloadName | null; error: string; read: boolean }>({ n: null, error: "", read: false });
  const [asking, setAsking] = useState(false);
  const { can } = useSession();
  useEffect(() => {
    let live = true;
    void readNames().then((r) => {
      if (!live) return;
      setGot(r.state === "ok" ? { n: r.data.find((x) => x.id === id) ?? null, error: "", read: true } : { n: null, error: refusalText(r), read: true });
    });
    return () => {
      live = false;
    };
  }, [id]);
  if (!got.read) return <Bone h={64} />;
  if (got.error) return <Problem>{`Whether it is retired could not be read. ${got.error}`}</Problem>;
  const n = got.n;
  if (!n || (n.state !== "retired" && n.state !== "name_given_away")) return <>{missing}</>;
  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 14, padding: "16px 18px", background: "var(--ar-surface)", border: "1px solid var(--ar-line)", borderRadius: 10 }}>
      <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
        <span style={{ fontSize: 14, fontWeight: 600 }}>{n.label}</span>
        <Chip>Retired</Chip>
      </span>
      <RetiredFacts n={n} />
      <span>
        <Button variant={can("configure") ? "secondary" : "disabled"} disabled={!can("configure")} title={can("configure") ? undefined : "Your role cannot bring it back."} onClick={() => setAsking(true)}>
          Use the name again
        </Button>
      </span>
      <TestAppLine id={n.id} name={n.label} onChanged={onChanged} />
      {asking && (
        <ComeBackDialog
          n={n}
          onClose={() => setAsking(false)}
          onDone={() => {
            setAsking(false);
            onChanged();
          }}
        />
      )}
    </section>
  );
}

export function RetiredFacts({ n }: { n: WorkloadName }) {
  return (
    <KeyValue
      layout="rows"
      items={[
        { label: "Reason", value: n.why || "None given" },
        { label: "Retired", value: <span title={absoluteTime(n.at) || undefined}>{[relativeTime(n.at), n.by ? `by ${n.by}` : ""].filter(Boolean).join(" ")}</span> },
        { label: "The name", value: n.heldBy ? `Used now by ${n.heldBy.name}` : n.burned ? "Held by this retired one" : "Free" },
      ]}
    />
  );
}
