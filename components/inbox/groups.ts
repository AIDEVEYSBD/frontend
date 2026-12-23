/**
 * Requests that belong to one onboarding, shown and approved as one. An AI onboarding asks for the workload's approval and
 * its use case's (each its own inbox item); a sign-in app's set-up arrives as one request already. The items are grouped
 * by the workload they belong to; one press approves each part in turn through its own inbox answer, stops at the first
 * refusal, and a second press finishes the rest. A part the person may not take names who can. Pure but for the answer
 * function it is handed.
 */
import type { BundleRead, BundleStep } from "../onboarding/logic";
import { isOverdue, viewOf, type InboxItem } from "./model";

export interface Group {
  key: string;
  /** What the group is about: the workload's name. */
  name: string;
  /** The workload it belongs to, when it is one (its bundle is read by it). */
  workload: string | null;
  items: InboxItem[];
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** The workload an item belongs to, when it is part of one's onboarding: the workload's own approval, or its use case's. */
export function workloadOf(i: Pick<InboxItem, "kind" | "subject" | "detail">): string | null {
  if (i.kind === "workload" || i.kind === "attachment") return i.subject.id || null;
  if (i.kind === "use_case") return str(i.detail.workload) || null;
  // An onboarding that joins an existing use case asks for the binding of the workload to it.
  if (i.kind === "use_case_binding") return str(obj(i.detail.workload).id) || i.subject.id || null;
  // A sign-in app's set-up names the workload it is for, when it is one (POST /api/authz/apps/setup `workload_id`).
  if (i.kind === "grant") {
    const s = obj(i.detail.subject);
    if (s.call === "setup_app") return str(obj((s.args as unknown[] | undefined)?.[0]).workload_id) || null;
  }
  return null;
}

/** The items as groups, in the order given: those of one workload together (first seen first), every other item alone. */
export function groupItems(items: readonly InboxItem[]): Group[] {
  const out: Group[] = [];
  const at = new Map<string, Group>();
  for (const i of items) {
    const w = workloadOf(i);
    if (!w) {
      out.push({ key: `${i.kind}:${i.id}`, name: i.subject.name, workload: null, items: [i] });
      continue;
    }
    const k = `workload:${w}`;
    const g = at.get(k);
    if (g) {
      g.items.push(i);
      if (i.kind === "workload" || i.kind === "attachment") g.name = i.subject.name || g.name;
    } else {
      const made: Group = { key: k, name: i.kind === "use_case" ? w : i.subject.name || w, workload: w, items: [i] };
      at.set(k, made);
      out.push(made);
    }
  }
  return out;
}

/**
 * The groups a view of the inbox shows: every waiting item grouped first, then a group is under "Mine to answer" when any
 * part is this person's to take (so an onboarding whose use case needs someone else still shows as one item, naming who),
 * and under "Waiting on others" when none is. Kind and search match a group when any part matches.
 */
export function groupsFor(items: readonly InboxItem[], view: "mine" | "others", keep: (i: InboxItem) => boolean): Group[] {
  return groupItems(items).filter((g) => {
    const mine = g.items.some((i) => viewOf(i) === "mine");
    return (view === "mine" ? mine : !mine) && g.items.some(keep);
  });
}

/**
 * The groups the Overdue view shows: every waiting group, yours or others', with a part whose deadline has passed and
 * that matches the kind and search (`keep`). Each row still says whether it is yours to answer.
 */
export function overdueGroups(items: readonly InboxItem[], now: number, keep: (i: InboxItem) => boolean): Group[] {
  return groupItems(items).filter((g) => g.items.some((i) => isOverdue(i, now) && keep(i)));
}

/** The bundle step an item answers. */
export function stepOf(i: Pick<InboxItem, "kind" | "id">, b: BundleRead | null): BundleStep | null {
  if (!b) return null;
  if (i.kind === "workload" || i.kind === "attachment") return b.steps.find((s) => s.step === "workload_approval") ?? null;
  if (i.kind === "use_case" || i.kind === "use_case_binding")
    return b.steps.find((s) => s.step === "use_case_approval" || s.step === "use_case_binding_approval") ?? null;
  return null;
}

/** The order parts are approved in: the bundle's own step order when it is read, else the workload before its use case. */
export function inTurn(items: readonly InboxItem[], b: BundleRead | null): InboxItem[] {
  const rank = (i: InboxItem) => {
    const s = stepOf(i, b);
    if (s && b) return b.steps.indexOf(s);
    return i.kind === "workload" || i.kind === "attachment" || i.kind === "grant" ? 0 : i.kind === "use_case" || i.kind === "use_case_binding" ? 1 : 2;
  };
  return [...items].sort((a, c) => rank(a) - rank(c));
}

const PERMISSION_WORDS: Record<string, string> = {
  configure: "someone who may approve agents and applications",
  approve: "someone who may approve use cases",
  iam: "a second access admin",
};

/** Who must take a part this person may not: the bundle's people who could take it now, else the permission in words. */
export function whoMust(i: Pick<InboxItem, "kind" | "id" | "permission" | "why_not" | "nobody_why">, b: BundleRead | null): string {
  const s = stepOf(i, b);
  if (s && s.eligible.length) return `${s.eligible.join(", ")} can approve this part.`;
  if (s?.blocked_by) return `Nobody can approve this part yet: ${s.blocked_by}.`;
  const why = i.why_not ? `${i.why_not[0].toUpperCase()}${i.why_not.slice(1)}. ` : "";
  return `${why}It needs ${PERMISSION_WORDS[s?.permission ?? i.permission] ?? "another approver"}.`;
}

export type PartState = { state: "waiting" } | { state: "approved" } | { state: "failed"; message: string } | { state: "not yours"; who: string } | { state: "not tried" };

export interface Outcome {
  ok: boolean;
  message?: string;
}

/**
 * Approve each part in turn. Parts already approved (by an earlier press) are left as they are; a part this person may not
 * take is named with who can and skipped; the first refusal stops the turn, and what is after it is "not tried", so a
 * second press finishes the rest.
 */
export async function approveInTurn(
  parts: readonly InboxItem[],
  states: Readonly<Record<string, PartState>>,
  b: BundleRead | null,
  answer: (i: InboxItem) => Promise<Outcome>,
  onEach?: (id: string, s: PartState) => void,
): Promise<Record<string, PartState>> {
  const out: Record<string, PartState> = { ...states };
  const put = (i: InboxItem, s: PartState) => {
    out[i.id] = s;
    onEach?.(i.id, s);
  };
  let stopped = false;
  for (const i of inTurn(parts, b)) {
    if (out[i.id]?.state === "approved") continue;
    if (stopped) {
      put(i, { state: "not tried" });
      continue;
    }
    if (i.can_answer === false) {
      put(i, { state: "not yours", who: whoMust(i, b) });
      continue;
    }
    const r = await answer(i);
    if (r.ok) put(i, { state: "approved" });
    else {
      put(i, { state: "failed", message: r.message || "Refused." });
      stopped = true;
    }
  }
  return out;
}

/** The one line the dialog closes with: all done, or what went through and what is left. */
export function turnLine(parts: readonly InboxItem[], states: Readonly<Record<string, PartState>>): string {
  const done = parts.filter((p) => states[p.id]?.state === "approved").length;
  const others = parts.filter((p) => states[p.id]?.state === "not yours").length;
  const left = parts.length - done - others;
  if (done === parts.length) return "Every part is approved.";
  if (!left) return `${done} of ${parts.length} approved; the rest needs someone else.`;
  return `${done} of ${parts.length} approved. Press Approve again to finish the rest.`;
}
