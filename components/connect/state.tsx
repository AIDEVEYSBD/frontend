"use client";

import type { ConnectPage, Standing } from "@/lib/api/connect";
import { Button, Chip, type ChipTone } from "../kit/primitives";
import { exact } from "./parts";
import { useConnectPage } from "./use-page";

/** "Saros is ready" is said only when the service answers `ready`: approved, a model it may call, and a key that can be made. */
export const READY = "Saros is ready for this app. Next step: its team connects it.";

/** Whether an app is connected, in words. Not connected is grey: nothing is wrong with it. Null for a retired app. */
export function standingWords(s: Standing, signin: boolean): { tone: ChipTone; word: string; said: string } | null {
  if (s.state === "retired") return null;
  if (s.moved && s.last_at && !s.stops) return movedWords(s.moved);
  if (s.state === "working") return { tone: "ok", word: "Connected and working", said: `${signin ? "Last sign-in" : "Last call answered"} ${exact(s.last_at)}.` };
  const left = s.stops ? `${s.stops} ${s.stops === 1 ? "thing" : "things"} to settle before this app works.` : "";
  // It was connected and something stops it now: that is not "not connected".
  if (s.last_at && s.stops) return { tone: "warn", word: "Stopped", said: left };
  if (s.last_at) return { tone: "neutral", word: s.key_unused ? "Not connected yet" : "Not connected", said: s.key_unused ? "Its new key hasn't been used." : "None of its keys works now." };
  return { tone: "neutral", word: "Not connected", said: s.state === "ready" ? READY : left || "Saros has answered no call of it yet." };
}

const movedWords = (at: string) => ({ tone: "neutral" as const, word: "Not connected yet", said: `It hasn't come from its new place since it was moved ${exact(at)}. Its key stays the same.` });

/** The same, for a page: an app that came with its current key and has run nothing yet is connected, as its Test says. */
export function pageWords(page: ConnectPage): ReturnType<typeof standingWords> {
  const came = page.last_connection;
  if (page.standing.state === "ready" && came && page.standing.moved) return movedWords(page.standing.moved);
  if (page.standing.state === "ready" && came) return { tone: "ok", word: "Connected", said: `It last came with its current key ${exact(came.at)}. No run or model call yet.` };
  return standingWords(page.standing, page.app.sort === "signin");
}

/** One line on an app's record: whether it is connected, and the way to its Connect tab. `version`: see useConnectPage. */
export function ConnectState({ reference, version, onConnect }: { reference: string; version?: unknown; onConnect: () => void }) {
  const { page, error } = useConnectPage(reference, version);
  if (error) return <p className="m-0 text-[12.5px] text-err">Whether it is connected could not be read. {error}</p>;
  const w = page && pageWords(page);
  if (!w) return null;
  return (
    <div data-connect-state={page.standing.state} className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <Chip tone={w.tone}>{w.word}</Chip>
      <span className="min-w-0 text-[12.5px] text-dim">{w.said}</span>
      <Button h={32} variant={page.standing.state === "ready" && !page.last_connection ? "primary" : "secondary"} onClick={onConnect}>
        Open Connect
      </Button>
    </div>
  );
}
