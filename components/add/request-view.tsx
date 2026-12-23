"use client";

import { toolChangeRows } from "@/lib/tool-changes";
import { useEffect, useState, type ReactNode } from "react";
import { DrillModal } from "../drill";
import { Button, ButtonLink, Chip, TextField, type ChipTone } from "../kit/primitives";
import { Bone } from "../kit/primitives";
import { Part, ReviewRows } from "../pick/wizard";
import { useSession } from "@/lib/use-session";
import { ModeChoice } from "../apps/rule-mode";
import { connectHref } from "../connect/home";
import { AUTONOMY_SHORT } from "../onboard/defaults";
import { MODE_LABEL } from "@/lib/api/security-ui";
import { absoluteTime } from "../kit/meta";
import { answerRequest, readRequest, refusalOf, withdrawRequest, type AddRequest, type RequestState, type RuleModeId } from "@/lib/api/add-requests";
import { GATE_WORDS, nameOfRequest, OWNER_APPROVED, OWNER_APPROVES, OWNER_SHUT_OUT, approversLine } from "./flow";

/**
 * A request to add an app or agent: what it asks for, in words, and one answer that approves all of it. Opened from Apps and
 * agents and from Approvals; read afresh each time, and the answer names the version that was read.
 */

export const STATE_CHIP: Record<RequestState, { tone: ChipTone; word: string }> = {
  waiting: { tone: "warn", word: "Waiting for approval" },
  approved: { tone: "ok", word: "Approved" },
  refused: { tone: "err", word: "Refused" },
  withdrawn: { tone: "neutral", word: "Withdrawn" },
};

const who = (p: { name: string; email: string }): string => (p.name && p.email && p.name !== p.email ? `${p.name} (${p.email})` : p.name || p.email || "could not be read");
const sentence = (t: string): string => (t ? t[0].toUpperCase() + t.slice(1) : t);
/** The models, the one it uses by default first, and what stands in when that fails. */
export function modelWords(r: AddRequest): string {
  const { models, default_model: first, fallbacks } = r.shows;
  if (!models.length) return "Any model offered";
  const names = first && models.includes(first) ? [first, ...models.filter((m) => m !== first)] : models;
  return `${names.join(", ")}${fallbacks.length ? `. If the first fails: ${fallbacks.join(", ")}` : ""}`;
}

/** What one approval covers. */
export function coversLine(r: AddRequest): string {
  if (r.kind === "webapp") return "One approval covers the app, its sign-in, its team and the access below.";
  const what = nameOfRequest(r);
  if (r.shows.approves_use_case === "") return `One approval covers the ${what} and its team. Its use case is approved already.`;
  return `One approval covers the ${what}, its use case and its team.`;
}

/** From which risk on a person approves first, and the use case's own named steps. */
export function gateWords(r: AddRequest): string {
  const held = [r.shows.gate_at, ...r.shows.gates.map((g) => g.at_or_above)].filter(Boolean);
  const lowest = Object.keys(GATE_WORDS).find((k) => k && held.includes(k)) ?? "";
  const named = (r.shows.use_case?.gates ?? []).map((g) => g.name).filter(Boolean);
  return [sentence(GATE_WORDS[lowest]), ...(named.length ? [`Steps: ${named.join(", ")}`] : [])].join(". ");
}
const num = (v: unknown): number | null => (typeof v === "number" && v > 0 ? v : null);

/** The limits a request asks for, the daily one first. */
export function limitsWords(r: AddRequest): string {
  const l = r.shows.limits;
  const day = r.shows.daily_limit;
  const parts = [
    day ? `$${day.amount_usd.toLocaleString("en-GB")} a day${day.default ? ", filled in by default" : ""}` : "No daily limit",
    num(l.requests_per_minute) && `${num(l.requests_per_minute)!.toLocaleString("en-GB")} requests a minute`,
    num(l.tokens_per_day) && `${num(l.tokens_per_day)!.toLocaleString("en-GB")} tokens a day`,
  ].filter(Boolean);
  return parts.join(", ");
}

/** The owner answered it themselves, so the role it names was not given to them. */
const approvedByOwner = (r: AddRequest): boolean => {
  const [by, owner] = [r.decided_by?.email.toLowerCase(), r.shows.owner_gets?.owner.email.toLowerCase()];
  return r.state === "approved" && Boolean(by) && by === owner;
};

