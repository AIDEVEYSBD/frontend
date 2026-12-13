import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * A refresh for the inherited pages whose reads are not on the shell's `useResource` (guardian, policy changes, the control
 * room, the fleet and lockdown reads): `load` runs every `ms` while the tab is visible, asks nothing while it is hidden, and
 * asks once when the tab is shown again, so a returning person never reads a stale lockdown or fleet. The same rule as
 * `useResource`'s `pollMs` (components/shell/resource.ts). Returns the cleanup an effect gives back.
 *
 *   useEffect(() => { const cancel = soon(load); const stop = everyWhileVisible(load, 5000); return () => { cancel(); stop(); }; }, [load]);
 */
export function everyWhileVisible(load: () => void, ms: number): () => void {
  const hidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";
  const id = setInterval(() => {
    if (!hidden()) load();
  }, ms);
  const shown = () => {
    if (!hidden()) load();
  };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", shown);
  return () => {
    clearInterval(id);
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", shown);
  };
}

/** Whether the tab is shown now (true where there is no document: a server render draws the page as shown). */
export const pageShown = (): boolean => typeof document === "undefined" || document.visibilityState !== "hidden";

/**
 * Whether the tab is shown, kept up to date: for reads owned by other teams' hooks that take an `active` flag (useGates) and
 * for panels that poll on their own (the attention queue, the trigger queue's job list, a peer's drill-down), which the page
 * does not mount while hidden. Mounting again on return asks each read once.
 */
export function usePageVisible(): boolean {
  const [shown, setShown] = useState(pageShown);
  useEffect(() => {
    if (typeof document === "undefined") return;
    const changed = () => setShown(pageShown());
    document.addEventListener("visibilitychange", changed);
    return () => document.removeEventListener("visibilitychange", changed);
  }, []);
  return shown;
}

/** Its children only while the tab is shown: a panel that polls on its own timer asks nothing from a hidden tab. */
export function ShownOnly({ children }: { children: ReactNode }): ReactNode {
  return usePageVisible() ? children : null;
}

/** Where a panel draws its own dialogs (inline, not in a portal): anything that can be asked for an open one. */
export interface DialogBox {
  current: { querySelector?: (selector: string) => unknown } | null;
}

/**
 * Whether a panel the page mounts only while the tab is shown stays mounted (W3-security-ui-V1-02). While shown, yes. When the
 * tab is hidden, only if one of the panel's own dialogs is open inside `box` at that moment: a person who was typing a reason
 * finds the dialog and the reason on return. Such a panel keeps its own polling while hidden, until the tab is shown again; with
 * no dialog open it unmounts and asks nothing. Read during render, from the DOM the last commit left, because the render that
 * hides the panel is the one that would throw the dialog away.
 */
export function useShownOrDialogOpen(shown: boolean, box: DialogBox): boolean {
  const held = useRef(false);
  const was = useRef(shown);
  if (was.current !== shown) {
    held.current = !shown && Boolean(box.current?.querySelector?.('[role="dialog"]'));
    was.current = shown;
  }
  return shown || held.current;
}
