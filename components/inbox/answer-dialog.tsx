"use client";

import { RUNS_HIDDEN } from "@/lib/runs-hidden";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button, Mono, Status, Tag } from "../ui";
import { Banner } from "../overlays";
import { DrillModal } from "../drill";
import { Field, Input, Textarea } from "../forms";
import { GateFields, VerdictTable } from "../gate-form";
import { gateOf } from "@/lib/api/l5";
import { emptyForm, validateForm, validateVerdicts, type FormState } from "@/lib/gates";
import { DailyLimitField } from "./daily-limit";
import { dailyLimitOf, dailyLimitProblem, dailyLimitSent } from "@/lib/daily-limit";
import { DecideDialog, measureLabel, usedLine } from "../budget-holds-parts";
import { answerBatch, answerItem, changeLine, isWorkload, onlyRefusable, forwardItem, forwards, platformUsersOf, refusalExtras, requestChanges, simulatable, simulateChange, simulationLine, usersSearchPath, type BatchRow, type Outcome, type PlatformUser, type SimulationRead } from "@/lib/api/approvals-ui";
import { useResource } from "../shell/resource";
import type { BudgetHold, BudgetHoldDecision } from "@/lib/api/pending";
import { stamp } from "@/lib/when";
import { SignInFacts } from "./sign-in-facts";
import { answerable, answersAsOverride, barred, batchRejectable, credentialsWaiting, DIGEST_BOUND, gateName, itemKey, kindLabel, keepsNote, digestOf, nobodyReason, pageHref, peopleOf, personLabel, personOf, pinnedToolsOf, refusalReason, stageLabel, toolBindingOf, toolPrefill, type InboxItem } from "./model";
import { riskApprovalBody, type RiskDecision } from "@/lib/mcp-registry";
import { shownText } from "@/lib/gates";
import { ToolRisks } from "./tool-risks";
import { ModeChoice } from "../apps/rule-mode";
import { approveOff, askedMode } from "@/lib/rule-mode";
import { sentForApprovalOf, type ScreeningMode } from "@/lib/api/security-ui";
import { ChangeFacts, ClientFacts, RuleFacts } from "./request-facts";
import { ToolChangeFacts } from "../tool-changes";
import { toolChangesOf } from "@/lib/tool-changes";

/**
 * The inbox's answer dialogs, each a modal over the page: one governance item (approve, refuse where its surface
 * takes a refusal, ask for changes where the service takes that), an application gate that asks for a form or
 * verdicts, one budget hold of a run (continue under a higher ceiling, or stop) or of a workload (raise its limit for
 * a while, or keep it), and several items answered together. Run gates use the gate dialog every other page uses
 * (components/approve.tsx). Each dialog shows the service's refusal as it was sent.
 */

/** Who asked and when, as the subtitle line. */
function askedLine(i: InboxItem): string {
  const who = personLabel(i.asked_by);
  const when = i.asked_at ? stamp(i.asked_at) : "";
  return [kindLabel(i.kind), who && `asked by ${who}`, when].filter(Boolean).join(" · ");
}

/**
 * Whether you may answer, as the service says, in one short line; when nobody can (the two-admin dead end), a second
 * line keeps your own reason, so the run's starter still reads that they started it. Long reasons are clamped, whole
 * on hover; the dialog adds why nobody can.
 */
export function Eligibility({ item: i }: { item: InboxItem }) {
  const clamp = "line-clamp-2 text-[11.5px] leading-[1.45]";
  const a = answerable(i);
  if (a.tone === "ok")
    return (
      <span className="flex flex-wrap items-center gap-1.5">
        <Status tone="ok">{a.head}</Status>
        {answersAsOverride(i) && <Tag tone="warn">Your answer is recorded as a platform-admin override</Tag>}
      </span>
    );
  if (a.tone === "err" || i.only_refuse)
    return (
      <span className="flex flex-col gap-0.5">
        <span className={`text-[11.5px] leading-[1.45] font-medium ${a.tone === "err" ? "text-err" : "text-warn"}`} title={nobodyReason(i.nobody_why) || undefined}>
          {a.head}
        </span>
        {a.own && (
          <span className={`${clamp} text-warn`} title={a.own}>
            {a.own}
          </span>
        )}
      </span>
    );
  return (
    <span className={`${clamp} ${a.tone === "warn" ? "text-warn" : "text-dim"}`} title={a.head}>
      {a.head}
    </span>
  );
}

/** Why nobody can answer, in every dialog (the row says just that nobody can). */
export function NobodyWhy({ item: i }: { item: InboxItem }) {
  const why = nobodyReason(i.nobody_why);
  if (i.nobody_can_answer !== true || i.only_refuse || !why) return null;
  return (
    <Fact k="Why nobody can">
      <span className="line-clamp-3" title={why}>
        {why}
      </span>
    </Fact>
  );
}

/** The permission an answer needs, as a quiet line. */
export function Needs({ permission }: { permission: string }) {
  // Worded as every disabled button's title words it (Needs the "configure" permission), so it does not read as a verb.
  return <span className="text-[10.5px] text-faint">Needs the &quot;{permission}&quot; permission</span>;
}

function Fact({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[140px_1fr] gap-3 border-b border-line py-1.5 text-[12px] last:border-b-0 max-sm:grid-cols-1 max-sm:gap-0.5">
      <span className="text-faint">{k}</span>
      <span className="min-w-0 break-words text-fg">{children}</span>
    </div>
  );
}

const list = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => (typeof x === "string" ? x : typeof x === "object" && x && "name" in x ? String((x as { name: unknown }).name) : shownText(x))) : []);
/** A value in words: a person by name, a withheld field as withheld, anything else as sent; never "[object Object]". */
/** A held change's values without the client secret's hash (the Add an app wizard keeps it in the request, never shows it). */
const withoutSecrets = (v: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(v).filter(([k]) => k !== "secret_hash").map(([k, x]) => [k, stripped(x)]));
const stripped = (x: unknown): unknown =>
  Array.isArray(x) ? x.map(stripped) : x && typeof x === "object" ? withoutSecrets(x as Record<string, unknown>) : x;

/** The words for each change an access workbook makes (authz/workbook.py `changes`). */
const WORKBOOK_OPS: Record<string, string> = {
  scope_type: "Scope types", scope_value: "Scope values", app: "Apps", action: "Actions", role: "Roles", person: "People", grant: "Grants",
  oidc: "OIDC sign-in clients", saml: "SAML sign-in apps", move: "Moves", retire: "Retirements", not_applied: "Not applied",
};
const SHOWN_GRANTS = 40;

/** An access workbook held for approval: how many of each change, and every grant as who, role and where. */
function WorkbookFacts({ changes }: { changes: Record<string, unknown>[] }) {
  const counts = new Map<string, number>();
  for (const c of changes) counts.set(String(c.op), (counts.get(String(c.op)) ?? 0) + 1);
  const grants = changes.filter((c) => c.op === "grant");
  return (
    <>
      <Fact k="Rows">{[...counts].map(([op, n]) => `${n} ${(WORKBOOK_OPS[op] ?? op).toLowerCase()}`).join(" · ")}</Fact>
      {grants.length > 0 && (
        <Fact k="Grants">
          <span className="flex flex-col">
            {grants.slice(0, SHOWN_GRANTS).map((g, i) => {
              const where = Array.isArray(g.scopes) && g.scopes.length ? (g.scopes as string[]).join(", ") : "everywhere";
              return (
                <span key={i}>
                  {text(g.label) || <Mono className="text-[11px]">{text(g.oid)}</Mono>} · {text(g.app)}:{text(g.role)} · {where}
                </span>
              );
            })}
            {grants.length > SHOWN_GRANTS && <span className="text-faint">and {grants.length - SHOWN_GRANTS} more</span>}
          </span>
        </Fact>
      )}
    </>
  );
}