/** Everything a person needs to see before they approve, one line each. */
export function requestRows(r: AddRequest, own = false): [string, ReactNode][] {
  const s = r.shows;
  const what = nameOfRequest(r);
  const head: [string, ReactNode][] = [
    ["What it is", `${what[0].toUpperCase()}${what.slice(1)}`],
    ...(r.listed ? [["For the listed use case", r.listed.name] as [string, ReactNode]] : []),
    ["Owner", who(r.owner)],
    ["Team", r.team.map((p) => p.name || p.email).join(", ") || "Nobody"],
  ];
  const tail: [string, ReactNode][] = [...(r.note ? [["Note", r.note] as [string, ReactNode]] : []), ["Asked by", `${who(r.asked_by)}${r.asked_at ? `, ${absoluteTime(r.asked_at)}` : ""}`]];
  // What it asks for could not be read: only what is known of it, and nothing filled in.
  if (r.unreadable) return [...head, ...tail];
  if (r.kind === "webapp")
    return [
      ...head,
      ...(s.owner_gets ? [["Owner's access", own ? OWNER_APPROVES : s.owner_gets.role && approvedByOwner(r) ? OWNER_APPROVED : s.owner_gets.role ? `${s.roles.find((x) => x.name === s.owner_gets?.role)?.label ?? s.owner_gets.role}, ${s.owner_gets.where.toLowerCase() || "everywhere"}` : <span key="o" style={{ color: "var(--ar-warn)" }}>{OWNER_SHUT_OUT}</span>] as [string, ReactNode]] : []),
      ["Who else gets access", s.access.length ? <Lines key="a" lines={s.access.map((a) => `${who(a)}: ${s.roles.find((x) => x.name === a.role)?.label ?? a.role}, ${a.where.join(", ") || "place not said"}`)} /> : "Nobody yet"],
      ["Roles", s.roles.map((x) => x.label).join(", ") || "None"],
      ["People sign in at", s.sign_in ? <Lines key="s" lines={s.sign_in.redirect_uris} /> : "No sign-in"],
      ...(s.sign_in?.post_logout_redirect_uris.length ? [["After signing out", <Lines key="o" lines={s.sign_in.post_logout_redirect_uris} />] as [string, ReactNode]] : []),
      ...(s.sign_in?.backchannel_logout_uri ? [["Sign-out notices", s.sign_in.backchannel_logout_uri] as [string, ReactNode]] : []),
      ...(s.sign_in?.home_url ? [["Home page", s.sign_in.home_url] as [string, ReactNode]] : []),
      ...tail,
    ];
  return [
    ...head,
    ["Models", modelWords(r)],
    ["Limits", limitsWords(r)],
    ["Rules asked for", s.screening_mode ? MODE_LABEL[s.screening_mode] : "Not said"],
    ["Tools", <Lines key="t" lines={[s.tools.length ? s.tools.map((t) => (t.risk ? `${t.name} (${t.risk})` : t.name)).join(", ") : "None"]} warn={s.cannot} />],
    ...toolChangeRows(s.tool_changes ?? null).filter((x) => x.k !== "Its tools now").map((x) => [x.k, <Lines key="c" lines={x.warn ? [] : x.lines} warn={x.warn ? x.lines.join(" ") : ""} />] as [string, ReactNode]),
    ["Approval steps", gateWords(r)],
    ...(s.subagents.length ? [["Agents inside", s.subagents.map((x) => x.title || x.name).join(", ")] as [string, ReactNode]] : []),
    ...(s.use_case ? [["Use case", `${s.use_case.name}. ${AUTONOMY_SHORT[s.use_case.autonomy] ?? "How much it may do alone is not set"}.`] as [string, ReactNode]] : []),
    ["Most sensitive data", s.data_class || "Not said"],
    ...tail,
  ];
}

function Lines({ lines, warn = "" }: { lines: string[]; warn?: string }) {
  return (
    <span style={{ display: "flex", flexDirection: "column" }}>
      {lines.map((l) => (
        <span key={l}>{l}</span>
      ))}
      {warn && <span style={{ color: "var(--ar-warn)" }}>{warn}</span>}
    </span>
  );
}

