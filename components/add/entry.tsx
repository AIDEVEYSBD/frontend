"use client";

import { useEffect, useState } from "react";
import { Card, CardHead, Chip, TableHead, TableRow, Button } from "../kit/primitives";
import { DrillModal } from "../drill";
import { RelTime } from "../kit/meta";
import { OnboardWizard } from "../onboard/wizard";
import type { What } from "../onboard/logic";
import { useSession } from "@/lib/use-session";
import { readRequests, readStart, refusalOf, type AddRequest, type Start } from "@/lib/api/add-requests";
import { ApiError } from "@/lib/api/http";
import { KIND_NAME } from "./flow";
import { AddWizard } from "./wizard";
import { RequestDialog, STATE_CHIP } from "./request-view";

/**
 * What the button opens. The service is asked what this person may start from; one with no such door gets the forms it does
 * serve. A chatbot, and an edit of something registered the older way, keep their own form.
 */
export function AddEntry({ start: what, name, edit, request, onClose, onDone }: {
  start?: What;
  /** The name to start from. */
  name?: string;
  edit?: { id: string; kind: "agent" | "application" };
  /** A request sent earlier, to edit. */
  request?: AddRequest;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const { can, session } = useSession();
  /** What they asked for themselves is decided alone only by a platform admin (controls.py `one_person`). */
  const alone = Boolean(session?.roles?.includes("platform_admin"));
  const [got, setGot] = useState<{ start: Start | null; error: string } | null>(null);
  const [chatbot, setChatbot] = useState<What | null>(what === "chatbot" || what === "rag" ? what : null);
  const [tick, setTick] = useState(0);
  /** The request just sent, opened to approve it. */
  const [review, setReview] = useState<AddRequest | null>(null);
  const older = Boolean(edit) || chatbot !== null;
  useEffect(() => {
    if (older) return;
    let live = true;
    readStart().then(
      (start) => live && setGot({ start, error: "" }),
      (e: unknown) => live && setGot({ start: null, error: refusalOf(e).error }),
    );
    return () => {
      live = false;
    };
  }, [older, tick]);
  if (review) return <RequestDialog id={review.id} onClose={() => onDone("")} onChanged={() => {}} />;
  if (older) return <OnboardWizard start={chatbot ?? what} edit={edit} onClose={onClose} onDone={onDone} />;
  if (!got || got.error)
    return (
      <DrillModal title="Add an app or agent" size="lg" onClose={onClose}>
        <div style={{ padding: "18px 22px", fontSize: 13, display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 10 }}>
          {got ? (
            <>
              <p role="alert" style={{ margin: 0, color: "var(--ar-err)" }}>
                {got.error}
              </p>
              <Button h={32} onClick={() => (setGot(null), setTick((t) => t + 1))}>
                Try again
              </Button>
            </>
          ) : (
            <p role="status" style={{ margin: 0, color: "var(--ar-text3)" }}>
              Getting the form ready…
            </p>
          )}
        </div>
      </DrillModal>
    );
  if (!got.start) return <OnboardWizard start={what} onClose={onClose} onDone={onDone} />;
  return (
    <AddWizard
      key={request?.id ?? "new"}
      start={got.start}
      what={what}
      name={name}
      edit={request}
      configures={can("configure")}
      approvesOwn={{ agent: alone && !got.start.two_person && can("configure") && can("approve"), webapp: alone && can("configure") && can("iam") }}
      onChatbot={setChatbot}
      onClose={onClose}
      onDone={onDone}
      onReview={setReview}
    />
  );
}

/** The requests this person can see: their team's own, and every waiting one for an approver. Empty where the service has none. */
export function useRequests(tick: number): { list: AddRequest[]; error: string } {
  const [got, setGot] = useState<{ list: AddRequest[]; error: string }>({ list: [], error: "" });
  useEffect(() => {
    let live = true;
    readStart()
      .then((s) => (s ? readRequests() : []))
      .then(
        (list) => live && setGot({ list, error: "" }),
        // Neither asks nor approves: there is no request for them to see, which is no error.
        (e: unknown) => live && setGot({ list: [], error: e instanceof ApiError && e.status === 403 ? "" : refusalOf(e).error }),
      );
    return () => {
      live = false;
    };
  }, [tick]);
  return got;
}

/** The waiting request a listed app belongs to: opening the app opens its request, where it is answered. */
export const waitingFor = (list: readonly AddRequest[], id: string): AddRequest | null => list.find((r) => r.state === "waiting" && [r.connect_ref, r.listed?.id, r.connect_ref && r.app_id].includes(id)) ?? null;

const T = "minmax(0,1.6fr) 150px minmax(0,1fr) minmax(0,1fr)";

/** The requests with no row of their own in the list below: a web app before it is approved, and what was refused. */
export function RequestsView({ list, error, shown, onOpen }: { list: readonly AddRequest[]; error: string; /** The ids listed below already. */ shown: ReadonlySet<string>; onOpen: (r: AddRequest) => void }) {
  const rows = list.filter((r) => r.state === "refused" || (r.state === "waiting" && !(r.connect_ref && (shown.has(r.app_id) || shown.has(r.connect_ref)))));
  if (error) return <p style={{ margin: 0, fontSize: 12.5, color: "var(--ar-err)" }}>The requests to add an app could not be read. {error}</p>;
  if (!rows.length) return null;
  return (
    <Card as="section" data-requests="">
      <CardHead title="Asked for, not approved yet" />
      <TableHead template={T} cols={[{ label: "Name" }, { label: "Kind" }, { label: "Status" }, { label: "Asked by" }]} />
      {rows.map((r) => (
        <TableRow key={r.id} template={T} onClick={() => onOpen(r)} title={`Open ${r.name}`}>
          <span style={{ fontSize: 13, fontWeight: 500, minWidth: 0, overflowWrap: "anywhere" }}>
            {r.name || r.id}
            {r.unreadable && <span data-unreadable="" style={{ display: "block", fontSize: 12, fontWeight: 400, color: "var(--ar-err)" }}>{r.unreadable}</span>}
          </span>
          <span style={{ fontSize: 12.5, color: "var(--ar-text2)" }}>{KIND_NAME[r.kind][0].toUpperCase() + KIND_NAME[r.kind].slice(1)}</span>
          <span>
            <Chip tone={STATE_CHIP[r.state].tone}>{STATE_CHIP[r.state].word}</Chip>
          </span>
          <span style={{ fontSize: 12.5, color: "var(--ar-text2)", minWidth: 0, overflowWrap: "anywhere" }}>
            {r.asked_by.name || r.asked_by.email || "could not be read"}
            {r.asked_at && (
              <>
                , <RelTime iso={r.asked_at} />
              </>
            )}
          </span>
        </TableRow>
      ))}
    </Card>
  );
}
