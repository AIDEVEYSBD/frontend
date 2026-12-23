"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Mono, Status, Tag } from "./ui";
import { Checkbox, Field, Input, Textarea } from "./forms";
import { Pick } from "./select";
import { CURRENT_USER } from "@/lib/user";
import { useSession, signerName } from "@/lib/use-session";
import { abortAnswer, answerGate, answerGates, deliveredText, DoorError, listGates, mintLink, refusedResult, type Answer, type AnswerResult, type Gate, type MintedLink } from "@/lib/api/l5";
import { SAMPLE_SIZE, batchCount, clearWithheld, declaresNote, emptyForm, nextSample, refusalFieldErrors, sampleGates, servedAccess, tabHidden, validateForm, validateVerdicts, type FormState, type GateAccess, type ServedReadings } from "@/lib/gates";
import { readGateReadings, type GateReading } from "@/lib/api/approvals-ui";
import { isAbort } from "@/lib/api/http";
import { Deadline, EvidencePanel, GateFields, GateMeta, ShapeTag, SignerLine, VerdictTable, useNow } from "./gate-form";
import { ReportGateDeliverables } from "./deliverables";
import { NotConnectedNote } from "./pending";
import { useDoorBuilt } from "@/lib/use-doors";
import { DrillModal } from "./drill";
import { displayIn, useNames } from "@/lib/names";
import { soon } from "@/lib/soon";
import { everyWhileVisible } from "./security/visible-interval";

/**
 * Answering a gate, from the console.
 *
 * A suspended run is a question put to a person, and the gate's interface
 * says what kind of answer it takes: a decision (approve or refuse, with a
 * note), a form (typed fields the runtime validates on resume), or a
 * verdict per item of a register the run emitted. The dialog renders the
 * shape, shows the evidence the backend laid out, who may answer and where
 * the gate goes if nobody does, and signs with the session: the identity
 * shown here is what the record will say, and it is never typed.
 *
 * One answer goes to `POST /api/approvals/{run}` (lib/api/l5.ts), which
 * checks it against the gate and puts the run back on the queue. Several
 * gates of one agent and one shape are answered together through `POST
 * /api/approvals` with `runs`: the platform answers each one on its own,
 * checked as if it were answered alone, and lists each run as answered or
 * skipped with the reason; any of them can be answered differently on its
 * own, through its own address. Before a batch is answered, a sample of its
 * gates is shown with their evidence (three picked at random, or all of
 * them when there are three or fewer, and another sample on request), and
 * the dialog says how many gates the one answer goes to and how many are
 * answered on their own. Answering every gate an agent waits at in one
 * request is not built, and the dialog never offers it.
 *
 * A gate whose definition allows an outside answer
 * (`interface.external.allowed`) can be sent to one person outside the
 * platform as a single-use link (`POST /api/approvals/{run}/links`), which
 * the console shows once and never sends. That person signs in with the
 * address the link names and holds no role here; the answer is signed
 * `external:<address>`.
 */

export type { Gate } from "@/lib/api/l5";

/** The waiting gates as one read holds them: the list, why the last read failed (never read as "no gates"), and a re-read. */
export interface GatesRead {
  gates: Gate[] | null;
  failed: string;
  reload: () => void;
}

/**
 * The waiting gates, re-read every `everyMs` while `active` and the tab is visible: a gate escalates, times out or is
 * answered elsewhere without a click here. Nothing is asked while the tab is hidden; it is read once when the tab is
 * shown again (W3-approvals-ui-08). `given` is the list a page already read (W3-approvals-ui-09): then nothing is asked.
 */
export function useGates(active = true, everyMs = 8000, given?: GatesRead): GatesRead {
  const [gates, setGates] = useState<Gate[] | null>(null);
  const [failed, setFailed] = useState("");

  const load = useCallback(() => {
    listGates()
      .then((d) => {
        setGates(d.pending.map(clearWithheld));
        setFailed("");
      })
      .catch((e) => {
        setGates((cur) => cur ?? []);
        setFailed((e as Error).message);
      });
  }, []);

  const reads = active && given === undefined;
  useEffect(() => {
    if (!reads) return;
    const cancel = soon(() => {
      if (!tabHidden()) load();
    });
    const stop = everyWhileVisible(load, everyMs);
    return () => {
      cancel();
      stop();
    };
  }, [reads, everyMs, load]);

  return given ?? { gates, failed, reload: load };
}