/** What its team does next, once it has a Connect page. A web app's secret is shown there and nowhere else. */
export function nextLine(r: AddRequest): string {
  if (r.state !== "approved") return "Its team can get its key and test the connection now. Calls start when it's approved.";
  return r.kind === "webapp" && obj(obj(r.sent.webapp).client).kind !== "public" ? "Next: its team opens its Connect page and sees its secret there, once." : "Next: its team connects it.";
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

const amountProblem = (typed: string): string => (Number(typed.trim()) > 0 && Number.isFinite(Number(typed.trim())) ? "" : "The daily limit is a number above 0.");

/** Read one request and show it, with the answers this person may give. */
export function RequestDialog({ id, onClose, onEdit, onChanged }: { id: string; onClose: () => void; /** Open it in the form; absent where it cannot be edited from. */ onEdit?: (r: AddRequest) => void; /** Something about it changed: the list behind is read again. */ onChanged: () => void }) {
  const [got, setGot] = useState<{ r: AddRequest | null; error: string }>({ r: null, error: "" });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    readRequest(id).then(
      (r) => live && setGot({ r, error: "" }),
      (e: unknown) => live && setGot({ r: null, error: refusalOf(e).error }),
    );
    return () => {
      live = false;
    };
  }, [id, tick]);
  if (!got.r)
    return (
      <DrillModal title="Request" size="md" onClose={onClose}>
        <div style={{ padding: "16px 22px 20px", display: "flex", flexDirection: "column", gap: 10, fontSize: 13 }}>
          {got.error ? (
            <>
              <p role="alert" style={{ margin: 0, color: "var(--ar-err)" }}>
                The request could not be read. {got.error}
              </p>
              <span>
                <Button h={32} onClick={() => setTick((t) => t + 1)}>
                  Try again
                </Button>
              </span>
            </>
          ) : (
            <div role="status" aria-label="Reading the request">
              <Bone size={13} lineHeight={1.6} width="60%" />
              <Bone size={13} lineHeight={1.6} width="44%" delay={1} />
            </div>
          )}
        </div>
      </DrillModal>
    );
  return (
    <RequestView
      key={got.r.digest + got.r.state}
      r={got.r}
      onClose={onClose}
      onEdit={onEdit}
      onAgain={() => setTick((t) => t + 1)}
      onNow={(r) => {
        setGot({ r, error: "" });
        onChanged();
      }}
    />
  );
}

/** Whether the reader owns this app and is the one approving it, by the service's own answer: their click gives them no role. */
export const ownApproval = (r: AddRequest, me: { userId?: string | null; email: string } | null): boolean => {
  const owner = r.shows.owner_gets?.owner;
  return Boolean(me && owner && r.state === "waiting" && r.you.can_approve && r.shows.owner_gets?.role && (me.userId ? owner.user_id === me.userId : owner.email && owner.email.toLowerCase() === me.email.toLowerCase()));
};

