/**
 * Copy and Test on an app's Connect page: where it runs, its one block, and the command that tests it. The block's text holds the
 * app's key. It is in one answer only, to a POST that nothing caches; `makeBlock` hands it to the caller and keeps nothing.
 */
import type { ConnectPage, Who } from "./connect";
import { getJson, sendJson } from "./http";

export type Placement = "cluster" | "elsewhere";
export type StopOld = "now" | "in_24_hours";

export interface BlockLine {
  name: string;
  from: string;
  /** Null for the key, and for a value Saros does not know: `unset` and `who` then say why, and who sets it. */
  value: string | null;
  said: string;
  required: boolean;
  unset: string | null;
  who: Who | null;
  /** A platform admin may fill it in here. */
  fill: boolean;
}
export interface MissingLine {
  name: string;
  said: string;
  who: Who | null;
}
export interface ChangedLine {
  name: string;
  value: string | null;
  was: string | null;
  /** The whole line, ready to paste. */
  text: string | null;
}
export interface BlockView {
  placement: Placement | null;
  placement_at: string | null;
  placement_by: string | null;
  lines: BlockLine[];
  missing: MissingLine[];
  complete: boolean;
  /** What the last change of place changed. */
  changed: ChangedLine[];
  file_name: string;
  note: string | null;
  key_at: string | null;
  /** The script that puts the block in place, as the app's guide writes it. */
  script?: string | null;
  last_made: { at: string; by: string | null } | null;
}
export interface MadeBlock {
  text: string;
  file_name: string;
  script?: string | null;
  key_id: string;
  once: true;
  complete: boolean;
  missing: MissingLine[];
  old_stops_at: string | null;
  replaced: number;
}
export interface OneCommand {
  command: string | null;
  uses: string | null;
  missing: MissingLine[];
}

const at = (ref: string, rest = "") => `/api/connect/apps/${encodeURIComponent(ref)}${rest}`;

export const setPlacement = (ref: string, placement: Placement) => sendJson<{ placement: Placement; changed: ChangedLine[] }>("PUT", at(ref, "/placement"), { placement });
export const makeBlock = (ref: string, stopOld: StopOld) => sendJson<MadeBlock>("POST", at(ref, "/block"), { stop_old: stopOld });
export const setLine = (ref: string, name: string, value: string) => sendJson<{ block: BlockView }>("PUT", at(ref, "/line"), { name, value });
export const readCommand = (ref: string) => getJson<OneCommand>(at(ref, "/command"), { scope: "app" });

/** Save the block from memory. No request is made and nothing is kept: the file's address is dropped at once. */
export function saveBlock(text: string, fileName: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The block as it may stand on a screen: dots in place of the key, found by its line's name and by how every key starts. */
export const hideKey = (text: string, names: readonly string[]): string =>
  text
    .split("\n")
    .map((l) => (names.some((n) => l.startsWith(`${n}=`)) ? `${l.slice(0, l.indexOf("=") + 1)}${"•".repeat(24)}` : l))
    .join("\n")
    .replace(/af(?:att|app|k)_[\w-]+/g, "•".repeat(24));

/** The lines to change in an app that already has its block; none when it has no block, or got a new one since. */
export function linesToChange(page: ConnectPage): ChangedLine[] {
  const b = page.block;
  if (!b?.last_made || !b.placement_at || new Date(b.last_made.at) >= new Date(b.placement_at)) return [];
  return b.changed;
}
