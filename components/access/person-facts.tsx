"use client";

import { useEffect, useState } from "react";
import { Chip } from "../kit/primitives";
import { readUserById, type User } from "@/lib/api/access-ui";
import { getJson } from "@/lib/api/http";
import { readUsers as readSignInRegister } from "@/lib/api/l2";
import type { Session, SessionList } from "@/lib/api/pending";
import { day } from "./logic";
import { type Named, activityLine, activityOf, directoryAttributes, eventKind, eventText } from "./people-logic";
import { ago } from "../identity-shared";

/**
 * What Saros knows about one person beside their access, as the person's drawer shows it (manage/drawer.tsx): what the
 * directory says, their live sessions, and the audit events that name them.
 */

/**
 * What the directory says about the person, in one compact section: the attributes the directory sync mapped (plain
 * words, no ids), the groups their last sign-in carried (by name where a group holds access here, else counted), and
 * when they moved or left in the directory since their access was last reviewed.
 */
export function DirectoryFacts({ user, groupNames }: { user: User; groupNames: Record<string, string> }) {
  const [groups, setGroups] = useState<string[] | null>(null);
  useEffect(() => {
    let live = true;
    void readUserById(user.id).then((r) => live && setGroups(r.state === "ok" ? (r.data.groupsSeen ?? []) : null));
    return () => {
      live = false;
    };
  }, [user.id]);
  const attrs = directoryAttributes(user.entra ?? null);
  const named = (groups ?? []).map((g) => groupNames[g]).filter(Boolean);
  const others = (groups ?? []).length - named.length;
  if (!attrs.length && !(groups ?? []).length && !user.reviewFlag) return null;
  return (
    <section className="flex flex-col gap-1.5 rounded-lg border border-line px-3 py-2.5" data-directory="">
      <h3 className="m-0 text-[13px] font-semibold">From the directory</h3>
      {user.reviewFlag && <p className="m-0 text-[12.5px] text-warn">They moved or left in the directory since their access was last reviewed: check it still fits.</p>}
      {attrs.length > 0 && <p className="m-0 text-[12.5px] text-dim">{attrs.join(" · ")}</p>}
      {groups && groups.length > 0 && (
        <p className="m-0 text-[12.5px] text-dim">
          Groups at their last sign-in: {[...named, ...(others ? [`${others} other${others === 1 ? "" : "s"}`] : [])].join(", ")}
        </p>
      )}
    </section>
  );
}

/** The person's live sessions (GET /api/sessions, theirs only). */
export function Sessions({ sub }: { sub: string }) {
  const [read, setRead] = useState<{ list: Session[] | null; error: string }>({ list: null, error: "" });
  useEffect(() => {
    let live = true;
    getJson<SessionList>("/api/sessions").then(
      (d) => live && setRead({ list: (d?.sessions ?? []).filter((s) => s.principal?.id === sub && !(s as { ended_at?: string | null }).ended_at), error: "" }),
      (e: Error) => live && setRead({ list: null, error: e.message }),
    );
    return () => {
      live = false;
    };
  }, [sub]);
  return (
    <section className="flex flex-col gap-2">
      <h3 className="m-0 text-[13px] font-semibold">Sessions</h3>
      {read.error && <p className="text-[12.5px] text-err">Their sessions could not be read: {read.error}</p>}
      {!read.list && !read.error && <p className="text-[12.5px] text-faint">Reading their sessions…</p>}
      {read.list && !read.list.length && <p className="text-[12.5px] text-faint">No live session.</p>}
      {read.list?.map((s) => (
        <div key={s.id} className="flex flex-wrap gap-x-3 text-[12.5px] text-dim">
          <span className="text-fg">{s.target?.name || "Saros"}</span>
          <span>through {s.client?.name || "a browser"}</span>
          <span>since {day(s.started_at)}</span>
        </div>
      ))}
    </section>
  );
}

/** At most this many of the events that name them are listed. */
const ACTIVITY_SHOWN = 25;

/**
 * The person's activity: the newest audit events (GET /api/iam/users `events`) that name them, as something they did or
 * something done to them. Its own read, so a failure shows here, never as "none".
 */
export function ActivitySection({ person }: { person: Named }) {
  const [read, setRead] = useState<{ answer: unknown } | { error: string } | null>(null);
  const [now] = useState(() => Date.now());
  useEffect(() => {
    let live = true;
    readSignInRegister().then(
      (answer) => live && setRead({ answer }),
      (e: Error) => live && setRead({ error: e.message || "the request failed" }),
    );
    return () => {
      live = false;
    };
  }, []);
  const a = activityOf(read, person);
  return (
    <section className="flex flex-col gap-2" data-activity="">
      <h3 className="m-0 text-[13px] font-semibold">Activity</h3>
      {a.state === "reading" && <p className="m-0 text-[12.5px] text-faint">Reading the audit trail…</p>}
      {a.state === "error" && <p role="alert" className="m-0 text-[12.5px] text-err">{a.text}</p>}
      {a.state === "ok" && <p className="m-0 text-[12px] text-dim">{activityLine(a)}{a.mine.length > ACTIVITY_SHOWN ? ` The newest ${ACTIVITY_SHOWN} are listed.` : ""}</p>}
      {a.state === "ok" &&
        a.mine.slice(0, ACTIVITY_SHOWN).map((e) => {
          const k = eventKind(e.kind);
          return (
            <div key={e.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px]">
              <Chip tone={k.tone}>{k.word}</Chip>
              <span className="min-w-0 grow truncate text-fg">{eventText(e)}</span>
              <span className="shrink-0 text-[11.5px] text-faint" title={e.at}>
                {ago(e.at, now)}
              </span>
            </div>
          );
        })}
    </section>
  );
}
