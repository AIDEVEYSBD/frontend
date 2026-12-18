"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { getJson, isAbort, type ApiError } from "@/lib/api/client";
import { useSession } from "@/lib/use-session";
import { Button, Chip, SearchField, Segmented, TableHead, TableRow } from "./kit/primitives";
import { RelTime } from "./kit/meta";
import { DrillModal } from "./drill";

/**
 * Google's models and prices (GET /api/models/prices): every model each configured Vertex AI endpoint lists at its own location,
 * with every rate Google's price list gives for a call to it there, the list item each came from, and why each missing one is
 * missing. The service reads both lists on its own schedule. A rate Google's list gives none of comes from Saros's shipped price
 * list (source "shipped": Google's list or partner pricing page as read when Saros was built, or an estimate from OpenRouter's
 * price) and is always named so, never as Google's. A row opens the model.
 */

export interface Rate {
  usd: number;
  item: string;
  sku: string;
  effective: string;
  /** "shipped": from Saros's shipped price list, not Google's last read. */
  source?: string;
  /** For a shipped rate: google_list, google_page or estimate. */
  basis?: string;
}
export interface Listed {
  endpoint: string;
  location: string;
  model: string;
  stage: string;
  name: string;
  note: string;
  rates: Partial<Record<Field, Rate>>;
  long_threshold: { tokens: number; item: string } | null;
  missing: Record<string, string>;
  reason: string;
  offered: boolean;
  /** When Google's lists were read; null for a model only Saros's shipped list prices. */
  read_at: string | null;
  /** The rates taken from Saros's shipped list. */
  shipped?: string[];
  /** Why Google's own list prices it not, when the shipped list does. */
  google_reason?: string | null;
}
export interface Answer {
  source?: string;
  every_hours?: number;
  read?: { started_at: string; ok: boolean; error: string | null; by: string } | null;
  last_good_read_at?: string | null;
  next_read_at?: string | null;
  models?: Listed[];
  /** The day Saros's shipped price list was built. */
  shipped_built?: string;
  /** Why Google's price list could not be read, when the answer says so outside its last read. */
  error?: string | null;
  /** Offered models with a rate Google's list does not give: charged at full price, with no discount, until a person sets it. */
  full_price?: { model: string; endpoint: string; rates: string[] }[];
}
type Field = "price_in" | "price_out" | "price_cached_in" | "price_cache_write" | "long_in" | "long_out" | "long_cached_in";
type Show = "all" | "offered" | "gaps";

const LABEL: Record<string, string> = {
  price_in: "Input",
  price_out: "Output",
  price_cached_in: "Cached input",
  price_cache_write: "Cache write (5 min)",
  long_in: "Long-prompt input",
  long_out: "Long-prompt output",
  long_cached_in: "Long-prompt cached input",
  long_threshold: "Long prompt from",
  thinking_out: "Thinking output",
};
const ORDER: Field[] = ["price_in", "price_out", "price_cached_in", "price_cache_write", "long_in", "long_out", "long_cached_in"];
const T = "minmax(220px,1.6fr) 120px 78px 78px 92px 120px 110px";

/** Dollars per million tokens as the list gives them: cents above a dollar, up to four places below. */
const usd = (n: number) => `$${n >= 1 ? n.toFixed(2) : String(Number(n.toFixed(4)))}`;
const RATE_WORDS: Record<string, string> = {
  price_cached_in: "cached input",
  price_cache_write: "cache writes",
  long_in: "long-prompt input",
  long_out: "long-prompt output",
  long_cached_in: "long-prompt cached input",
  long_threshold: "long-prompt threshold",
  long_context: "long prompts",
  long_cache_write: "long-prompt cache writes",
};
const BASIS: Record<string, string> = {
  google_list: "Google's price list",
  google_page: "Google's partner pricing page",
  estimate: "an estimate from OpenRouter's price",
};
/** Where a rate came from, in a few words. A rate from Saros's shipped list is never called Google's. */
export const fromWords = (rate: Rate): string =>
  rate.source === "shipped" ? (rate.basis === "estimate" ? "Saros list, estimated" : "Saros list") : "Google list";
