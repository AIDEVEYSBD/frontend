"use client";

import { useState } from "react";
import { Button, Mono, Tag } from "../ui";
import { Field, Input } from "../forms";
import { Pick } from "../select";
import { ReasonField, useReason } from "./editor/reason";
import { DrillModal } from "../drill";
import { readPendingReviews, reviewGrant, type Grant, type ReviewKind, type Reviews } from "@/lib/api/access-ui";
import { AccessPage, Answered, DateInput, Fact, GrantStateTag, LIST_POLL_MS, Notice, Problem, ScopeChips, StaleLine, WhenBy, useUsers, useRead, writeOutcome } from "./parts";
import { day, endOfDay, ENV_SEED_LINE, isEnvSeedGrant } from "./logic";

/**
 * Pending reviews, as the service groups them: grants whose review date has come, grants whose holder Entra reports
 * as moved, and grants that expire soon. Each opens in a modal where it is kept (with the next review date) or
 * revoked, with a note.
 */

const GROUPS: { kind: ReviewKind; title: string; tone: "err" | "warn" | "neutral" }[] = [
  { kind: "due", title: "Review due", tone: "err" },
  { kind: "flagged", title: "Holder moved in Entra", tone: "warn" },
  { kind: "expiring", title: "Expiring", tone: "neutral" },
];

export function ReviewsView() {
  const [now] = useState(() => Date.now());
  const [within, setWithin] = useState("30");
  const { read, stale, reload } = useRead(() => readPendingReviews(Number(within)), [within], { pollMs: LIST_POLL_MS });
  const [open, setOpen] = useState<{ grant: Grant; kind: ReviewKind } | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  return (
    <AccessPage
      title="Reviews"
      line="Grants due for review, whose holder moved, or that expire soon."
      actions={
        <Pick
          value={within}
          onChange={setWithin}
          aria-label="Looking ahead"
          options={[
            { value: "7", label: "Next 7 days" },
            { value: "30", label: "Next 30 days" },
            { value: "90", label: "Next 90 days" },
          ]}
        />
      }
    >
      <Notice notice={notice} onDismiss={() => setNotice(null)} />
      <StaleLine stale={stale} />
      <Answered read={read} what="The pending reviews could not be read">
        {(r) =>
          <ReviewList r={r} within={within} now={now} onOpen={(grant, kind) => setOpen({ grant, kind })} />
        }
      </Answered>
      {open && (
        <ReviewDialog
          grant={open.grant}
          now={now}
          onClose={() => setOpen(null)}
          onDone={(text) => {
            setNotice({ tone: "ok", text });
            setOpen(null);
            reload();
          }}
        />
      )}
    </AccessPage>
  );
}

function ReviewDialog({ grant: g, now, onClose, onDone }: { grant: Grant; now: number; onClose: () => void; onDone: (text: string) => void }) {
  const users = useUsers();
  const { reason, used } = useReason();
  const [note, setNote] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState<"" | "keep" | "revoke">("");
  const [problem, setProblem] = useState("");
  const decide = async (outcome: "keep" | "revoke") => {
    setBusy(outcome);
    setProblem("");
    const r = await reviewGrant(g.id, outcome, note.trim(), outcome === "keep" ? endOfDay(next) : null, reason);
    const out = writeOutcome(r, outcome === "keep" ? `Kept ${g.role} for ${g.principal.label}.` : `Revoked ${g.role} from ${g.principal.label}.`);
    setBusy("");
    if (out.tone === "ok") {
      used();
      onDone(out.text);
    }
    else setProblem(out.text);
  };
  return (
    <DrillModal title={`Review ${g.role} on ${g.app}`} subtitle={g.principal.label} size="md" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4">
        <div>
          <Fact k="State">
            <GrantStateTag grant={g} now={now} />
          </Fact>
          <Fact k="Scopes">
            <ScopeChips grant={g} />
          </Fact>
          <Fact k="Ticket">{g.ticket ? <Mono>{g.ticket}</Mono> : "none recorded"}</Fact>
          <Fact k="Granted"><WhenBy at={g.grantedAt} by={g.grantedBy} users={users} /></Fact>
          <Fact k="Expires">{g.expiresAt ? day(g.expiresAt) : "no expiry"}</Fact>
          {g.reviewedAt && <Fact k="Last reviewed"><WhenBy at={g.reviewedAt} by={g.reviewedBy} users={users} /></Fact>}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Note">
            <Input value={note} onChange={setNote} placeholder="Still on the team" />
          </Field>
          <Field label="Next review (if kept)">
            <DateInput label="Next review" value={next} onChange={setNext} />
          </Field>
        </div>
        <ReasonField />
          {problem && <Problem message={problem} />}
        <span className="flex flex-wrap justify-end gap-2">
          {isEnvSeedGrant(g.ticket) ? (
            <span className="self-center text-[11.5px] text-faint" data-env-seed>
              {ENV_SEED_LINE}
            </span>
          ) : (
            <Button size="sm" variant="solid" tone="err" permission="iam" loading={busy === "revoke"} disabled={Boolean(busy)} onClick={() => decide("revoke")}>
              Revoke
            </Button>
          )}
          <Button size="sm" variant="solid" tone="ok" permission="iam" loading={busy === "keep"} disabled={Boolean(busy)} onClick={() => decide("keep")}>
            Keep
          </Button>
        </span>
      </div>
    </DrillModal>
  );
}

/** The pending reviews by kind; a row opens its review. "Holder moved in Entra" lists the grants the directory sync flagged. */
export function ReviewList({ r, within, now, onOpen }: { r: Reviews; within: string; now: number; onOpen: (grant: Grant, kind: ReviewKind) => void }) {
  return (
  !r.due.length && !r.flagged.length && !r.expiring.length ? (
    <p className="text-[12px] text-dim">No review is pending in the next {within} days.</p>
  ) : (
    <div className="flex flex-col gap-4">
      {GROUPS.map((g) => {
        const list = r[g.kind];
        if (!list.length) return null;
        return (
          <section key={g.kind} className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface elev-1">
            <span className="flex items-center gap-2 border-b border-line bg-raise/40 px-4 py-1.5 text-[11px] font-medium text-faint">
              <Tag tone={g.tone}>{list.length}</Tag>
              {g.title}
            </span>
            {list.map((grant) => (
              <button key={grant.id} type="button" onClick={() => onOpen(grant, g.kind)} className="focusable flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-2.5 text-left last:border-0 hover:bg-raise/50">
                <span className="min-w-[160px] text-[12.5px] text-fg">{grant.principal.label}</span>
                <span className="text-[12px] text-dim">
                  {grant.app} · <Mono className="text-[11.5px]">{grant.role}</Mono>
                </span>
                <ScopeChips grant={grant} />
                <span className="grow" />
                <span className="tnum text-[11.5px] text-dim">{g.kind === "expiring" ? `expires ${day(grant.expiresAt)}` : grant.reviewDueAt ? `review ${day(grant.reviewDueAt)}` : ""}</span>
                <GrantStateTag grant={grant} now={now} />
              </button>
            ))}
          </section>
        );
      })}
    </div>
  )
  );
}