const text = (v: unknown): string => {
  if (v && typeof v === "object" && !Array.isArray(v) && ("name" in v || "email" in v || "sub" in v) && !("withheld" in v)) return personLabel(personOf(v)) || shownText(v);
  return shownText(v);
};

/**
 * One fact, only when the item carries it: a value the service did not send is left out, never shown as "none".
 * An empty list the service did send is a fact ("none").
 */
function F({ d, k, label, children }: { d: Record<string, unknown>; k: string; label: string; children?: ReactNode }) {
  const v = d[k];
  if (v === undefined || v === null || v === "") return null;
  return <Fact k={label}>{children ?? (Array.isArray(v) ? list(v).join(", ") || "none" : text(v))}</Fact>;
}

/** Evidence a workload sent with its request: its top-level keys and values, compact. */
function EvidenceFacts({ evidence, label = "Evidence" }: { evidence: Record<string, unknown>; label?: string }) {
  const keys = Object.keys(evidence);
  if (!keys.length) return null;
  return (
    <Fact k={label}>
      <span className="flex flex-col gap-0.5">
        {keys.slice(0, 12).map((k) => (
          <span key={k}>
            <span className="text-dim">{k}</span> <Mono className="text-[11px] break-all">{Array.isArray(evidence[k]) ? list(evidence[k]).join(", ") : shownText(evidence[k])}</Mono>
          </span>
        ))}
        {keys.length > 12 && <span className="text-faint">and {keys.length - 12} more in the request</span>}
      </span>
    </Fact>
  );
}

/** How an attached agent reaches Saros (its attachment's `mode`). */
const CONNECTS: Record<string, string> = { sdk: "SDK", a2a: "Gateway and broker" };

/**
 * An agent's or application's approval: the digest it binds to and what that policy lets it do (mode, tools, gates),
 * as the attached-agents row showed beside its Approve. Each line only when the item carries it.
 */
function WorkloadFacts({ d, mode }: { d: Record<string, unknown>; mode?: ScreeningMode | "" }) {
  const mono = (k: string) => <Mono className="text-[11px] break-all">{text(d[k])}</Mono>;
  // Why the service would refuse its approval now: its use case's acceptance, tier or gates (ceremony.approval_refusal).
  const held = d.release_hold && typeof d.release_hold === "object" ? text((d.release_hold as Record<string, unknown>).error) : "";
  return (
    <>
      {held && (
        <Fact k="Cannot be approved yet">
          <span className="text-warn">{held}</span>
        </Fact>
      )}
      <F d={d} k="workload_kind" label="Kind" />
      <F d={d} k="digest" label="Policy digest">
        {mono("digest")}
      </F>
      <F d={d} k="approved_digest" label="Approved before">
        {mono("approved_digest")}
      </F>
      <F d={d} k="mode" label="Connects through">
        {CONNECTS[text(d.mode)] ?? text(d.mode)}
      </F>
      <F d={d} k="grants" label="Tools granted" />
      <ToolChangeFacts changes={toolChangesOf(d.tool_changes)} />
      <RuleFacts kind={text(d.workload_kind)} policy={d.policy} spendBelow={dailyLimitOf(d.daily_limit) !== null} mode={mode} />
      <F d={d} k="gates" label="Gates">
        {Array.isArray(d.gates) && d.gates.length ? <span className="flex flex-col gap-0.5">{list(d.gates).map((g) => <span key={g}>{g}</span>)}</span> : "none"}
      </F>
      <F d={d} k="class" label="Class" />
      <F d={d} k="autonomy" label="Autonomy" />
      <F d={d} k="framework" label="Framework" />
      <F d={d} k="owner" label="Owner" />
      <F d={d.owner && typeof d.owner === "object" ? (d.owner as Record<string, unknown>) : d} k="team" label="Team" />
      <F d={d} k="proposed_by" label="Proposed by" />
    </>
  );
}

/** An application gate's stage, recipients and the person it was raised for (contracts/16 section 7; RW-01). */
function RequestFacts({ d }: { d: Record<string, unknown> }) {
  const stage = stageLabel(d);
  const recipients = peopleOf(d.recipients);
  const forWhom = peopleOf(d.requested_for);
  const named = gateName(d);
  return (
    <>
      {named && <Fact k="Registered gate">{named}</Fact>}
      {stage && <Fact k="Stage">{stage}</Fact>}
      {d.stage === "output" && <Fact k="Recipients">{recipients.length ? recipients.join(", ") : "none named"}</Fact>}
      {forWhom.length > 0 ? <Fact k="Raised for">{forWhom.join(", ")}, who may not approve it</Fact> : d.runs_hidden === true && <Fact k="Raised for">{RUNS_HIDDEN}</Fact>}
    </>
  );
}

/**
 * How an SSO app change names its protocol and its operation (RW-101). SAML: `put` and `retire` (sso/saml/registry.py
 * `_ask`). OpenID Connect: `create`, `patch` and `reach` (sso/clients.py `_propose`, from `create`, `patch` and `ask_reach`).
 */
const SSO_PROTOCOL: Record<string, string> = { oidc: "OpenID Connect", saml: "SAML 2.0" };
const SSO_OP: Record<string, string> = {
  put: "Set up or change its sign-in",
  retire: "Retire its sign-in",
  create: "Register a new sign-in client",
  patch: "Change the client's addresses or keys",
  reach: "Allow contacting the client at a private address",
};