/** The whole of where a rate came from, for a title or the model's table. */
export const fromLine = (rate: Rate): string =>
  rate.source === "shipped"
    ? `Saros's shipped price list: ${BASIS[rate.basis ?? ""] ?? "source not named"} · ${rate.item} · as of ${rate.effective}`
    : `${rate.item} · effective ${rate.effective}`;
const where = (r: Listed) => (r.endpoint === "vertex" ? `${r.location} · deployment` : `${r.location} · ${r.endpoint}`);
const gaps = (r: Listed) => (r.reason ? 1 : Object.keys(r.missing).length);

export function Price({ rate, missing }: { rate?: Rate; missing?: string }) {
  if (rate)
    return (
      <span className={`font-mono text-[12px] tabular-nums ${rate.source === "shipped" ? "text-dim" : "text-fg"}`} title={fromLine(rate)}>
        {rate.basis === "estimate" ? "~" : ""}
        {usd(rate.usd)}
      </span>
    );
  return <span className="text-[12px] text-faint" title={missing ?? "Google's list prices none apart"}>{missing ? "not fetched" : "—"}</span>;
}

function Long({ r }: { r: Listed }) {
  if (!r.rates.long_in && !r.rates.long_out) return <span className="text-[12px] text-faint" title="Google's list prices no long prompt apart: one price at every length">one price</span>;
  return (
    <span className="font-mono text-[12px] tabular-nums text-fg" title={r.long_threshold ? `from ${r.long_threshold.tokens.toLocaleString()} tokens` : r.missing.long_threshold}>
      {r.rates.long_in ? usd(r.rates.long_in.usd) : "—"} / {r.rates.long_out ? usd(r.rates.long_out.usd) : "—"}
    </span>
  );
}

export function Status({ r }: { r: Listed }) {
  if (r.reason) return <Chip tone="warn" title={r.reason}>No price</Chip>;
  const n = Object.keys(r.missing).length;
  const given = Object.values(r.rates).filter((x): x is Rate => !!x);
  const shipped = given.filter((x) => x.source === "shipped");
  const fromShipped = (shipped.length ? `Saros's shipped price list gives ${shipped.length} of its rates` : "") +
    (r.google_reason ? `. Google's own list: ${r.google_reason}` : "");
  if (shipped.some((x) => x.basis === "estimate")) return <Chip tone="warn" title={fromShipped}>Estimated</Chip>;
  if (shipped.length && shipped.length === given.length) return <Chip title={fromShipped}>Saros list</Chip>;
  if (n && !shipped.length) return <Chip tone="warn" title={Object.values(r.missing).join("\n")}>{n} not fetched</Chip>;
  if (shipped.length) return <Chip tone="ok" title={fromShipped}>Google + Saros list</Chip>;
  return <Chip tone="ok">From Google</Chip>;
}