/**
 * Stop a run at its gate (refusing a form or verdicts gate): the typed abort answer (`abortAnswer`, W-shell-26), with the
 * note as its reason and as the answer's note, so the run fails naming the gate.
 */
export function stopAtGate(run: string, note: string): Promise<AnswerResult> {
  const reason = note.trim();
  return answerGate(run, abortAnswer(reason), reason);
}

/** Everything one gate's answer needs while it is being composed. */
interface Draft {
  decision: boolean | undefined;
  form: FormState;
  chosen: Record<string, string | undefined>;
  note: string;
  errors: Record<string, string>;
}

const draftFor = (g: Gate): Draft => ({ decision: undefined, form: emptyForm(g.fields), chosen: {}, note: "", errors: {} });

/** The draft as a typed answer, or the errors that stop it. */
function settle(g: Gate, d: Draft, decision?: boolean): { answer?: Answer; errors: Record<string, string> } {
  if (g.shape === "decision") {
    const approved = decision ?? d.decision;
    if (approved === undefined) return { errors: { decision: "Approve or refuse." } };
    return { answer: { approved }, errors: {} };
  }
  if (g.shape === "form") {
    const c = validateForm(g.fields, d.form);
    return c.ok ? { answer: c.answer, errors: {} } : { errors: c.errors };
  }
  const c = validateVerdicts(g.items, g.verdicts, g.transitions, d.chosen);
  return c.ok ? { answer: c.answer, errors: {} } : { errors: c.errors };
}