/** The request as read, drawn; what was answered comes back through `onNow`. */
export function RequestView({ r, onClose, onEdit, onAgain, onNow }: { r: AddRequest; onClose: () => void; onEdit?: (r: AddRequest) => void; onAgain: () => void; onNow: (r: AddRequest) => void }) {
  const waiting = r.state === "waiting";
  const agent = r.kind !== "webapp";
  const answers = waiting && r.you.can_approve && !r.unreadable;
  const { session } = useSession();
  const own = ownApproval(r, session);
  const [picked, setMode] = useState<RuleModeId | "">("");
  // Asked for as a security testing tool: the service starts those in Monitor and alert, so nothing else is offered.
  const testing = r.kind === "agent" && r.shows.screening_mode === "monitor";
  const mode = testing ? "monitor" : picked;
  const [typed, setTyped] = useState<string | null>(null);
  const [refusing, setRefusing] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState<{ text: string; changed: boolean } | null>(null);
  const day = agent ? r.shows.daily_limit : null;
  const amount = typed ?? (day ? String(day.amount_usd) : "");
  const off = r.in_the_way.length ? "It cannot be approved as it stands." : agent && !mode ? "Choose Monitor and alert or Enforce first." : day && amountProblem(amount) ? amountProblem(amount) : "";
  const act = async (what: string, go: () => Promise<AddRequest>) => {
    setBusy(what);
    setError(null);
    try {
      onNow(await go());
    } catch (e) {
      const p = refusalOf(e);
      setError({ text: p.error, changed: /read it again/i.test(p.error) });
      setBusy("");
    }
  };
  const approve = () => act("approve", () => answerRequest(r.id, { decision: "approve", digest: r.digest, ...(agent && mode ? { screening_mode: mode } : {}), ...(day && Number(amount) !== day.amount_usd ? { cost_per_day_usd: Number(amount) } : {}) }));
  const refuse = () => act("refuse", () => answerRequest(r.id, { decision: "reject", digest: r.digest, reason: reason.trim() }));
  const chip = STATE_CHIP[r.state];
  // The form would open empty, and sending it would replace what is stored.
  const edits = Boolean(onEdit) && !r.unreadable && r.you.can_edit && (r.kind === "agent" || r.kind === "webapp");
  return (
    <DrillModal
      title={r.name}
      subtitle={answers ? coversLine(r) : undefined}
      actions={<Chip tone={chip.tone}>{chip.word}</Chip>}
      size="lg"
      onClose={() => !busy && onClose()}
      foot={(edits || answers || (waiting && r.you.can_withdraw)) && (
        <>
          {edits && !refusing && (
            <Button h={32} disabled={Boolean(busy)} onClick={() => onEdit?.(r)} style={{ marginRight: "auto" }}>
              {waiting ? "Edit" : "Edit and send again"}
            </Button>
          )}
          {waiting && r.you.can_withdraw && !refusing && (
            <Button h={32} disabled={Boolean(busy)} onClick={() => void act("withdraw", () => withdrawRequest(r.id))}>
              {busy === "withdraw" ? "Withdrawing…" : "Withdraw"}
            </Button>
          )}
          {answers && refusing && (
            <>
              <Button h={32} disabled={Boolean(busy)} onClick={() => setRefusing(false)}>
                Back
              </Button>
              <Button h={32} variant="danger" disabled={Boolean(busy) || !reason.trim()} title={reason.trim() ? undefined : "Say why first."} onClick={() => void refuse()}>
                {busy === "refuse" ? "Refusing…" : "Refuse"}
              </Button>
            </>
          )}
          {answers && !refusing && (
            <>
              <Button h={32} disabled={Boolean(busy)} onClick={() => setRefusing(true)}>
                Refuse
              </Button>
              <Button h={32} variant={off ? "disabled" : "primary"} disabled={Boolean(busy) || Boolean(off)} title={off || undefined} onClick={() => void approve()} data-approve="">
                {busy === "approve" ? "Approving…" : "Approve"}
              </Button>
            </>
          )}
        </>
      )}
    >
      <div data-request={r.id} style={{ padding: "16px 22px 20px", display: "flex", flexDirection: "column", gap: 16 }}>
        {r.unreadable && <p role="alert" data-unreadable="" style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5, color: "var(--ar-err)" }}>{r.unreadable}</p>}
        <ReviewRows rows={requestRows(r, own)} />
        {waiting && r.in_the_way.length > 0 && (
          <div role="alert" style={{ padding: "10px 12px", border: "1px solid var(--ar-warn-line)", background: "var(--ar-warn-bg)", borderRadius: 6, fontSize: 12.5, lineHeight: 1.5, color: "var(--ar-text)" }}>
            {r.in_the_way.map((t) => (
              <p key={t} style={{ margin: 0 }}>
                {t}
              </p>
            ))}
          </div>
        )}
        {r.state === "refused" && r.reason && <Line>Refused{r.decided_by ? ` by ${r.decided_by.name || r.decided_by.email}` : ""}: {r.reason}</Line>}
        {r.state === "approved" && r.decided_by && <Line>Approved by {r.decided_by.name || r.decided_by.email}{r.decided_at ? `, ${absoluteTime(r.decided_at)}` : ""}.</Line>}
        {r.connect_ref && (waiting || r.state === "approved") && (
          <div data-next="" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
            {!r.unreadable && <Line>{nextLine(r)}</Line>}
            <ButtonLink h={32} variant={waiting ? "secondary" : "primary"} href={connectHref(r.connect_ref)}>
              Open its Connect page
            </ButtonLink>
          </div>
        )}
        {waiting && !answers && !r.unreadable && <Line>{[r.you.why_not, approversLine(r.can_approve)].filter(Boolean).join(" ")}</Line>}
        {answers && !refusing && testing && <Line>It is a security testing tool, so it starts in Monitor and alert. You can change that on its page later.</Line>}
        {answers && !refusing && agent && !testing && <ModeChoice app={r.connect_ref} value={mode} onChange={setMode} asked={r.shows.screening_mode} />}
        {answers && !refusing && day && (
          <Part label="Daily limit in dollars" hint={`${day.default ? "Filled in by default. " : ""}You can change it. Saros alerts at 80%.`}>
            <TextField value={amount} onChange={(e) => setTyped(e.target.value)} h={34} inputMode="decimal" aria-label="Daily limit in dollars" aria-invalid={Boolean(amountProblem(amount)) || undefined} style={{ maxWidth: 160 }} />
          </Part>
        )}
        {answers && !refusing && off && <Line>{off}</Line>}
        {refusing && (
          <Part label="Why" hint="The people who asked read this.">
            <TextField value={reason} onChange={(e) => setReason(e.target.value)} h={34} aria-label="Why" autoFocus />
          </Part>
        )}
        {error && (
          <div role="alert" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, fontSize: 12.5, color: "var(--ar-err)" }}>
            <span>{error.text}</span>
            {error.changed && (
              <Button h={28} onClick={onAgain}>
                Read it again
              </Button>
            )}
          </div>
        )}
      </div>
    </DrillModal>
  );
}

const Line = ({ children }: { children: ReactNode }) => <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5, color: "var(--ar-text2)" }}>{children}</p>;