export function ModelModal({ r, onClose }: { r: Listed; onClose: () => void }) {
  const rows = ORDER.filter((f) => r.rates[f] || r.missing[f]);
  return (
    <DrillModal
      title={r.model}
      subtitle={`${where(r)} · ${r.offered ? "offered to agents" : "not offered"}${r.stage ? ` · ${r.stage}` : ""} · ${
        r.read_at ? `read ${new Date(r.read_at).toLocaleString()}` : "not in Google's lists: priced from Saros's shipped list"
      }`}
      onClose={onClose}
      size="lg"
    >
      <div className="flex flex-col gap-4 px-5 py-4">
        {r.reason ? (
          <p className="text-[13px] leading-[1.5] text-fg">{r.reason}</p>
        ) : (
          <>
            {r.name && (
              <p className="text-[12px] text-dim">
                Google&apos;s price list names it <span className="font-mono">{r.name}</span>
                {r.note ? ` (${r.note})` : ""}.
              </p>
            )}
            {r.google_reason && <p className="text-[12px] text-dim">Google&apos;s own list: {r.google_reason}</p>}
            <div className="overflow-hidden rounded-lg border border-line">
              <TableHead template="160px 90px 1fr" cols={[{ label: "Rate" }, { label: "Per million", align: "right" }, { label: "Where it came from" }]} />
              {rows.map((f) => {
                const rate = r.rates[f];
                return (
                  <TableRow key={f} template="160px 90px 1fr">
                    <span className="text-[12.5px] text-fg">{LABEL[f]}</span>
                    <span className="text-right font-mono text-[12px] tabular-nums">{rate ? usd(rate.usd) : "—"}</span>
                    <span className="min-w-0 text-[11.5px] leading-[1.45] text-dim">
                      {rate && rate.source === "shipped" ? (
                        <span className={rate.basis === "estimate" ? "text-warn" : undefined}>{fromLine(rate)}</span>
                      ) : rate ? (
                        <>
                          {rate.item} <span className="text-faint">· SKU {rate.sku} · effective {rate.effective}</span>
                        </>
                      ) : (
                        <span className="text-warn">Not fetched: {r.missing[f]}</span>
                      )}
                    </span>
                  </TableRow>
                );
              })}
              {(r.long_threshold || r.missing.long_threshold) && (
                <TableRow template="160px 90px 1fr">
                  <span className="text-[12.5px] text-fg">{LABEL.long_threshold}</span>
                  <span className="text-right font-mono text-[12px] tabular-nums">{r.long_threshold ? r.long_threshold.tokens.toLocaleString() : "—"}</span>
                  <span className="min-w-0 text-[11.5px] leading-[1.45] text-dim">
                    {r.long_threshold ? r.long_threshold.item : <span className="text-warn">Not in the list: {r.missing.long_threshold}</span>}
                  </span>
                </TableRow>
              )}
            </div>
            {r.missing.thinking_out && <p className="text-[12px] text-warn">{r.missing.thinking_out}</p>}
          </>
        )}
      </div>
    </DrillModal>
  );
}

