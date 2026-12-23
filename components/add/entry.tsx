"use client";

import { useEffect, useState } from "react";
import { Card, CardHead, Chip, TableHead, TableRow, Button } from "../kit/primitives";
import { DrillModal } from "../drill";
import { RelTime } from "../kit/meta";
import { OnboardWizard } from "../onboard/wizard";
import type { What } from "../onboard/logic";
import { useSession } from "@/lib/use-session";
import type { SessionInfo } from "@/lib/use-session";
import { readRequests, readStart, refusalOf, type AddRequest, type Start } from "@/lib/api/add-requests";
import { KIND_NAME } from "./flow";
import { AddWizard } from "./wizard";
import { RequestDialog, STATE_CHIP } from "./request-view";

/** The right to ask, by the name the session lists it under. A service without it never lists it. */
const ASK = "request";

/** Whether this person may add an app or agent, or ask to: what decides if the button is drawn at all. */
export function mayAdd(session: SessionInfo | null): boolean {
  const held: readonly string[] = session?.permissions ?? [];
  return held.includes("configure") || held.includes("iam") || held.includes(ASK);
}

/** What the button says: admins onboard; everyone else adds their own team's app. */
export function addLabel(session: SessionInfo | null): string {
  const held: readonly string[] = session?.permissions ?? [];
  return held.includes("configure") || held.includes("iam") ? "Onboard" : "Add your app";
}

export const NO_RIGHT_LINE = "To add an app or agent, ask a platform admin.";

/**
 * What the button opens. The service is asked what this person may start from; one with no such door gets the forms it does
 * serve. A chatbot, and an edit of something registered the older way, keep their own form.
 */
export function AddEntry({ start: what, edit, request, onClose, onDone, onReview }: {
  start?: What;
  edit?: { id: string; kind: "agent" | "application" };
  /** A request sent earlier, to edit. */
  request?: AddRequest;
  onClose: () => void;
  onDone: (text: string) => void;
  onReview: (r: AddRequest) => void;
}) {
  const { session, can } = useSession();
  const [got, setGot] = useState<{ start: Start | null; error: string } | null>(null);
  const [chatbot, setChatbot] = useState<What | null>(what === "chatbot" || what === "rag" ? what : null);
  const [tick, setTick] = useState(0);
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
      edit={request}
      chatbots={can("configure")}
      listedAllowed={Boolean(session?.permissions.includes("configure"))}
      onChatbot={setChatbot}
      onClose={onClose}
      onDone={onDone}
      onReview={onReview}
    />
  );
}

/** The requests this person can see that are not approved yet: their team's own, and every waiting one for an approver. */
export function RequestsCard({ tick, onOpen }: { tick: number; onOpen: (r: AddRequest) => void }) {
  const [got, setGot] = useState<{ list: AddRequest[]; error: string }>({ list: [], error: "" });
  useEffect(() => {
    let live = true;
    readStart()
      .then((s) => (s ? readRequests() : []))
      .then(
        (list) => live && setGot({ list, error: "" }),
        (e: unknown) => live && setGot({ list: [], error: refusalOf(e).error }),
      );
    return () => {
      live = false;
    };
  }, [tick]);
  return <RequestsView list={got.list} error={got.error} onOpen={onOpen} />;
}

const T = "minmax(0,1.6fr) 150px minmax(0,1fr) minmax(0,1fr)";

export function RequestsView({ list, error, onOpen }: { list: readonly AddRequest[]; error: string; onOpen: (r: AddRequest) => void }) {
  const rows = list.filter((r) => r.state !== "approved" && r.state !== "withdrawn");
  if (error) return <p style={{ margin: 0, fontSize: 12.5, color: "var(--ar-err)" }}>The requests to add an app could not be read. {error}</p>;
  if (!rows.length) return null;
  return (
    <Card as="section" data-requests="">
      <CardHead title="Asked for, not approved yet" />
      <TableHead template={T} cols={[{ label: "Name" }, { label: "Kind" }, { label: "Status" }, { label: "Asked by" }]} />
      {rows.map((r) => (
        <TableRow key={r.id} template={T} onClick={() => onOpen(r)} title={`Open ${r.name}`}>
          <span style={{ fontSize: 13, fontWeight: 500, minWidth: 0, overflowWrap: "anywhere" }}>{r.name}</span>
          <span style={{ fontSize: 12.5, color: "var(--ar-text2)" }}>{KIND_NAME[r.kind][0].toUpperCase() + KIND_NAME[r.kind].slice(1)}</span>
          <span>
            <Chip tone={STATE_CHIP[r.state].tone}>{STATE_CHIP[r.state].word}</Chip>
          </span>
          <span style={{ fontSize: 12.5, color: "var(--ar-text2)", minWidth: 0, overflowWrap: "anywhere" }}>
            {r.asked_by.name || r.asked_by.email}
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

export { RequestDialog };