/** What is being approved, per kind, from the item's detail. */
export function Facts({ item: i, mode }: { item: InboxItem; /** The mode picked beside Approve, "" before one is; absent where none is picked. */ mode?: ScreeningMode | "" }) {
  const d = i.detail;
  // Access an access request is about that came to its planned end while the request waited, in the service's words, above the rest.
  if (i.kind === "grant" && text(d.earlier_access)) {
    return (
      <>
        <Fact k="Note">{text(d.earlier_access)}</Fact>
        <Facts item={{ ...i, detail: { ...d, earlier_access: "" } }} mode={mode} />
      </>
    );
  }
  const mono = (k: string) => <Mono className="text-[11px] break-all">{text(d[k])}</Mono>;
  switch (i.kind) {
    case "workload":
    case "attachment":
      return <WorkloadFacts d={d} mode={mode} />;
    case "policy_change":
      return (
        <>
          <F d={d} k="target_kind" label="Changes">
            {TARGET_WORD[text(d.target_kind)] ?? text(d.target_kind).replace(/_/g, " ")} {d.target_kind !== "limit_raise" && (text(d.target_name) || text(d.target_id))}
          </F>
          <F d={d} k="summary" label="What changes">
            <span className="flex flex-col gap-0.5">{list(d.summary).length ? list(d.summary).map((s) => <span key={s}>{s}</span>) : "the service listed no difference"}</span>
          </F>
          <F d={d} k="reason" label="Reason" />
          <F d={d} k="effective_at" label="Takes effect">
            {stamp(text(d.effective_at))}
          </F>
          <F d={d} k="change_unread" label="The change itself">
            <span className="text-warn">not read: {text(d.change_unread)}</span>
          </F>
        </>
      );
    case "use_case":
      return (
        <>
          <F d={d} k="workload" label="Workload" />
          <F d={d} k="autonomy" label="Autonomy" />
          <F d={d} k="data_classes" label="Data classes" />
          <F d={d} k="gates" label="Gates" />
          <F d={d} k="accountable" label="Accountable" />
        </>
      );
    case "tool_server": {
      const last = d.last_approval && typeof d.last_approval === "object" ? (d.last_approval as Record<string, unknown>) : null;
      return (
        <>
          <F d={d} k="url_host" label="Host">
            {mono("url_host")}
          </F>
          {credentialsWaiting(i) ? (
            <Fact k="Tool list">Read after approval: its credentials are sent only then.</Fact>
          ) : (
            <F d={d} k="pin_digest" label="Pinned list">
              {mono("pin_digest")}
            </F>
          )}
          <F d={d} k="max_data_class" label="Data class" />
          {last && (
            <Fact k="Last approved">
              {[text(last.by), last.at ? stamp(text(last.at)) : ""].filter(Boolean).join(", ") || "not recorded"}
            </Fact>
          )}
        </>
      );
    }
    case "tool_gateway":
      // The credentials it sends are vault names (tools/servers/gateways.py `credentials_of`), never their values; a null
      // proxy means none of its own: the deployment's EGRESS_PROXY_TOOLS applies when set (guard/egress.py `proxy_for`).
      return (
        <>
          <F d={d} k="base_url" label="Address">
            {mono("base_url")}
          </F>
          {Array.isArray(d.credentials) && <Fact k="Credentials sent">{list(d.credentials).join(", ") || "none"}</Fact>}
          {"proxy" in d && <Fact k="Proxy">{text(d.proxy) ? mono("proxy") : "none of its own (the deployment's setting applies)"}</Fact>}
          <F d={d} k="digest" label="Reviewed digest">
            {mono("digest")}
          </F>
          <F d={d} k="approved_digest" label="Approved before">
            {mono("approved_digest")}
          </F>
        </>
      );
    case "peer":
      return (
        <>
          <F d={d} k="url_host" label="Host">
            {mono("url_host")}
          </F>
          {"card_digest" in d && <Fact k="Agent card">{text(d.card_digest) ? <>{mono("card_digest")}{d.signed === true ? " (signed)" : d.signed === false ? " (unsigned)" : ""}</> : "none pinned"}</Fact>}
          <F d={d} k="previous_card_digest" label="Card before">
            {mono("previous_card_digest")}
          </F>
          <F d={d} k="max_data_class" label="Data class" />
        </>
      );
    case "model_connection":
      return (
        <>
          <F d={d} k="kind" label="Kind" />
          <F d={d} k="base_url" label="Address">
            {mono("base_url")}
          </F>
          <F d={d} k="project" label="Project" />
          <F d={d} k="models" label="Models" />
        </>
      );
    case "grant": {
      // A grant's subject is what the IAM change asks for (authz/admin.py `open_change`): each of its fields, as sent.
      const g = d.subject && typeof d.subject === "object" ? (d.subject as Record<string, unknown>) : {};
      if (g.op === "change") {
        // An access model change held for a second person (authz/held.py): what it does, and the values it sends.
        const sent = Array.isArray(g.args) ? g.args.filter((a): a is Record<string, unknown> => Boolean(a) && typeof a === "object" && !Array.isArray(a)) : [];
        const book = g.call === "workbook" && Array.isArray(sent[0]?.changes) ? (sent[0].changes as unknown[]).filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === "object") : null;
        if (book) {
          return (
            <>
              <Fact k="Change">{text(g.what) || i.title}</Fact>
              <SignInFacts signins={g.signins} />
              <WorkbookFacts changes={book} />
            </>
          );
        }
        return (
          <>
            {text(g.what) && text(g.what) !== i.title && <Fact k="Change">{text(g.what)}</Fact>}
            {/* A new app's sign-in is in the request as it was sent, below. */}
            {g.call !== "setup_app" && g.call !== "create_app" && <SignInFacts signins={g.signins} />}
            {sent.length > 0 && <ChangeFacts subject={g} raw={<EvidenceFacts evidence={withoutSecrets(Object.assign({}, ...sent) as Record<string, unknown>)} label="As it was sent" />} />}
          </>
        );
      }
      return (
        <>
          {Object.keys(g).length > 0 && <ChangeFacts subject={g} raw={<EvidenceFacts evidence={g} label="As it was sent" />} />}
        </>
      );
    }
    case "sso_app": {
      // An SSO app change (RW-101): the request's subject as its opener sent it. SAML (sso/saml/registry.py `_ask`):
      // {op: put|retire, app, fields, protocol, proposed_by}. OpenID Connect (sso/clients.py `_propose`): {protocol, op,
      // client_id, reason} with `app` (create, patch), `expected_version` and `fields` (patch) or `address` (reach).
      const c = d.subject && typeof d.subject === "object" ? (d.subject as Record<string, unknown>) : {};
      const fields = c.fields && typeof c.fields === "object" && !Array.isArray(c.fields) ? (c.fields as Record<string, unknown>) : {};
      const protocol = text(c.protocol);
      return (
        <>
          <F d={c} k="app" label="App" />
          <F d={c} k="client_id" label="Client">
            <Mono className="text-[11px] break-all">{text(c.client_id)}</Mono>
          </F>
          <F d={c} k="protocol" label="Sign-in">
            {SSO_PROTOCOL[protocol] ?? protocol}
          </F>
          <F d={c} k="op" label="Change">
            {SSO_OP[text(c.op)] ?? text(c.op)}
          </F>
          <F d={c} k="address" label="Address">
            <Mono className="text-[11px] break-all">{text(c.address)}</Mono>
          </F>
          <ClientFacts client={text(c.op) === "create" ? c.client : text(c.op) === "put" ? { redirect_uris: fields.acs_urls, slo_url: fields.slo_url, backchannel_logout_uri: fields.slo_backchannel_url } : null} />
          {Object.keys(fields).length > 0 && <EvidenceFacts evidence={fields} label="What changes" />}
          {c.was !== null && typeof c.was === "object" && <EvidenceFacts evidence={c.was as Record<string, unknown>} label="As it is now" />}
          <F d={c} k="expected_version" label="Client version">
            {`applies only while the client is at version ${text(c.expected_version)}`}
          </F>
          <F d={c} k="reason" label="Reason" />
        </>
      );
    }
    case "routing": {
      // The refused call's rule, reason and metadata are the request's subject (approvals/inbox.py `_requests`).
      const r = { ...(d.subject && typeof d.subject === "object" ? (d.subject as Record<string, unknown>) : {}), ...d };
      return (
        <>
          <Fact k="Workload">{i.subject.name}</Fact>
          <F d={r} k="rule" label="Rule">
            <Mono className="text-[11px] break-all">{text(r.rule)}</Mono>
          </F>
          <F d={r} k="reason" label="Reason" />
          {r.call && typeof r.call === "object" && <CallFacts call={r.call as Record<string, unknown>} />}
          <Fact k="Approving">records the decision; it does not replay the call.</Fact>
        </>
      );
    }
    case "dataset":
      return (
        <>
          <Fact k="Dataset">{i.subject.name}</Fact>
          <F d={d} k="version" label="Version" />
          <F d={d} k="file_name" label="File" />
          <F d={d} k="size_bytes" label="Size">
            {typeof d.size_bytes === "number" ? `${d.size_bytes.toLocaleString("en")} bytes` : text(d.size_bytes)}
          </F>
          <F d={d} k="digest" label="Checksum">
            {mono("digest")}
          </F>
          <Fact k="Uploaded by">{personLabel(i.asked_by) || "not recorded"}</Fact>
          <F d={d} k="accountable" label="Accountable" />
        </>
      );
    case "approval_request":
    case "workload_budget_hold": {
      const h = d.hold && typeof d.hold === "object" ? (d.hold as Record<string, unknown>) : null;
      return (
        <>
          <Fact k="Workload">
            {i.subject.name} <span className="text-dim">{text(d.workload_kind)}</span>
          </Fact>
          <F d={d} k="correlation_id" label="Its reference">
            {mono("correlation_id")}
          </F>
          {h && (
            <Fact k="Limit">
              {measureLabel(text(h.metric))}: {d.runs_hidden === true ? RUNS_HIDDEN : `${text(h.used) || "unknown"} used`} of {text(h.in_force) || text(h.limit)} per {text(h.window) || "window"}
              {h.raised_to !== undefined && h.raised_to !== null ? `, raised to ${text(h.raised_to)}` : ""}
            </Fact>
          )}
          {i.kind === "approval_request" && (
            <>
              <RequestFacts d={d} />
              <F d={d} k="approvers" label="Approvers" />
              <F d={d} k="on_timeout" label="At the deadline" />
            </>
          )}
          {d.evidence && typeof d.evidence === "object" && <EvidenceFacts evidence={d.evidence as Record<string, unknown>} />}
        </>
      );
    }
    default:
      return <Fact k="Item">{i.id}</Fact>;
  }
}

