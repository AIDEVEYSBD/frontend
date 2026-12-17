export const UNKNOWN = "—";

export function known<T>(v: T | null | undefined, fmt: (v: T) => string): string {
  return v == null ? UNKNOWN : fmt(v);
}

export function serverStateText(running: number | null, waiting: number | null = 0): string {
  if (running == null) return "";
  const queued = Math.min(Math.max(0, waiting ?? 0), running);
  const going = running - queued;
  const runs = (n: number) => `${n} ${n === 1 ? "run" : "runs"}`;
  if (going > 0 && queued > 0) return `${going} running, ${queued} queued`;
  if (going > 0) return `${runs(going)} running`;
  return queued > 0 ? `${runs(queued)} queued` : "Idle";
}

function dayStart(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

export function whenOf(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const days = Math.round((dayStart(now) - dayStart(t)) / 86_400_000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  return new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

export function fmtElapsed(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const ss = String(r).padStart(2, "0");
  return h ? `${h}h ${String(m).padStart(2, "0")}m ${ss}s` : `${m}m ${ss}s`;
}

export function secondsBetween(from: string | null | undefined, to: string | null | undefined, now = Date.now()): number {
  if (!from) return 0;
  return Math.max(0, ((to ? Date.parse(to) : now) - Date.parse(from)) / 1000);
}

export function clockOf(iso: string | null | undefined): string {
  if (!iso) return UNKNOWN;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return UNKNOWN;
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, "0")).join(":");
}

export function money(n: number | null | undefined): string {
  if (n == null) return UNKNOWN;
  return `$${n.toFixed(2)}`;
}

export const int = (n: number | null | undefined) => (n == null ? UNKNOWN : n.toLocaleString("en-US"));

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
