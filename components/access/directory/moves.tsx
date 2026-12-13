"use client";

import { useState } from "react";
import { Button, Mono, Status } from "../../ui";
import { Pick } from "../../select";
import { DrillModal } from "../../drill";
import { changeUser, readDirectoryMoves, unavailableText, type DirectoryMove } from "@/lib/api/access-ui";
import { whenText } from "@/lib/lifecycle";
import { Answered, Fact, Problem, RowOpen, useRead } from "../parts";
import { ReasonField, useReason } from "../editor/reason";

/**
 * Directory -> Flagged moves and leavers (api/directory.md `GET /api/directory/moves`): people whose mapped attributes moved in
 * Entra, and leavers the sync disabled, each with their live grants. A row opens a modal with Go to page (the user). Clearing a
 * flag is the reviewer's act through authz (`PATCH /api/authz/users/{id}` `review_flag: false`, the address the move names);
 * revoking stays a person's decision in Grants. The sync itself never creates, widens or revokes a grant.
 */
export function MovesCard({ onChanged }: { onChanged: (text: string) => void }) {
  const [state, setState] = useState<"open" | "cleared">("open");
  const { read, reload } = useRead(() => readDirectoryMoves(state), [state]);
  const [open, setOpen] = useState<DirectoryMove | null>(null);
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-line bg-surface px-5 py-4 elev-1" data-directory-moves>
      <header className="flex flex-wrap items-center gap-3">
        <h2 className="text-[14px] font-semibold text-fg">Moves and leavers</h2>
        <span className="text-[11.5px] text-faint">The sync flags people for review; it never changes grants.</span>
        <span className="grow" />
        <span className="w-[140px]">
          <Pick value={state} onChange={setState} options={[{ value: "open", label: "To review" }, { value: "cleared", label: "Reviewed" }]} aria-label="Moves to show" />
        </span>
      </header>
      <Answered read={read} what="The flagged moves could not be read" compact>
        {(d) => <MovesTable items={d.items} state={state} onOpen={setOpen} />}
      </Answered>
      {open && (
        <MoveModal
          move={open}
          onClose={() => setOpen(null)}
          onCleared={(text) => {
            setOpen(null);
            onChanged(text);
            reload();
          }}
        />
      )}
    </section>
  );
}

/** What moved, in a few words. */
export function movedText(m: DirectoryMove): string {
  if (m.kind === "leaver") return m.after === "disabled" ? "turned off in Entra" : "left Entra";
  if (m.kind === "active_again") return "on again in Entra (stays disabled until a person decides)";
  return `${m.attribute}: ${m.before ?? "none"} → ${m.after ?? "none"}`;
}

export function MovesTable({ items, state, onOpen }: { items: DirectoryMove[]; state: "open" | "cleared"; onOpen: (m: DirectoryMove) => void }) {
  if (!items.length) return <p className="text-[12.5px] text-dim" data-moves-empty>{state === "open" ? "No moves flagged." : "No reviewed moves yet."}</p>;
  return (
    <table className="w-full text-left text-[12.5px]">
      <thead className="text-[11px] tracking-wide text-faint uppercase">
        <tr>
          <th className="py-1.5 pr-3 font-medium">Person</th>
          <th className="py-1.5 pr-3 font-medium">What Entra shows</th>
          <th className="py-1.5 pr-3 font-medium">Seen</th>
          <th className="py-1.5 pr-3 font-medium">Account</th>
          <th className="py-1.5 font-medium">Live grants</th>
        </tr>
      </thead>
      <tbody>
        {items.map((m) => (
          <tr key={m.id} className="border-t border-line" data-move={m.kind}>
            <td className="py-1.5 pr-3">
              <RowOpen label={`Open the move of ${m.person.name || m.person.user_id}`} onOpen={() => onOpen(m)}>
                {m.person.name || m.person.user_id}
              </RowOpen>
            </td>
            <td className="py-1.5 pr-3">{movedText(m)}</td>
            <td className="py-1.5 pr-3 text-dim">{whenText(m.seen_at)}</td>
            <td className="py-1.5 pr-3">{m.user_state === "disabled" ? <Status tone="err">disabled</Status> : <span className="text-dim">{m.user_state ?? "unknown"}</span>}</td>
            <td className="py-1.5 font-mono text-[11.5px]">{m.live_grants.length}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The user page a move's Go to page opens. */
export const userHref = (userId: string) => `/access/users?user=${encodeURIComponent(userId)}`;

export function MoveModal({ move: m, onClose, onCleared }: { move: DirectoryMove; onClose: () => void; onCleared: (text: string) => void }) {
  const { reason, used } = useReason();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const clear = async () => {
    setBusy(true);
    setProblem("");
    const r = await changeUser(m.person.user_id, { review_flag: false }, reason);
    setBusy(false);
    if (r.state === "ok") {
      used();
      onCleared(`Review flag cleared for ${m.person.name || m.person.user_id}. Their grants are unchanged.`);
    } else setProblem(r.state === "unavailable" ? unavailableText(r) : r.message);
  };
  return (
    <DrillModal title={m.person.name || m.person.user_id} subtitle={movedText(m)} size="md" href={userHref(m.person.user_id)} onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4" data-move-modal={m.id}>
        <div>
          <Fact k="What">{movedText(m)}</Fact>
          <Fact k="Seen">{whenText(m.seen_at)}</Fact>
          <Fact k="Account">{m.user_state ?? "unknown"}</Fact>
          <Fact k="Review">{m.state === "open" ? "to review" : "reviewed"}</Fact>
        </div>
        <div className="flex flex-col gap-1 text-[12.5px]" data-live-grants>
          <span className="font-medium text-fg">Live grants ({m.live_grants.length})</span>
          {m.live_grants.length ? (
            m.live_grants.map((g) => (
              <Mono key={g} className="text-[11.5px]">
                {g}
              </Mono>
            ))
          ) : (
            <span className="text-dim">None.</span>
          )}
          <span className="text-[12px] text-dim">Revoking is a person&apos;s decision, in Grants.</span>
        </div>
        {m.state === "open" && <ReasonField />}
        {problem && <Problem message={problem} />}
        {m.state === "open" && (
          <span className="flex justify-end">
            <Button size="sm" variant="solid" tone="ink" permission="iam" loading={busy} onClick={clear}>
              Clear the review flag
            </Button>
          </span>
        )}
      </div>
    </DrillModal>
  );
}