/** The words for each policy-change target (contracts/16 section 7). */
const TARGET_WORD: Record<string, string> = {
  catalogue_route: "Model routing rule",
  catalogue_model: "Catalogue model",
  control: "Deployment control",
  release: "Release of the lockdown or kill switch",
  attached: "Agent policy",
  workload: "Workload policy",
  spend_restart: "Start counting the daily limit again for",
  limit_raise: "A reached limit",
};

/** A routing notice's call: metadata only (model, door, sizes, times), never prompt or reply text (contracts/16 section 7). */
function CallFacts({ call }: { call: Record<string, unknown> }) {
  const keys = Object.keys(call).filter((k) => !/^(content|messages|prompt|reply|input|output|text)$/i.test(k));
  if (!keys.length) return null;
  return (
    <Fact k="Call">
      <span className="flex flex-col gap-0.5">
        {keys.slice(0, 10).map((k) => (
          <span key={k}>
            <span className="text-dim">{k.replace(/_/g, " ")}</span> <Mono className="text-[11px] break-all">{typeof call[k] === "string" ? String(call[k]) : JSON.stringify(call[k])}</Mono>
          </span>
        ))}
      </span>
    </Fact>
  );
}

/**
 * The outcome of an answer: done, or the service's refusal with its status. A 409 means the item moved on since it was
 * read: the answer buttons go, and the line offers Reload (read the inbox again and close) and Close.
 */
export function OutcomeLine(p: OutcomeProps) {
  // The buttons stay under the scrolling body, so what came back is brought into view beside them.
  const at = useRef<HTMLDivElement>(null);
  useEffect(() => { at.current?.scrollIntoView({ block: "nearest" }); }, [p.outcome]);
  return (
    <div ref={at}>
      <OutcomeBanner {...p} />
    </div>
  );
}

interface OutcomeProps {
  outcome: Outcome;
  done: string;
  onReload?: () => void;
  onClose?: () => void;
  conflictTitle?: string;
}

function OutcomeBanner({ outcome, done, onReload, onClose, conflictTitle }: OutcomeProps) {
  if (outcome.ok) return <Banner tone="ok" title={done} />;
  if (outcome.conflict)
    return (
      <Banner
        tone="err"
        title={conflictTitle ?? "This item moved on since it was read (409)"}
        action={
          <span className="flex gap-2">
            {onReload && (
              <Button size="sm" variant="solid" tone="ink" onClick={onReload}>
                Reload
              </Button>
            )}
            {onClose && (
              <Button size="sm" variant="solid" tone="neutral" onClick={onClose}>
                Close
              </Button>
            )}
          </span>
        }
      >
        {outcome.message}
      </Banner>
    );
  return (
    <Banner tone="err" title={outcome.notServed ? "Not available on this service yet" : `Refused${outcome.status ? ` (${outcome.status})` : ""}`}>
      {outcome.message}
    </Banner>
  );
}

/** What the page does after an answer: a taken answer reads everything again; a 409 (the item moved on) reads everything again and keeps the ticks. */
export function afterAnswer(o: Outcome, page: Pick<DialogProps, "onAnswered" | "onReload">): void {
  if (o.ok) page.onAnswered();
  else if (o.conflict) page.onReload();
}

/** Whether an answer ended the dialog's answering: it was taken, or the item moved on (409). */
export const settled = (o: Outcome | null | undefined): boolean => Boolean(o && (o.ok || o.conflict));

/** What an answer to a hold did: a raise that takes two admins is filed for the second (202 with the change), and the limit stands until then. */
export const holdLine = (o: Outcome, done: string): string =>
  o.ok && sentForApprovalOf(o.body) ? "Sent to a second admin. The limit stays as it is until they approve it in Approvals" : done;

/** What a successful answer did, from what the service answered: a tool server whose credentials were cleared waits again, for its tool list. */
function doneLine(i: InboxItem, decision: "approve" | "reject", o: Outcome): string {
  if (decision === "reject") return "Refusal recorded";
  const result = o.ok && o.body && typeof o.body === "object" ? ((o.body as { result?: unknown }).result ?? o.body) : undefined;
  const server = result && typeof result === "object" ? (result as { server?: { status?: unknown } }).server : undefined;
  if (credentialsWaiting(i) && server?.status === "pending") return "Credentials cleared; its tool list was read and now waits for its own approval";
  return "Approved";
}

/** What every answer dialog is given: the item, and what the page does when it closes, after an answer, and after a 409. */
export interface DialogProps {
  item: InboxItem;
  onClose: () => void;
  /** An answer was taken: the page reads everything again. */
  onAnswered: () => void;
  /** The item moved on (409): the page reads everything again, keeping its ticks. */
  onReload: () => void;
}

/**
 * Forward an approval request to another person who may answer it, by platform user id. A holder of `identity` searches
 * people by name or email (`GET /api/authz/users?q=`); anyone else, whom the service does not let list people, types the
 * id. The service checks the person and refuses one who may not answer it (403), and the line shows its sentence.
 */