export function ListPrices() {
  const { can, loaded } = useSession();
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const [q, setQ] = useState("");
  const [show, setShow] = useState<Show>("all");
  const [open, setOpen] = useState<Listed | null>(null);

  const fetchPrices = useCallback(
    (fresh: boolean) =>
      getJson<Answer>(`/api/models/prices${fresh ? "?fresh=1" : ""}`)
        .then((d) => {
          setAnswer(d);
          setError("");
        })
        .catch((e: ApiError | Error) => !isAbort(e) && setError(e.message || "The prices could not be read.")),
    [],
  );
  useEffect(() => {
    void fetchPrices(false);
  }, [fetchPrices]);
  const readNow = () => {
    setReading(true);
    void fetchPrices(true).finally(() => setReading(false));
  };

  const models = useMemo(() => answer?.models ?? [], [answer]);
  const shown = useMemo(() => {
    const words = q.trim().toLowerCase();
    return models.filter(
      (r) =>
        (show === "all" || (show === "offered" ? r.offered : gaps(r) > 0)) &&
        (!words || `${r.model} ${r.location} ${r.endpoint} ${r.name}`.toLowerCase().includes(words)),
    );
  }, [models, q, show]);
  const priced = models.filter((r) => r.rates.price_in && r.rates.price_out && r.rates.price_in.source !== "shipped").length;
  const shippedOnly = models.filter((r) => r.rates.price_in?.source === "shipped").length;
  const last = answer?.read;
  // One red line for Google's price list: the last read's failure, else the answer's own error.
  const listError = last && !last.ok ? last.error || "the last read failed" : typeof answer?.error === "string" && answer.error ? answer.error : "";

  return (
    <div className="flex flex-col gap-3 px-4 py-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[12px] text-dim">
        <span>
          {models.length} models at this deployment&apos;s locations · {priced} with a price from Google
          {shippedOnly > 0 && ` · ${shippedOnly} from Saros's shipped list${answer?.shipped_built ? ` (built ${answer.shipped_built})` : ""}`}
        </span>
        <span>
          Read <RelTime iso={answer?.last_good_read_at} fallback="never" />
          {answer?.next_read_at && (
            <>
              {" "}· next <RelTime iso={answer.next_read_at} />
            </>
          )}
          {answer?.every_hours ? ` · every ${answer.every_hours} h` : ""}
        </span>
        {listError && (
          <span className="basis-full text-err" role="alert">
            Google&apos;s price list could not be read: {listError}
          </span>
        )}
        {(answer?.full_price ?? []).length > 0 && (
          <span
            className="basis-full text-[12px] leading-[1.5] text-dim"
            role="status"
            title="Google's price list does not give these rates, so each such call is costed as if no discount applied, which may overstate cost. Set the rate on the model to change it."
          >
            <span className="font-medium text-warn">Charged at full price:</span>{" "}
            {(answer?.full_price ?? []).map((f, i) => (
              <span key={`${f.endpoint}/${f.model}`}>
                {i > 0 ? "; " : ""}
                <span className="font-mono">{f.model}</span> ({f.rates.map((x) => RATE_WORDS[x] ?? x).join(", ")})
              </span>
            ))}
          </span>
        )}
        <span className="ml-auto">
          {loaded && can("configure") && (
            <Button variant="secondary" h={30} disabled={reading} onClick={readNow}>
              {reading ? "Reading Google’s lists…" : "Read now"}
            </Button>
          )}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <SearchField value={q} onChange={setQ} placeholder="Find a model or location" label="Find a model" style={{ minWidth: 240 }} />
        <Segmented<Show>
          label="Show"
          size="filter"
          value={show}
          onChange={setShow}
          options={[
            { value: "all", label: "All" },
            { value: "offered", label: "Offered" },
            { value: "gaps", label: "Not fetched" },
          ]}
        />
      </div>
      {error && <p className="text-[12px] text-err" role="alert">{error}</p>}
      <div className="overflow-x-auto rounded-lg border border-line">
        <div style={{ minWidth: 860 }}>
          <TableHead
            template={T}
            cols={[
              { label: "Model" },
              { label: "Location" },
              { label: "Input", align: "right" },
              { label: "Output", align: "right" },
              { label: "Cached input", align: "right" },
              { label: "Long prompt in / out", align: "right" },
              { label: "Prices" },
            ]}
          />
          {shown.map((r) => (
            <TableRow key={`${r.endpoint}/${r.model}`} template={T} onClick={() => setOpen(r)} title={`Open ${r.model}`}>
              <span className="flex min-w-0 items-center gap-2">
                <span className="truncate font-mono text-[12px] text-fg">{r.model}</span>
                {r.offered && <Chip>offered</Chip>}
                {r.note && (
                  <span className="truncate text-[11px] text-dim" title={r.note}>
                    {r.note}
                  </span>
                )}
              </span>
              <span className="truncate text-[12px] text-dim">{where(r)}</span>
              <span className="text-right"><Price rate={r.rates.price_in} missing={r.reason || r.missing.price_in} /></span>
              <span className="text-right"><Price rate={r.rates.price_out} missing={r.reason || r.missing.price_out} /></span>
              <span className="text-right"><Price rate={r.rates.price_cached_in} missing={r.reason || r.missing.price_cached_in} /></span>
              <span className="text-right">{r.reason ? <span className="text-[12px] text-faint">—</span> : <Long r={r} />}</span>
              <Status r={r} />
            </TableRow>
          ))}
          {shown.length === 0 && (
            <p className="px-4 py-6 text-[12.5px] text-faint">
              {answer ? (models.length ? "No model matches." : listError ? "No price list to show: it could not be read." : "Google's lists have not been read yet. Read now to fetch them.") : "Reading…"}
            </p>
          )}
        </div>
      </div>
      {open && <ModelModal r={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