export function ApproveDialog({
  gates,
  readings,
  href,
  onClose,
  onAnswered,
}: {
  /** One gate, or several of one agent and shape to answer together. */
  gates: Gate[];
  /**
   * The service's reading of who may answer each gate, by run, when the caller holds it (the inbox). Without it the
   * dialog reads it itself from `GET /api/inbox?kind=run_gate`; it never decides from the person's roles.
   */
  readings?: Record<string, GateReading>;
  /** The page the gate's run has, for the modal's secondary "Go to page"; none when opened from that page. */
  href?: string;
  onClose: () => void;
  onAnswered: () => void;
}) {
  const names = useNames();
  const gate = gates[0];
  const batch = gates.length > 1;
  const now = useNow();
  const { session: me } = useSession();
  const by = signerName(me, CURRENT_USER.name);
  const [served, setServed] = useState<ServedReadings>(() => (readings ? { state: "ok", readings } : { state: "reading" }));
  useEffect(() => {
    if (readings) {
      setServed({ state: "ok", readings });
      return;
    }
    let live = true;
    readGateReadings().then(
      (r) => live && setServed({ state: "ok", readings: r }),
      (e) => live && !isAbort(e) && setServed({ state: "failed", message: (e as Error).message }),
    );
    return () => {
      live = false;
    };
  }, [readings]);

  const [draft, setDraft] = useState<Draft>(() => draftFor(gate));
  // Batch: which gates answer on their own, and how.
  const [overrides, setOverrides] = useState<Record<string, Draft>>({});
  // Batch: the gates shown with their evidence before the answer goes, and every one shown so far.
  const runs = useMemo(() => gates.map((g) => g.run), [gates]);
  const [sample, setSample] = useState<{ runs: string[]; seen: string[] }>(() => {
    const first = sampleGates(gates.map((g) => g.run));
    return { runs: first, seen: first };
  });
  const showAnother = () =>
    setSample((cur) => {
      const n = nextSample(runs, cur.runs, cur.seen);
      return { runs: n.sample, seen: n.seen };
    });
  const count = batchCount(runs, Object.keys(overrides), sample.runs, sample.seen);
  const [busy, setBusy] = useState<"approve" | "refuse" | "submit" | null>(null);
  const [results, setResults] = useState<AnswerResult[] | null>(null);
  /** What each run was told, for the line beside its result: "Approved", "Refused", "Submitted", "Verdicts recorded". */
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState("");

  // The external link: an email, then the URL to copy.
  const [linking, setLinking] = useState(false);
  // Links for an outside approver are offered only while the platform has built their address (GET /api/doors); unknown leaves the offer, and a press then hears the answer.
  const linksBuilt = useDoorBuilt("POST", "/api/approvals/{run_id}/links");
  const [email, setEmail] = useState("");
  /** How long the link works, in minutes: the platform's default is a day, its most a week. */
  const [expires, setExpires] = useState(String(24 * 60));
  const [minted, setMinted] = useState<MintedLink | null>(null);
  const [minting, setMinting] = useState(false);
  const [linkError, setLinkError] = useState("");
  const [copied, setCopied] = useState(false);

  const access: GateAccess = useMemo(() => servedAccess(gates, served), [gates, served]);

  const done = Boolean(results?.some((r) => r.ok || r.state === "closed"));
  const word = (approved: boolean) => (approved ? "Approved" : "Refused");

  const submit = async (decision?: boolean, abort = false) => {
    setFailure("");
    setResults(null);
    if (abort) {
      // Refusing a form or verdicts gate aborts it, with the note as the reason: the run fails naming the gate.
      setBusy("refuse");
      setLabels({ "*": "Refused" });
      try {
        const r = await stopAtGate(gate.run, draft.note);
        setResults([r]);
        if (r.ok || r.state === "closed") onAnswered();
      } catch (e) {
        setFailure((e as Error).message);
      } finally {
        setBusy(null);
      }
      return;
    }
    // Validate everything before anything is sent: a batch half-answered is
    // worse than one refused whole.
    const shared = settle(gate, draft, decision);
    const own: { run: string; answer: Answer; note: string }[] = [];
    const errs: Record<string, Record<string, string>> = {};
    for (const [run, d] of Object.entries(overrides)) {
      const g = gates.find((x) => x.run === run);
      if (!g) continue;
      const s = settle(g, d, g.shape === "decision" ? d.decision : undefined);
      if (s.answer) own.push({ run, answer: s.answer, note: d.note.trim() });
      else errs[run] = s.errors;
    }
    const sharedRuns = gates.map((g) => g.run).filter((r) => !(r in overrides));
    if ((sharedRuns.length && !shared.answer) || Object.keys(errs).length) {
      setDraft((d) => ({ ...d, errors: sharedRuns.length ? shared.errors : {} }));
      setOverrides((o) => {
        const next = { ...o };
        for (const [run, e] of Object.entries(errs)) next[run] = { ...next[run], errors: e };
        return next;
      });
      return;
    }
    setBusy(decision === undefined ? "submit" : decision ? "approve" : "refuse");
    const labelOf = (a: Answer) => (gate.shape === "decision" ? word(Boolean((a as { approved?: boolean }).approved)) : gate.shape === "form" ? "Submitted" : "Verdicts recorded");
    const names: Record<string, string> = { "*": shared.answer ? labelOf(shared.answer) : "Answered" };
    for (const o of own) names[o.run] = labelOf(o.answer);
    setLabels(names);
    try {
      const out: AnswerResult[] = [];
      if (!batch) {
        out.push(await answerGate(gate.run, shared.answer!, draft.note.trim()));
      } else {
        // The shared answer goes to the batch address, which answers each run on its own and says which it skipped and why.
        if (sharedRuns.length) {
          try {
            out.push(...(await answerGates(sharedRuns, shared.answer!, draft.note.trim())).results);
          } catch (e) {
            // Refused whole (a malformed request): no run was answered.
            out.push(...sharedRuns.map((run) => refusedResult(run, e)));
          }
        }
        // A gate answered on its own goes to its own address.
        for (const o of own) {
          try {
            out.push(await answerGate(o.run, o.answer, o.note));
          } catch (e) {
            out.push(refusedResult(o.run, e));
          }
        }
      }
      setResults(out);
      if (out.some((r) => r.ok || r.state === "closed")) onAnswered();
    } catch (e) {
      // A 400 names the field it refused: mark it where it was typed.
      const marked = !batch && e instanceof DoorError ? refusalFieldErrors(gate, e) : {};
      if (Object.keys(marked).length) setDraft((d) => ({ ...d, errors: { ...d.errors, ...marked } }));
      setFailure((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const link = async () => {
    const to = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
      setLinkError("Enter their email address: only that address can use the link.");
      return;
    }
    setLinkError("");
    setMinting(true);
    try {
      setMinted(await mintLink(gate.run, to, Number(expires)));
    } catch (e) {
      setLinkError((e as Error).message);
    } finally {
      setMinting(false);
    }
  };

  const resultLine = (r: AnswerResult, label: string) =>
    r.ok
      ? `${label}. ${deliveredText(r.delivered) || `The run is ${r.state || "running"}.`}`
      : r.skipped
        ? `Not answered${r.error ? `: ${r.error}` : ""}${r.state ? ` (the run is ${r.state})` : ""}.`
        : r.state === "closed"
          ? `${label} and recorded. ${r.error}`.trim()
          : `${label}, but the run could not continue. ${r.error}`.trim();

  const wide = gate.shape !== "decision" || batch;

  // What it asks could not be read: its sentence, and no answer offered.
  if (!batch && gate.unreadable)
    return (
      <DrillModal title={`A run of ${gate.agent || "an agent"} waits`} href={href} size="md" onClose={onClose}>
        <p role="alert" data-unreadable="" className="m-0 p-4 text-[12.5px] leading-[1.55] text-err">
          {gate.unreadable}
        </p>
      </DrillModal>
    );

  return (
    <DrillModal
      title={
        <span className="flex flex-wrap items-center gap-2">
          <Status tone="warn">{batch ? `${gates.length} gates` : "gate"}</Status>
          <span className="min-w-0 break-words">{batch ? `Answer ${gates.length} gates on ${displayIn(names, gate.agent)}` : `Answer the gate on ${displayIn(names, gate.agent)}`}</span>
          <ShapeTag shape={gate.shape} />
        </span>
      }
      subtitle={!batch ? <Mono className="text-[10px] break-all text-ghost">{gate.node}</Mono> : undefined}
      href={href}
      size={wide ? "lg" : "md"}
      onClose={onClose}
    >
      <div className="flex min-h-full flex-col">
        <div className="grow">
          <p className="border-b border-line px-4 py-3 text-[11.5px] leading-[1.6] text-faint">{gate.asks || "The workflow paused here for a person."}</p>

          {/* A report gate (L8, second round): the deliverables it names, so the reviewer sees what they approve. */}
          {!batch && <ReportGateDeliverables gate={gate} />}
          {!batch && <EvidencePanel evidence={gate.evidence} />}
          {!batch && (
            <div className="border-b border-line">
              <GateMeta gate={gate} now={now} />
            </div>
          )}

          {batch && (
            <div className="border-b border-line pb-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-4 pt-2.5 pb-2">
                <span className="text-[11px] font-semibold text-dim">Sample</span>
                <span className="text-[11px] text-faint">
                  {count.sampled === count.total ? `all ${count.total} gates` : `${count.sampled} of ${count.total} gates, picked at random`}
                  {count.seen > count.sampled ? ` · ${count.seen} of ${count.total} read so far` : ""}
                </span>
                <span className="grow" />
                {count.total > SAMPLE_SIZE && (
                  <Button size="sm" variant="solid" tone="neutral" onClick={showAnother} disabled={Boolean(busy) || done}>
                    Show another
                  </Button>
                )}
              </div>
              {sample.runs.map((run) => {
                const g = gates.find((x) => x.run === run);
                if (!g) return null;
                const bare = !Object.keys(g.evidence.decided).length && !Object.keys(g.evidence.presented).length && !g.evidence.tainted_by.length && !g.evidence.trail.length && !g.deliverables.length;
                return (
                  <div key={run} className="mx-4 mb-2.5 overflow-hidden rounded-md border border-line bg-canvas">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-3 py-2">
                      <span className="flex min-w-0 grow flex-col">
                        <span className="truncate text-[12px] font-medium text-fg">{g.asks || g.node}</span>
                        <Mono className="text-[10px] break-all text-faint">{g.run} · {g.node}</Mono>
                      </span>
                      <Deadline deadline={g.deadline} now={now} />
                      {overrides[run] && <Tag tone="queue">on its own</Tag>}
                    </div>
                    <ReportGateDeliverables gate={g} />
                    <EvidencePanel evidence={g.evidence} />
                    {g.shape === "verdicts" && <p className="px-3 py-2 text-[11px] text-faint">{g.items.length} item{g.items.length === 1 ? "" : "s"} on the register to rule on.</p>}
                    {bare && g.shape !== "verdicts" && <p className="px-3 py-2 text-[11px] text-faint">No evidence for this gate.</p>}
                  </div>
                );
              })}
            </div>
          )}

          {batch && (
            <div className="border-b border-line">
              <span className="block px-4 pt-2.5 pb-1 text-[11px] font-semibold text-dim">Answering together · {count.total} gates</span>
              {gates.map((g) => {
                const o = overrides[g.run];
                return (
                  <div key={g.run} className="flex flex-col gap-2 border-t border-line px-4 py-2 first:border-t-0">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="flex min-w-0 grow flex-col">
                        <span className="truncate text-[12px] font-medium text-fg">{g.asks || g.node}</span>
                        <Mono className="text-[10px] break-all text-faint">{g.run} · {g.node}</Mono>
                      </span>
                      <Deadline deadline={g.deadline} now={now} />
                      <Checkbox
                        label="answer this one on its own"
                        checked={Boolean(o)}
                        onChange={(on) =>
                          setOverrides((prev) => {
                            const next = { ...prev };
                            if (on) next[g.run] = draftFor(g);
                            else delete next[g.run];
                            return next;
                          })
                        }
                        disabled={Boolean(busy) || done}
                      />
                    </div>
                    {o && (
                      <div className="flex flex-col gap-3 rounded-md border border-line bg-canvas p-3">
                        <EvidencePanel evidence={g.evidence} />
                        <GateAnswer gate={g} draft={o} onChange={(d) => setOverrides((prev) => ({ ...prev, [g.run]: d }))} disabled={Boolean(busy) || done} decisionPick />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <div className="flex flex-col gap-3 px-4 py-3">
            <SignerLine initials={me?.initials ?? CURRENT_USER.initials} name={by} />
            {batch && (
              <span className="text-[11px] text-faint">
                The answer below goes to {count.shared} of {count.total} gates
                {count.own ? `; ${count.own} answered on ${count.own === 1 ? "its" : "their"} own` : ""}.
              </span>
            )}
            <GateAnswer gate={gate} draft={draft} onChange={setDraft} disabled={Boolean(busy) || done} />
          </div>

          {gate.external.allowed && !batch && linksBuilt === false && (
            <div className="flex flex-col gap-1 border-t border-line px-4 py-3">
              <span className="text-[11.5px] text-faint">Links for an outside approver</span>
              <NotConnectedNote door={{ method: "POST", path: "/api/approvals/{run_id}/links" }} />
            </div>
          )}
          {gate.external.allowed && !batch && linksBuilt !== false && (
            <div className="flex flex-col gap-2 border-t border-line px-4 py-3">
              {!linking ? (
                <span className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 text-[11.5px] leading-[1.5] text-faint">May be answered from outside, by single-use link.</span>
                  <span className="grow" />
                  <Button size="sm" variant="solid" tone="neutral" permission="approve" onClick={() => setLinking(true)} disabled={done}>
                    Send to someone outside
                  </Button>
                </span>
              ) : minted ? (
                <div className="flex flex-col gap-1.5">
                  <span className="text-[11.5px] text-faint">
                    Link for <span className="font-medium text-fg">{minted.email}</span>
                    {minted.expires_at ? ` · works until ${new Date(minted.expires_at).toLocaleString()}` : ""} · single use
                  </span>
                  <span className="flex items-center gap-2">
                    <code className="min-w-0 grow rounded-sm border border-line bg-raise px-2 py-1.5 font-mono text-[11px] break-all text-fg">{minted.url}</code>
                    <Button
                      size="sm"
                      variant="solid"
                      tone="ink"
                      onClick={() => {
                        navigator.clipboard?.writeText(minted.url).then(() => {
                          setCopied(true);
                          setTimeout(() => setCopied(false), 1400);
                        });
                      }}
                    >
                      {copied ? "Copied" : "Copy link"}
                    </Button>
                  </span>
                  <span className="text-[10.5px] leading-[1.5] text-ghost">Shown only once; copy it and send it yourself.</span>
                </div>
              ) : (
                <div className="flex flex-wrap items-end gap-2">
                  <div className="min-w-0 grow basis-[220px]">
                    <Field
                      label="Their email address"
                      error={linkError || undefined}
                      hint={linkError ? undefined : "Only this address can use the link, for this gate only."}
                    >
                      <Input type="email" value={email} onChange={setEmail} placeholder="name@example.com" disabled={minting} />
                    </Field>
                  </div>
                  <div className="w-36">
                    <Field label="Works for">
                      <Pick
                        value={expires}
                        onChange={setExpires}
                        options={[
                          { value: "60", label: "1 hour" },
                          { value: String(24 * 60), label: "24 hours" },
                          { value: String(3 * 24 * 60), label: "3 days" },
                          { value: String(7 * 24 * 60), label: "7 days" },
                        ]}
                        disabled={minting}
                        aria-label="How long the link works"
                      />
                    </Field>
                  </div>
                  <Button size="sm" variant="solid" tone="ink" permission="approve" loading={minting} onClick={link}>
                    Create link
                  </Button>
                  <Button size="sm" variant="solid" tone="neutral" onClick={() => setLinking(false)} disabled={minting}>
                    Cancel
                  </Button>
                </div>
              )}
            </div>
          )}

          {failure && <p className="px-4 pb-3 text-[11.5px] leading-[1.55] text-err">{failure}</p>}
          {results && (
            <div className="flex flex-col gap-1 px-4 pb-3">
              {results.map((r, i) => (
                <p key={`${r.run}-${i}`} className={`text-[11.5px] leading-[1.55] ${r.ok || r.state === "closed" ? "text-ok" : "text-err"}`}>
                  {batch && <Mono className="mr-1.5 text-[10px]">{r.run}</Mono>}
                  {resultLine(r, labels[r.run] ?? labels["*"] ?? "Answered")}
                </p>
              ))}
            </div>
          )}
        </div>

        {/* The answer's buttons stay in view at the foot of the scrolling body. */}
        <div className="sticky bottom-0 flex shrink-0 flex-wrap items-center gap-2 border-t border-line bg-surface px-4 py-3">
          {gate.shape === "decision" && batch && count.shared === 0 ? (
            <Button size="sm" variant="solid" tone="ink" permission="approve" loading={busy === "submit"} disabled={Boolean(busy) || done || !access.ok} onClick={() => submit()}>
              Send the {count.own} answers given on their own
            </Button>
          ) : gate.shape === "decision" ? (
            <>
              <Button size="sm" variant="solid" tone="ink" permission="approve" loading={busy === "approve"} disabled={Boolean(busy) || done || !access.ok} onClick={() => submit(true)}>
                {batch ? `Approve ${count.shared}` : "Approve"}
              </Button>
              <Button size="sm" variant="solid" tone="err" permission="approve" loading={busy === "refuse"} disabled={Boolean(busy) || done || !access.ok} onClick={() => submit(false)}>
                {batch ? `Refuse ${count.shared}` : "Refuse"}
              </Button>
              {batch && count.own > 0 && <span className="text-[11px] text-faint">and {count.own} on their own</span>}
            </>
          ) : (
            <>
              <Button size="sm" variant="solid" tone="ink" permission="approve" loading={busy === "submit"} disabled={Boolean(busy) || done || !access.ok} onClick={() => submit()}>
                {gate.shape === "form" ? (batch ? `Submit ${gates.length} answers` : "Submit answer") : batch ? `Record verdicts on ${gates.length} gates` : "Record verdicts"}
              </Button>
              {!batch && (
                <Button size="sm" variant="solid" tone="err" permission="approve" loading={busy === "refuse"} disabled={Boolean(busy) || done || !access.ok || (!declaresNote(gate) && !draft.note.trim())} onClick={() => submit(undefined, true)}>
                  Refuse
                </Button>
              )}
            </>
          )}
          {access.lines.length > 0 && (
            <span className={`flex min-w-0 flex-col text-[11px] leading-[1.4] ${access.tone === "err" ? "text-err" : access.tone === "warn" ? "text-warn" : "text-dim"}`}>
              {access.lines.map((l) => (
                <span key={l}>{l}</span>
              ))}
            </span>
          )}
          {draft.errors.decision && <span className="text-[11px] text-err">{draft.errors.decision}</span>}
        </div>
      </div>
    </DrillModal>
  );
}

/**
 * The answer's inputs for one gate, by shape. A decision is two buttons in
 * the footer, or a pick when it is one gate's own answer inside a batch
 * (`decisionPick`); a form is its fields; verdicts are the table. Every
 * shape takes a note.
 */
function GateAnswer({ gate, draft, onChange, disabled, decisionPick = false }: { gate: Gate; draft: Draft; onChange: (d: Draft) => void; disabled: boolean; decisionPick?: boolean }) {
  return (
    <div className="flex flex-col gap-3">
      {gate.shape === "form" && (
        <GateFields fields={gate.fields} state={draft.form} errors={draft.errors} onChange={(name, v) => onChange({ ...draft, form: { ...draft.form, [name]: v }, errors: { ...draft.errors, [name]: "" } })} disabled={disabled} />
      )}
      {gate.shape === "verdicts" && (
        <VerdictTable items={gate.items} verdicts={gate.verdicts} transitions={gate.transitions} chosen={draft.chosen} errors={draft.errors} onChange={(chosen) => onChange({ ...draft, chosen, errors: {} })} disabled={disabled} />
      )}
      {gate.shape === "decision" && decisionPick && <OwnDecision draft={draft} onChange={onChange} disabled={disabled} />}
      {/* A form with its own note field takes the note there: a second box would overwrite it. */}
      {!declaresNote(gate) && (
        <Field label={gate.shape === "decision" ? "Reason" : "Note"} hint="Optional; recorded with the answer.">
          <Textarea rows={2} value={draft.note} onChange={(v) => onChange({ ...draft, note: v })} placeholder={gate.shape === "decision" ? "Why this decision stands, or why it is overridden." : "Anything the record should carry beside the answer."} disabled={disabled} />
        </Field>
      )}
    </div>
  );
}

/** Inside a batch, a gate answered on its own picks its decision here; the footer's buttons answer the rest. */
function OwnDecision({ draft, onChange, disabled }: { draft: Draft; onChange: (d: Draft) => void; disabled: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-[12.5px] font-medium text-mist">Decision</span>
      <div className="w-40">
        <Pick
          value={draft.decision === true ? "approve" : draft.decision === false ? "refuse" : ""}
          onChange={(v) => onChange({ ...draft, decision: v === "approve" ? true : v === "refuse" ? false : undefined, errors: {} })}
          options={[{ value: "", label: "choose…" }, { value: "approve", label: "approve" }, { value: "refuse", label: "refuse" }]}
          disabled={disabled}
          aria-label="Decision for this gate"
        />
      </div>
      {draft.errors.decision && <span className="text-[11px] text-err">{draft.errors.decision}</span>}
      <Tag tone="queue">on its own</Tag>
    </div>
  );
}
