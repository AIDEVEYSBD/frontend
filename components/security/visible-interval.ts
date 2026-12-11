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
