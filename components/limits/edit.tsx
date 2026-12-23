"use client";

import { useEffect, useState } from "react";
import { sendJson } from "@/lib/api/shell";
import { proposePolicyChange } from "@/lib/api/l9";
import {
  PERIODS, actWords, startsRefusing, changeBody, fromTyped, movedTo, nowOf, numberWords, policyChange, policyField, rangeWords, scaleFor, scalesOf, typedIn, typedProblem,
  type AppLimit, type AppLimits, type Limit, type Scale,
} from "@/lib/limits-page";
import { useWaits, waitsWords } from "@/lib/use-waits";
import { Button, Segmented, TextField } from "../kit/primitives";
import { HINT, Labelled, TaskDialog, Text } from "../access/manage/parts";
import { Pick } from "../select";

/**
 * The dialogs of the Limits page. Each sends what the person read with the change: when another value stands by then, the
 * dialog says the new one and keeps the number typed, so nobody undoes a change they never saw.
 */

/** How a save ended: applied, or waiting for a second person with the old number still in force. */
export type Ended = "saved" | "waiting";

const sentence = (e: unknown): string => (e as Error)?.message || "The change could not be sent.";

/** A number with the units it may be typed in. Changing the unit keeps the amount, not the digits. */
function Amount({ label, text, scale, scales, hint, onText, onScale }: { label: string; text: string; scale: Scale; scales: Scale[]; hint: string; onText: (t: string) => void; onScale: (s: Scale) => void }) {
  return (
    <Labelled label={label} hint={hint}>
      <span style={{ display: "flex", gap: 8, alignItems: "center", minWidth: 0 }}>
        <TextField inputMode="decimal" value={text} onChange={(e) => onText(e.target.value)} h={34} aria-label={label} style={{ flex: 1, minWidth: 0 }} />
        {scales.length > 1 ? (
          <span style={{ width: 116, flexShrink: 0 }}>
            <Pick size="md" aria-label="Unit" value={scale.id} onChange={(id) => onScale(scales.find((s) => s.id === id) ?? scale)} options={scales.map((s) => ({ value: s.id, label: s.label }))} />
          </span>
        ) : (
          <span style={{ ...HINT, flexShrink: 0 }}>{scale.label}</span>
        )}
      </span>
    </Labelled>
  );
}

/** Change one of Saros's limits (`POST /api/limits/settings`). */
export function LimitDialog({ limit, onClose, onDone }: { limit: Limit; onClose: () => void; onDone: (ended: Ended) => void }) {
  const [read, setRead] = useState(limit);
  const [scale, setScale] = useState(() => scaleFor(limit.unit, limit.value));
  const [text, setText] = useState(() => typedIn(limit.value, scaleFor(limit.unit, limit.value)));
  const [act, setAct] = useState(limit.act);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const same = !typedProblem(text, scale, limit) && fromTyped(text, scale) === read.value && act === read.act && !startsRefusing(read);
  const send = async (value: number | null) => {
    setBusy(true);
    setProblems([]);
    try {
      // 202: a second person decides, and the number in force stays. The row on the page shows what waits.
      const answer = await sendJson<{ said?: unknown }>("POST", "/api/limits/settings", changeBody(read, value, act, reason));
      onDone(answer && typeof answer.said === "string" ? "waiting" : "saved");
    } catch (e) {
      const moved = movedTo(e);
      if (moved) {
        const now = nowOf(moved.now);
        setRead({ ...read, value: now.value ?? read.value, act: now.act || read.act });
        const words = [now.value === null ? "" : numberWords(now.value, limit.unit), now.act ? actWords(now.act, limit.at) : ""].filter(Boolean).join(", ");
        setProblems([`Someone changed this limit since you opened it. It is now ${words || "another number"}. Yours is kept: save again to replace it.`]);
      } else setProblems([sentence(e)]);
    } finally {
      setBusy(false);
    }
  };
  const go = () => {
    const bad = typedProblem(text, scale, limit);
    if (bad) return setProblems([bad]);
    void send(fromTyped(text, scale));
  };
  const scales = scalesOf(limit.unit);
  return (
    <TaskDialog title={limit.name} sub={limit.note || (limit.atAdd ? "Doesn't change apps already added." : startsRefusing(limit) ? "Only an alert today. Once you save a number, it refuses." : undefined)} go="Save" busy={busy} off={same} problems={problems} onGo={go} onClose={onClose} width={480}>
      <Amount
        label="Limit"
        text={text}
        scale={scale}
        scales={scales}
        hint={[rangeWords(limit), limit.off && limit.least === 0 ? `0 means: ${limit.off.toLowerCase()}.` : ""].filter(Boolean).join(" ")}
        onText={(t) => (setText(t), setProblems([]))}
        onScale={(s) => {
          if (!typedProblem(text, scale, { ...limit, least: null, most: null, whole: false })) setText(typedIn(fromTyped(text, scale), s));
          setScale(s);
        }}
      />
      {limit.acts.length > 0 && (
        <Labelled label="At the limit">
          <Segmented label="At the limit" size="filter" value={act} onChange={(a) => (setAct(a), setProblems([]))} options={limit.acts.map((a) => ({ value: a, label: actWords(a, limit.at) }))} style={{ alignSelf: "flex-start" }} />
        </Labelled>
      )}
      <Text label="Reason (optional)" value={reason} onChange={setReason} />
      {limit.removable && (
        <span>
          <Button variant="secondary" h={28} disabled={busy} onClick={() => void send(null)}>
            Remove this limit
          </Button>
        </span>
      )}
      {limit.source === "set" && !limit.removable && (
        <span>
          <Button variant="secondary" h={28} disabled={busy} onClick={() => void send(null)}>
            Back to starting value ({numberWords(limit.start, limit.unit)})
          </Button>
        </span>
      )}
    </TaskDialog>
  );
}

