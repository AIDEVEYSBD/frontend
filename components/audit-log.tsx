"use client";

import { Suspense, useEffect, useState } from "react";
import { PageHeader } from "./section";
import { Card, CardHead } from "./kit/primitives";
import { Embedded, ViewSwitch, useView } from "./shell/views";
import { AccessLogView } from "./access-log";
import { DecisionsView } from "./access/decisions";
import { EventLine, type People } from "./identity-shared";
import { readUsers } from "@/lib/api/l2";
import { AuditChanges } from "./audit-changes";

/**
 * The audit log: one place for what was done and decided. Changes (access changes, approvals, configuration, sign-ins and
 * refusals, newest first), records opened (who read which run, pack, deliverable or document), and access checks (every
 * decision the check doors made for an app).
 */
const VIEWS = [
  { value: "changes", label: "Changes" },
  { value: "opened", label: "Records opened" },
  { value: "checks", label: "Access checks" },
] as const;
type View = (typeof VIEWS)[number]["value"];
const IDS = VIEWS.map((v) => v.value) as View[];

export function AuditLogPage() {
  return (
    <Suspense>
      <Body />
    </Suspense>
  );
}

function Body() {
  const [view, setView] = useView<View>(IDS, "view");
  return (
    <div className="flex w-full flex-col">
      <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-3 px-5 pt-7">
        <PageHeader title="Audit log">Every change, approval, record opened and access check, newest first.</PageHeader>
        <ViewSwitch label="Audit log" views={[...VIEWS]} value={view} onChange={setView} />
      </div>
      <Embedded.Provider value>
        {view === "changes" && <AuditChanges fallback={<Changes />} />}
        {view === "opened" && <AccessLogView />}
        {view === "checks" && <DecisionsView />}
      </Embedded.Provider>
    </div>
  );
}

/** The audit trail's latest events, as the people door answers them (GET /api/iam/users `events`). */
function Changes() {
  const [read, setRead] = useState<{ people: People | null; error: string }>({ people: null, error: "" });
  const [now] = useState(() => Date.now());
  useEffect(() => {
    let live = true;
    readUsers().then(
      (p) => live && setRead({ people: p as unknown as People, error: "" }),
      (e: Error) => live && setRead({ people: null, error: e.message || "the request failed" }),
    );
    return () => {
      live = false;
    };
  }, []);
  const { people, error } = read;
  const down = people?.store === "db unreachable";
  return (
    <div className="mx-auto w-full max-w-[1520px] px-5 py-5">
      <Card>
        <CardHead title="Changes" sub={people && !down ? `The latest ${people.events.length}` : undefined} />
        {!people && !error && <p className="px-[18px] py-3 text-[12.5px] text-faint">Reading the audit trail…</p>}
        {error && <p className="px-[18px] py-3 text-[12.5px] text-err">The audit trail could not be read: {error}</p>}
        {people && down && <p className="px-[18px] py-3 text-[12.5px] text-err">The audit trail could not be read: its store is not reachable.</p>}
        {people && !down && people.events.length === 0 && <p className="px-[18px] py-3 text-[12.5px] text-faint">Nothing has been recorded yet.</p>}
        {people && !down && people.events.map((e) => <EventLine key={e.id} event={e} now={now} />)}
      </Card>
    </div>
  );
}
