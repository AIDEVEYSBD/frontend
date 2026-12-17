export function pluralWord(n: number, one: string, many = `${one}s`): string {
  return n === 1 ? one : many;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString("en-US")} ${pluralWord(n, one, many)}`;
}

const SEP = /(?<=[-_/.:@ ])/;

export function tailOf(name: string, tailMax = 18): string {
  if (name.length <= 1) return name;
  const parts = name.split(SEP);
  if (parts.length > 1) {
    let tail = parts[parts.length - 1];
    for (let i = parts.length - 2; i > 0; i--) {
      if (parts[i].length + tail.length > tailMax) break;
      tail = parts[i] + tail;
    }
    return tail;
  }
  return name.slice(-Math.min(tailMax, Math.ceil(name.length / 2)));
}

export function distinctTails(names: string[], minShared = 6): string[] {
  const shared = (a: string, b: string) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; };
  return names.map((n, i) => {
    let best = 0;
    names.forEach((m, j) => { if (j !== i && m !== n) best = Math.max(best, shared(n, m)); });
    if (best < minShared || best >= n.length) return tailOf(n);
    let cut = best;
    while (cut > 0 && !/[-_/.:@ ]/.test(n[cut - 1])) cut--;
    const tail = n.slice(cut > 0 ? cut : best);
    return tail.length > 0 && tail.length < n.length ? tail : tailOf(n);
  });
}

export function splitName(name: string, tail?: string): { head: string; tail: string } {
  const t = tail && name.endsWith(tail) ? tail : tailOf(name);
  return { head: name.slice(0, name.length - t.length), tail: t };
}

const ABS = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZoneName: "short",
});
const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const DAY_YEAR = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

export function absoluteTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  return Number.isFinite(t) ? ABS.format(new Date(t)) : "";
}

export function relativeTime(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const s = Math.floor((now - t) / 1000);
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${plural(h, "hour")} ago`;
  const d = Math.floor(h / 24);
  if (d === 1) return "yesterday";
  if (d < 30) return `${d} days ago`;
  const date = new Date(t);
  return date.getFullYear() === new Date(now).getFullYear() ? DAY.format(date) : DAY_YEAR.format(date);
}