/**
 * One app's own limit, kept in its policy and changed there: a policy change once it is approved, the policy itself while it
 * waits for approval. The same two addresses as Edit policy on its page; nothing is stored here.
 */
export function AppPolicyDialog({ app, limit, reload, onClose, onDone }: { app: AppLimits; limit: AppLimit; /** Read this app again, after somebody else changed it. */ reload: () => Promise<AppLimits | null>; onClose: () => void; onDone: (ended: Ended) => void }) {
  const [held, setHeld] = useState(app);
  const field = policyField(app, limit);
  const [text, setText] = useState(limit.value === null ? "" : String(limit.value));
  const [period, setPeriod] = useState(app.policy.budget?.period ?? "day");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const waits = useWaits("policy", "loosen");
  const whole = limit.unit !== "USD";
  const one: Scale = { id: limit.unit, label: limit.unit === "USD" ? "dollars" : limit.unit, by: 1 };
  const send = async (value: number | null) => {
    if (app.approved && !reason.trim()) return setProblems(["Say why: the reason stays on the change."]);
    const { proposed, read } = policyChange(held, field, value, period);
    setBusy(true);
    setProblems([]);
    try {
      if (app.approved) {
        const made = await proposePolicyChange({ target: { kind: app.kind === "agent" ? "attached" : "application", id: app.id }, proposed, read, reason: reason.trim() });
        return onDone(made.state === "applied" ? "saved" : "waiting");
      }
      if (app.kind === "agent") await sendJson("PATCH", "/api/attached", { id: app.id, ...proposed, read });
      else await sendJson("PATCH", "/api/applications", { id: app.id, policy: proposed, read });
      onDone("saved");
    } catch (e) {
      if (!movedTo(e)) return setProblems([sentence(e)]);
      // The policy moved: read it again, so a save now replaces what stands and keeps its other limits as they are.
      const now = await reload().catch(() => null);
      if (now) setHeld(now);
      const row = now?.limits.find((l) => l.key === limit.key);
      setProblems([row ? `This app's limits changed since you opened this. It is now ${numberWords(row.value, row.unit)}. Yours is kept: save again to replace it.` : "This app's limits changed since you opened this, and could not be read again. Close this and open it again."]);
    } finally {
      setBusy(false);
    }
  };
  const go = () => {
    const bad = typedProblem(text, one, { whole, least: null, most: null, unit: limit.unit }) || (Number(text) > 0 ? "" : "Enter a number above 0.");
    if (bad) return setProblems([bad]);
    void send(Number(text.trim()));
  };
  const same = limit.own && Number(text) === limit.value && (field !== "budget" || period === app.policy.budget?.period);
  return (
    <TaskDialog
      // "Calls a minute, per running copy" is the default's; one of its own counts all its calls.
      title={`${limit.name.split(",")[0]} for ${app.name}`}
      sub={!app.approved ? "Waiting for approval: saves at once." : waits === false ? "Applies at once." : `A lower number applies at once; a higher one ${waitsWords(waits)}.`}
      go="Save"
      busy={busy}
      off={same}
      problems={problems}
      onGo={go}
      onClose={onClose}
      width={480}
    >
      <Amount label="Limit" text={text} scale={one} scales={[one]} hint="" onText={(t) => (setText(t), setProblems([]))} onScale={() => {}} />
      {field === "budget" && (
        <Labelled label="Counted over a">
          <Segmented label="Counted over a" size="filter" value={period} onChange={setPeriod} options={PERIODS.map((p) => ({ value: p as string, label: p[0].toUpperCase() + p.slice(1) }))} style={{ alignSelf: "flex-start" }} />
        </Labelled>
      )}
      <Text label={app.approved ? "Reason" : "Reason (optional)"} value={reason} onChange={(v) => (setReason(v), setProblems([]))} />
      {limit.own && (
        <span>
          <Button variant="secondary" h={28} disabled={busy} onClick={() => void send(null)}>
            Use the default instead
          </Button>
        </span>
      )}
    </TaskDialog>
  );
}

/** What a dialog reads before it can open: its words while it reads, and why it could not. */
export function OpenFirst<T>({ title, read, onClose, children }: { title: string; read: () => Promise<T>; onClose: () => void; children: (data: T) => React.ReactNode }) {
  const [got, setGot] = useState<{ data?: T; error?: string }>({});
  const [ask] = useState(() => read);
  useEffect(() => {
    let live = true;
    ask().then(
      (data) => live && setGot({ data }),
      (e: Error) => live && setGot({ error: e.message }),
    );
    return () => {
      live = false;
    };
  }, [ask]);
  if (got.data !== undefined) return <>{children(got.data)}</>;
  return (
    <TaskDialog title={title} onClose={onClose} problems={got.error ? [got.error] : []} width={480}>
      {!got.error && <p style={HINT}>Reading it…</p>}
    </TaskDialog>
  );
}