function ForwardBox({ item: i, disabled, onDone }: { item: InboxItem; disabled: boolean; onDone: (o: Outcome, to: string) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [to, setTo] = useState<PlatformUser | null>(null);
  const [typed, setTyped] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const found = useResource(open && q.trim().length >= 2 ? usersSearchPath(q) : null, platformUsersOf);
  const cannotList = found.error?.status === 403;
  const id = cannotList ? typed.trim() : (to?.id ?? "");
  if (!open)
    return (
      <span className="flex justify-end">
        <Button size="sm" variant="solid" tone="neutral" permission={i.permission} disabled={disabled} onClick={() => setOpen(true)}>
          Forward…
        </Button>
      </span>
    );
  return (
    <div className="flex flex-col gap-2 rounded-sm border border-line p-3" data-forward="">
      {cannotList ? (
        <Field label="Their platform user id">
          <Input value={typed} onChange={setTyped} disabled={busy} autoComplete="off" />
        </Field>
      ) : (
        <>
          <Field label="Forward to (search by name or email)">
            <Input value={q} onChange={(v) => { setQ(v); setTo(null); }} disabled={busy} autoComplete="off" />
          </Field>
          {found.data && found.data.length > 0 && !to && (
            <ul className="flex flex-col gap-1">
              {found.data.map((u) => (
                <li key={u.id}>
                  <Button size="sm" variant="solid" tone="neutral" onClick={() => setTo(u)}>
                    {u.name || u.email} {u.email && u.name ? `(${u.email})` : ""}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {found.data && found.data.length === 0 && <span className="text-[11px] text-faint">Nobody matches.</span>}
          {found.error && !cannotList && <span className="text-[11px] text-err">{found.error.text}</span>}
          {to && <span className="text-[11.5px] text-fg">To {to.name || to.email} <Mono className="text-[10.5px] text-dim">{to.id}</Mono></span>}
        </>
      )}
      {cannotList && <span className="text-[11px] text-faint">Your role cannot list people; ask them for their platform user id.</span>}
      <Field label="Note (optional)">
        <Textarea value={note} onChange={setNote} rows={2} disabled={busy} />
      </Field>
      <span className="flex justify-end gap-2">
        <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={() => setOpen(false)}>
          Cancel
        </Button>
        <Button
          size="sm"
          variant="solid"
          tone="neutral"
          permission={i.permission}
          disabled={disabled || busy || !id}
          loading={busy}
          onClick={async () => {
            setBusy(true);
            const o = await forwardItem(i, id, note.trim());
            setBusy(false);
            onDone(o, to?.name || to?.email || id);
          }}
        >
          Forward
        </Button>
      </span>
    </div>
  );
}

/**
 * Forward, where the service forwards the kind and says you may answer (`forwards`): the box and its own outcome line.
 * Forwarding leaves the item waiting and your right to answer it unchanged, so the dialog's answers stay.
 */
export function ForwardPart({ item: i, disabled }: { item: InboxItem; disabled: boolean }) {
  const [done, setDone] = useState<{ o: Outcome; to: string } | null>(null);
  if (!forwards(i)) return null;
  return (
    <>
      {!(done && done.o.ok) && <ForwardBox item={i} disabled={disabled} onDone={(o, to) => setDone({ o, to })} />}
      {done && <OutcomeLine outcome={done.o} done={`Forwarded to ${done.to}; it still waits, and you may still answer it`} />}
    </>
  );
}

/** How many changed calls the dialog lists under the simulation's line; the rest are counted in it. */
export const SIMULATION_SHOWN = 5;

/**
 * A workload's policy change tried on the last week's recorded calls before it is answered (`POST /api/policy/simulate`):
 * one line with what would change and what was skipped, and the first changed calls. Nothing runs or is written.
 * Offered for an attached agent's or an application's policy, the targets the service simulates.
 */
export function SimulationPart({ item: i, disabled, initial = null }: { item: InboxItem; disabled: boolean; /** For tests: a result already read. */ initial?: SimulationRead | null }) {
  const [busy, setBusy] = useState(false);
  const [read, setRead] = useState<SimulationRead | null>(initial);
  if (!simulatable(i)) return null;
  const run = async () => {
    setBusy(true);
    setRead(await simulateChange(i));
    setBusy(false);
  };
  return (
    <div className="flex flex-col gap-1.5" data-simulation>
      <span>
        <Button size="sm" disabled={disabled || busy} onClick={() => void run()}>
          {busy ? "Trying it…" : read ? "Try it again" : "What it would have done"}
        </Button>
      </span>
      {read && !read.ok && (
        <span className="text-[12px] text-err" role="alert">
          Not tried: {read.message}
          {read.status ? ` (${read.status})` : ""}
        </span>
      )}
      {read && read.ok && (
        <>
          <span className="text-[12px] text-fg" role="status" data-simulation-line>
            {simulationLine(read.result)}
          </span>
          {read.result.changed.length > 0 && (
            <ul className="flex flex-col gap-0.5">
              {read.result.changed.slice(0, SIMULATION_SHOWN).map((c, n) => (
                <li key={n} className="font-mono text-[11px] [overflow-wrap:anywhere] text-dim" title={c.reason ?? undefined} data-changed>
                  {changeLine(c)}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

/** The kinds a person may send back to their proposer with a change request, when the service lists it among the decisions. */
const takesChanges = (i: InboxItem): boolean => i.decisions.includes("request_changes");

/** One governance item: what it is, whether you may answer, and the answers the service lists for it. */
export function GovernanceDialog({ item, onClose, onAnswered, onReload }: DialogProps) {
  // An access change that no longer fits, found when Approve was pressed: the dialog stays, with Refuse as the one answer left.
  const [i, setItem] = useState(item);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState("");
  const [outcome, setOutcome] = useState<{ o: Outcome; done: string } | null>(null);
  const [asking, setAsking] = useState(false);
  const [mode, setMode] = useState<ScreeningMode | "">("");
  const needsMode = isWorkload(i) && i.decisions.includes("approve");
  const modeOff = needsMode ? approveOff(mode) : "";
  const rejects = i.decisions.includes("reject");
  // The note box follows the service's `keeps_note` for this item: a note on any other decision would be refused (400).
  const approveNote = keepsNote(i, "approve");
  const reason = refusalReason(i.kind);
  const blocked = barred(i);
  const mayRefuse = !blocked || i.can_refuse === true;
  const finished = settled(outcome?.o);
  const typed = approveNote || (rejects && (keepsNote(i, "reject") || reason !== "none")) || asking;
  const label = asking ? "What should change" : i.only_refuse ? "Reason, sent with a refusal" : approveNote && rejects ? "Note, or the reason for a refusal" : approveNote ? "Note" : "Reason, sent with a refusal";
  // A pinned tool list is approved with each tool's risk set, as on its own page; without the list nothing is offered.
  const tools = pinnedToolsOf(i);
  const pinnedServer = i.kind === "tool_server" && !credentialsWaiting(i);
  const [decided, setDecided] = useState<RiskDecision>(() => toolPrefill(i));
  const unset = tools ? tools.filter((t) => !decided.risks[t.name]).length : 0;
  // The daily spending limit: the approver may change one that was filled in by default.
  const daily = i.kind === "workload" || i.kind === "attachment" ? dailyLimitOf(i.detail.daily_limit) : null;
  const [dailyTyped, setDailyTyped] = useState<string | null>(null);
  const cannotApprove = daily?.editable && dailyTyped !== null && dailyLimitProblem(dailyTyped) ? "The daily limit is a number above 0, at most 100,000." :
    (i.kind === "attachment" || i.kind === "workload") && !digestOf(i)
      ? "The policy digest was not read; open its page."
      : i.kind === "tool_gateway" && !digestOf(i)
        ? "The gateway's digest was not read; approve it on its page."
      : i.kind === "tool_server" && !toolBindingOf(i)
        ? `Its registration as shown was not read${typeof i.detail.registration_unread === "string" ? ` (${i.detail.registration_unread})` : ""}; approve it on its page.`
        : pinnedServer && !tools
          ? "Its tool list could not be read here; approve it on its page."
          : "";

  const record = (o: Outcome, done: string) => {
    setOutcome({ o, done });
    afterAnswer(o, { onAnswered, onReload });
  };
  const go = async (decision: "approve" | "reject") => {
    setBusy(decision);
    const said = note.trim();
    const extras = decision === "reject" ? { reason: said, note: said } : { note: said, ...(pinnedServer && tools ? { tool: riskApprovalBody(decided) } : {}), ...(needsMode && mode ? { mode } : {}), ...dailyLimitSent(daily, dailyTyped) };
    const o = await answerItem(i, decision, extras);
    setBusy("");
    const left = decision === "approve" ? onlyRefusable(i, o) : null;
    if (left) {
      setItem(left);
      onReload();
    } else record(o, doneLine(i, decision, o));
  };
  const ask = async () => {
    setBusy("changes");
    const o = await requestChanges(i, note.trim());
    setBusy("");
    record(o, "Change request sent to the proposer");
  };

  return (
    <DrillModal
      title={i.title}
      subtitle={askedLine(i)}
      href={pageHref(i)}
      size="md"
      onClose={onClose}
      foot={
        !finished && (
          <>
            {takesChanges(i) && (
              <Button size="sm" variant="solid" tone="neutral" permission={i.permission} disabled={blocked || (asking && !note.trim()) || Boolean(busy)} loading={busy === "changes"} onClick={() => (asking ? ask() : setAsking(true))}>
                {asking ? "Send change request" : "Request changes"}
              </Button>
            )}
            {rejects && !asking && (
              <Button size="sm" variant="solid" tone="err" permission={i.permission} disabled={!mayRefuse || (reason === "required" && !note.trim()) || Boolean(busy)} loading={busy === "reject"} onClick={() => go("reject")}>
                Refuse
              </Button>
            )}
            {!asking && cannotApprove && <span className="text-[11px] text-warn">{cannotApprove}</span>}
            {!asking && !cannotApprove && !blocked && modeOff && <span className="text-[12px] text-dim">{modeOff}</span>}
            {!asking && !i.only_refuse && i.decisions.includes("approve") && (
              <Button size="sm" variant="solid" tone="ok" permission={i.permission} disabled={blocked || Boolean(busy) || Boolean(cannotApprove) || Boolean(modeOff)} title={modeOff || undefined} loading={busy === "approve"} onClick={() => go("approve")}>
                {unset ? `Approve, ${unset} left destructive` : "Approve"}
              </Button>
            )}
          </>
        )
      }
    >
      <div className="flex flex-col gap-3 p-4">
        <div className="flex flex-col">
          <Facts item={i} mode={needsMode && !finished && !blocked ? mode : undefined} />
          <NobodyWhy item={i} />
          {i.changes_requested[0] && (
            <Fact k="Changes asked">
              {i.changes_requested[0].note} <span className="text-dim">({[personLabel(i.changes_requested[0].by), i.changes_requested[0].at && stamp(i.changes_requested[0].at)].filter(Boolean).join(", ")})</span>
            </Fact>
          )}
        </div>
        {!finished && (
          <div className="flex flex-wrap items-center gap-2">
            <Eligibility item={i} />
            <Needs permission={i.permission} />
          </div>
        )}
        {!finished && !asking && tools && tools.length > 0 && <ToolRisks tools={tools} value={decided} onChange={setDecided} disabled={blocked || Boolean(busy)} />}
        {!finished && !asking && needsMode && !blocked && <ModeChoice app={i.id} value={mode} onChange={setMode} asked={askedMode(i.detail.policy)} />}
        {!finished && !asking && daily && <DailyLimitField limit={daily} typed={dailyTyped} onTyped={setDailyTyped} disabled={blocked || Boolean(busy)} />}
        {!finished && typed && mayRefuse && (
          <Field label={label}>
            <Textarea value={note} onChange={setNote} rows={2} placeholder={asking ? "What should change" : "Why"} disabled={Boolean(busy)} />
          </Field>
        )}
        {!finished && <SimulationPart item={i} disabled={Boolean(busy)} />}
        {!finished && <ForwardPart item={i} disabled={blocked || Boolean(busy)} />}
        {outcome && <OutcomeLine outcome={outcome.o} done={outcome.done} conflictTitle={DIGEST_BOUND.has(i.kind) ? "Changed since you opened it (409)" : undefined} onReload={() => { onReload(); onClose(); }} onClose={onClose} />}
      </div>
    </DrillModal>
  );
}

/** A raise of this reached limit that already waits in Approvals; a second one is not asked for beside it. */
const raiseWaiting = (i: InboxItem): { title: string; by: string } | null => {
  const w = i.detail.raise_waits;
  if (!w || typeof w !== "object") return null;
  const r = w as Record<string, unknown>;
  return { title: text(r.title), by: personLabel(personOf(r.asked_by)) };
};
function RaiseWaits({ item }: { item: InboxItem }) {
  const w = raiseWaiting(item);
  return w && <Banner tone="warn" title={`A raise already waits in Approvals${w.by ? `, asked by ${w.by}` : ""}`}>{w.title}</Banner>;
}

/** A budget hold of a run: continue under a higher ceiling, or stop, through the hold's own decide dialog. */
export function HoldDialog({ item: i, hold, why, onClose, onAnswered, onReload }: DialogProps & { hold: BudgetHold | undefined; why?: string }) {
  const [decision, setDecision] = useState<BudgetHoldDecision["decision"] | null>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const blocked = barred(i);
  if (hold && decision)
    return (
      <DecideDialog
        hold={hold}
        decision={decision}
        busy={busy}
        onClose={() => setDecision(null)}
        onConfirm={async (body) => {
          setBusy(true);
          const o = await answerItem(i, body.decision, { raise_to: body.raise_to, reason: body.reason });
          setBusy(false);
          setDecision(null);
          setOutcome(o);
          afterAnswer(o, { onAnswered, onReload });
        }}
      />
    );
  return (
    <DrillModal
      title={i.title}
      subtitle={askedLine(i)}
      href={pageHref(i)}
      size="md"
      onClose={onClose}
      foot={
        !settled(outcome) && hold && (
          <>
            <Button size="sm" variant="solid" tone="err" permission="approve" disabled={blocked} onClick={() => setDecision("stop")}>
              Stop the run
            </Button>
            <Button size="sm" variant="solid" tone="ok" permission="approve" disabled={blocked || Boolean(raiseWaiting(i))} onClick={() => setDecision("continue")}>
              Continue with a higher ceiling
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3 p-4">
        {hold ? <Fact k="Used">{usedLine(hold)}</Fact> : <Banner tone="err" title={why ? "The hold could not be read" : "The hold was not in the list read when it was opened; read the inbox again."}>{why}</Banner>}
        <RaiseWaits item={i} />
        <NobodyWhy item={i} />
        <div className="flex flex-wrap items-center gap-2">
          <Eligibility item={i} />
          <Needs permission="approve" />
        </div>
        {outcome && <OutcomeLine outcome={outcome} done={holdLine(outcome, "Decided")} onReload={() => { onReload(); onClose(); }} onClose={onClose} />}
      </div>
    </DrillModal>
  );
}

/** The items an answer to several could not reach (503, try again): the ones to press the same button for once more. */
export const tryAgain = (rows: BatchRow[] | null): InboxItem[] =>
  (rows ?? []).filter((r) => !r.outcome.ok && r.outcome.status === 503).map((r) => r.item);

/**
 * Several items answered with one yes or no, one call per kind; each row then shows its own outcome. `sample`: the items
 * picked at random to be read before a shared yes (`itemKey`s); `seen`: the items opened so far; `onRead` opens one.
 */
export function BatchDialog({ items, sample = [], seen = new Set(), onRead, onClose, onAnswered }: { items: InboxItem[]; sample?: readonly string[]; seen?: ReadonlySet<string>; onRead?: (i: InboxItem) => void; onClose: () => void; onAnswered: () => void }) {
  const unread = sample.filter((k) => !seen.has(k)).length;
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [rows, setRows] = useState<BatchRow[] | null>(null);
  const [did, setDid] = useState<"approve" | "reject">("approve");
  const rejectable = batchRejectable(items);
  const reasonNeeded = items.some((i) => refusalReason(i.kind) === "required");
  // An approval keeps the note only where the item's `keeps_note` lists approve; a refusal keeps it on every kind that can be refused.
  const keepers = items.filter((i) => keepsNote(i, "approve")).length;
  const typed = rejectable || keepers > 0;
  const noteLabel =
    keepers === items.length
      ? rejectable
        ? "Note, or the reason for a refusal"
        : "Note"
      : rejectable
        ? keepers
          ? `Note, or the reason for a refusal; an approval keeps it for ${keepers} of ${items.length}`
          : "Reason, sent with a refusal"
        : `Note, kept for ${keepers} of ${items.length}`;
  const go = async (decision: "approve" | "reject") => {
    setBusy(decision);
    setDid(decision);
    // Pressed again: only what the service was too busy for the first time; the rest keeps its answer.
    const now = await answerBatch(rows ? again : items, decision, note.trim());
    const r = rows ? rows.map((x) => now.find((n) => n.item === x.item) ?? x) : now;
    setBusy(null);
    setRows(r);
    if (now.some((x) => x.outcome.ok)) onAnswered();
  };
  const again = tryAgain(rows);
  const answered = rows?.filter((r) => r.outcome.ok).length ?? 0;
  return (
    <DrillModal
      title={`Answer ${items.length} together`}
      subtitle="Each item is checked on its own; one refused does not stop the others."
      size="lg"
      count={items.length}
      onClose={onClose}
      foot={
        rows ? again.length > 0 && (
          <Button size="sm" variant="solid" tone={did === "approve" ? "ok" : "err"} disabled={Boolean(busy)} loading={Boolean(busy)} onClick={() => go(did)}>
            {did === "approve" ? "Approve" : "Refuse"} {again.length}
          </Button>
        ) : (
          <>
            {rejectable && (
              <Button size="sm" variant="solid" tone="err" disabled={(reasonNeeded && !note.trim()) || Boolean(busy)} loading={busy === "reject"} onClick={() => go("reject")}>
                Refuse {items.length}
              </Button>
            )}
            <Button size="sm" variant="solid" tone="ok" disabled={Boolean(busy) || unread > 0} title={unread ? `Read the ${unread} picked at random first` : undefined} loading={busy === "approve"} onClick={() => go("approve")}>
              Approve {items.length}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3 p-4">
        {!rows && sample.length > 0 && (
          <p className="m-0 text-[12px] text-dim">
            {sample.length === items.length ? "Read each before approving." : `${sample.length} picked at random to read before approving.`} {unread ? `${unread} to go.` : "All read."}
          </p>
        )}
        <ul className="flex flex-col">
          {items.map((i) => {
            const r = rows?.find((x) => x.item === i);
            const picked = !rows && sample.includes(itemKey(i));
            return (
              <li key={`${i.kind}:${i.id}`} className="flex flex-wrap items-start gap-2 border-b border-line py-2 text-[12px] last:border-b-0">
                <Tag>{kindLabel(i.kind)}</Tag>
                <span className="min-w-0 grow break-words text-fg">{i.title}</span>
                {!r && typed && !keepsNote(i, "approve") && <span className="text-[11px] text-faint">{rejectable ? "Note kept on refusal only" : "Takes no note"}</span>}
                {picked && seen.has(itemKey(i)) && <Status tone="ok">Read</Status>}
                {picked && onRead && (
                  <Button size="sm" variant="solid" tone="neutral" onClick={() => onRead(i)}>
                    {seen.has(itemKey(i)) ? "Read again" : "Read"}
                  </Button>
                )}
                {r && (r.outcome.ok ? <Status tone="ok">Answered</Status> : <span className="max-w-[48ch] text-[11.5px] leading-[1.45] text-err">{r.outcome.message}</span>)}
              </li>
            );
          })}
        </ul>
        {rows ? (
          <Banner tone={answered === items.length ? "ok" : "err"} title={`${answered} of ${items.length} answered`} />
        ) : (
          <>
            {typed && (
              <Field label={noteLabel}>
                <Textarea value={note} onChange={setNote} rows={2} placeholder="Why" disabled={Boolean(busy)} />
              </Field>
            )}
          </>
        )}
      </div>
    </DrillModal>
  );
}

/** An application gate that asks for a form or a verdict per item: the answer in its shape, with a note. */
export function RequestFormDialog({ item: i, onClose, onAnswered, onReload }: DialogProps) {
  const gate = useMemo(() => gateOf({ run: i.id, shape: i.detail.shape, fields: i.detail.fields, items: i.detail.items, verdicts: i.detail.verdicts, transitions: i.detail.transitions }), [i]);
  const [form, setForm] = useState<FormState>(() => emptyForm(gate.fields));
  const [chosen, setChosen] = useState<Record<string, string | undefined>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const blocked = barred(i);
  const [refused, setRefused] = useState(false);
  const record = (o: Outcome) => {
    setOutcome(o);
    afterAnswer(o, { onAnswered, onReload });
  };
  // Refusing a form or verdicts gate aborts it: the workload hears `aborted` with the reason, as from the deadline.
  const refuse = async () => {
    setBusy(true);
    const o = await answerItem(i, "answer", refusalExtras(note));
    setBusy(false);
    setRefused(true);
    record(o);
  };
  const send = async () => {
    setRefused(false);
    const check = gate.shape === "verdicts" ? validateVerdicts(gate.items, gate.verdicts, gate.transitions, chosen) : validateForm(gate.fields, form);
    setErrors(check.errors);
    if (!check.ok) return;
    setBusy(true);
    const o = await answerItem(i, "answer", { answer: check.answer as Record<string, unknown>, note: note.trim() });
    setBusy(false);
    record(o);
  };
  const done = settled(outcome);
  return (
    <DrillModal
      title={i.title}
      subtitle={askedLine(i)}
      href={pageHref(i)}
      size="lg"
      onClose={onClose}
      foot={
        !done && (
          <>
            <Button size="sm" variant="solid" tone="err" permission={i.permission} disabled={blocked || busy || !note.trim()} onClick={refuse}>
              Refuse
            </Button>
            <Button size="sm" variant="solid" tone="ok" permission={i.permission} disabled={blocked || busy} loading={busy} onClick={send}>
              {gate.shape === "verdicts" ? "Record verdicts" : "Submit"}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3 p-4">
        <div className="flex flex-col">
          <Facts item={i} />
          <NobodyWhy item={i} />
        </div>
        {!done && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Eligibility item={i} />
              <Needs permission={i.permission} />
            </div>
            {gate.shape === "verdicts" ? (
              <VerdictTable items={gate.items} verdicts={gate.verdicts} transitions={gate.transitions} chosen={chosen} errors={errors} onChange={setChosen} disabled={busy || blocked} />
            ) : (
              <GateFields fields={gate.fields} state={form} errors={errors} onChange={(name, v) => setForm((f) => ({ ...f, [name]: v }))} disabled={busy || blocked} />
            )}
            <Field label="Note, or the reason for a refusal">
              <Textarea value={note} onChange={setNote} rows={2} placeholder="Why" disabled={busy || blocked} />
            </Field>
          </>
        )}
        {!done && <ForwardPart item={i} disabled={blocked || busy} />}
        {outcome && <OutcomeLine outcome={outcome} done={refused ? "Refused: the request is aborted" : gate.shape === "verdicts" ? "Verdicts recorded" : "Submitted"} onReload={() => { onReload(); onClose(); }} onClose={onClose} />}
      </div>
    </DrillModal>
  );
}

/**
 * A workload's own limit refused a call: raise the limit for a while, keep it, or (where the service lists `stop`) end
 * the run that hit it. The person who started that run reads the service's reason and cannot answer.
 */
export function WorkloadHoldDialog({ item: i, onClose, onAnswered, onReload }: DialogProps) {
  const hold = (i.detail.hold && typeof i.detail.hold === "object" ? i.detail.hold : {}) as { limit?: unknown; in_force?: unknown; used?: unknown };
  // A raise already in force refused: a new one goes above it.
  const limit = typeof hold.in_force === "number" ? hold.in_force : typeof hold.limit === "number" ? hold.limit : null;
  const [to, setTo] = useState("");
  const [hours, setHours] = useState("24");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"raise" | "keep" | "stop" | null>(null);
  const [outcome, setOutcome] = useState<{ o: Outcome; done: string } | null>(null);
  const blocked = barred(i);
  const raiseTo = Number(to);
  const forHours = Number(hours);
  const toOk = to.trim() !== "" && Number.isFinite(raiseTo) && (limit === null || raiseTo > limit);
  const hoursOk = Number.isInteger(forHours) && forHours >= 1 && forHours <= 720;
  const stops = i.decisions.includes("stop");
  const waits = raiseWaiting(i) !== null;
  const noted = note.trim() !== ""; // the service records a note with each of the three, and refuses an answer without one
  const go = async (decision: "raise" | "keep" | "stop") => {
    setBusy(decision);
    const o = await answerItem(i, decision, decision === "raise" ? { raise_to: raiseTo, for_hours: forHours, note: note.trim() } : { note: note.trim() });
    setBusy(null);
    setOutcome({ o, done: holdLine(o, decision === "raise" ? `Raised to ${raiseTo} for ${forHours} h` : decision === "stop" ? "Run stopped" : "Limit kept") });
    afterAnswer(o, { onAnswered, onReload });
  };
  const done = settled(outcome?.o);
  return (
    <DrillModal
      title={i.title}
      subtitle={askedLine(i)}
      href={pageHref(i)}
      size="md"
      onClose={onClose}
      foot={
        !done && (
          <>
            {stops && (
              <Button size="sm" variant="solid" tone="err" permission="approve" disabled={blocked || !noted || Boolean(busy)} loading={busy === "stop"} onClick={() => go("stop")}>
                Stop the run
              </Button>
            )}
            <Button size="sm" variant="solid" tone="neutral" permission="approve" disabled={blocked || !noted || Boolean(busy)} loading={busy === "keep"} onClick={() => go("keep")}>
              Keep the limit
            </Button>
            <Button size="sm" variant="solid" tone="ok" permission="configure" disabled={blocked || waits || !noted || Boolean(busy) || !toOk || !hoursOk} loading={busy === "raise"} onClick={() => go("raise")}>
              Raise
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3 p-4">
        <div className="flex flex-col">
          <Facts item={i} />
          <NobodyWhy item={i} />
        </div>
        {!done && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Eligibility item={i} />
              <Needs permission="approve" />
            </div>
            <RaiseWaits item={i} />
            {!waits && <div className="grid grid-cols-2 gap-3">
              <Field label="Raise the limit to" error={to.trim() && !toOk ? (limit === null ? "Enter a number." : `Above ${limit}.`) : undefined}>
                <Input value={to} onChange={setTo} disabled={Boolean(busy) || blocked} autoComplete="off" />
              </Field>
              <Field label="For hours" error={hoursOk ? undefined : "1 to 720."}>
                <Input value={hours} onChange={setHours} disabled={Boolean(busy) || blocked} autoComplete="off" />
              </Field>
            </div>}
            <Field label="Note" hint="Required. Kept with your answer.">
              <Textarea value={note} onChange={setNote} rows={2} placeholder="Why" disabled={Boolean(busy) || blocked} />
            </Field>
          </>
        )}
        {!done && <ForwardPart item={i} disabled={blocked || Boolean(busy)} />}
        {outcome && <OutcomeLine outcome={outcome.o} done={outcome.done} onReload={() => { onReload(); onClose(); }} onClose={onClose} />}
      </div>
    </DrillModal>
  );
}

/** A run gate or budget hold the service lists, whose own record could not be read: say why, instead of a click that opens nothing. */
export function MissingDialog({ item: i, why, onClose }: { item: InboxItem; why: string; onClose: () => void }) {
  return (
    <DrillModal title={i.title} subtitle={askedLine(i)} href={pageHref(i)} size="md" onClose={onClose}>
      <div className="flex flex-col gap-3 p-4">
        <Banner tone="err" title="Its details could not be read, so it cannot be answered here yet">
          {why}
        </Banner>
        <NobodyWhy item={i} />
        <div className="flex flex-wrap items-center gap-2">
          <Eligibility item={i} />
          <Needs permission={i.permission} />
        </div>
      </div>
    </DrillModal>
  );
}
