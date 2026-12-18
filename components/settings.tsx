"use client";
import { getJson, isAbort, sendJson, type ApiError } from "@/lib/api/client";

import { PanelFailure, announceConfig } from "./providers";
import type { DataClass } from "@/lib/api/pending";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Status, useGate } from "./ui";
import { Checkbox, Input, Segmented } from "./forms";
import { Pick } from "./select";
import { Cross, Row, Text } from "./builder/controls";
import { listVault, removeVaultKey, setVaultKey } from "@/lib/api/l2";
import { DrillModal } from "./drill";
import { sentForApprovalOf, type SentForApproval } from "@/lib/api/security-ui";
import { SentForApprovalLine } from "./security/sent-for-approval";
import { useSession } from "@/lib/use-session";
import { ModelPricesEdit, type EditField, type PriceEdit } from "./model-prices-edit";
import { fromLine, fromWords, type Listed } from "./list-prices";

/** A failed read or write as one sentence: the service's own (with its status and address), else the reader's. */
const failureText = (e: ApiError | Error): string => ("text" in e ? e.text : e.message);

/**
 * The bodies of two of Configuration's panels (components/configuration.tsx):
 * the models this deployment offers, and the keys its connectors read. The
 * endpoints those models are served by are in components/providers.tsx.
 *
 * Models: what the deployment's endpoints serve, and a dropdown with
 * hundreds of entries is a way of choosing nothing. Whoever runs this
 * deployment picks the short list here; every model picker in the console
 * shows exactly that list and nothing else. A deployment starts with no
 * model offered, and the panel says so rather than naming one.
 *
 * Keys: named credentials, referenced from specs as ${secret:name}. Values
 * arrive here and leave masked — the only consumer of a live key is the
 * runtime, at the moment a tool is called.
 */

interface CatalogueModel {
  id: string;
  label: string;
  /** Null when the endpoint does not say (the platform has no catalogue of context windows or prices). */
  context: number | null;
  price: number | null;
  price_out?: number | null;
  /** The endpoint that serves it (lib/providers.ts). */
  provider?: string;
}

type ModelClass = "small" | "medium" | "large";

/** Google's list price of a model (`GET /api/models/prices`): USD per million tokens, or why the list gives none. */
interface ListPrice {
  price_in?: number;
  price_out?: number;
  location?: string;
  effective?: string;
  reason?: string;
  /** "shipped": from Saros's shipped price list, where Google's own list gives none. */
  source?: string;
}
/** A model's prices follow the lists (Google's, else Saros's shipped list) rather than a person's. */
const followsList = (source?: string | null) => source === "google_list" || source === "shipped";
/** The list price when it has both figures, else null. */
const listed = (p?: ListPrice): (ListPrice & { price_in: number; price_out: number }) | null =>
  p && typeof p.price_in === "number" && typeof p.price_out === "number" ? (p as ListPrice & { price_in: number; price_out: number }) : null;
/** A price as the panel writes it: cents above a dollar, up to four places below. */
const usd = (n: number) => (n >= 1 ? n.toFixed(2) : String(Number(n.toFixed(4))));
const MODEL_CLASSES: ModelClass[] = ["small", "medium", "large"];

interface Config {
  /** `max_data_class` (5.3) is read when the service answers one; nothing enforces it yet (components/providers.tsx). */
  models: {
    id: string;
    label: string;
    class?: ModelClass;
    /** USD per million tokens; null or absent when no price is set: a run on it is "not priced", never $0. */
    price_in?: number | null;
    price_out?: number | null;
    /** Where the prices came from: google_list (filled from Google's price list, which the service keeps current), entered or
     *  agreed_rate (a person's, never replaced). */
    price_source?: string | null;
    /** A person's cached-input and cache-write prices; absent or null: Google's list price. */
    price_cached_in?: number | null;
    price_cache_write?: number | null;
    provider?: string;
    max_data_class?: DataClass;
    /** Marked on each read: its endpoint did not answer the platform's last call. */
    endpoint_missing?: boolean;
    /** Marked on each read: its endpoint's list does not name it. */
    unconfirmed?: boolean;
  }[];
  default_model: string;
  class_defaults?: Partial<Record<ModelClass, string>>;
  providers?: { id: string; label: string }[];
  /** The catalogue version this configuration was read at (`GET /api/config`); a write sends it back and is refused 409 `catalogue_changed` when the catalogue moved on. */
  version?: number | string;
}

/** What `configWriter` tells the panel after each write. */
export interface WriterEvents {
  saved: () => void;
  /** A refusal, or no answer; `more` is true when a newer change is queued behind it (the panel then need not read again). */
  refused: (e: unknown, more: boolean) => void;
  /**
   * The write was sent for approval (202 `{change}`: a second person must approve it, `second_person_admin`): nothing
   * applied. The panel shows the request and the stored list again; `more` as for `refused`.
   */
  sentForApproval?: (sent: SentForApproval, more: boolean) => void;
}

/**
 * The panel's writer of `POST /api/config`. Writes go out one at a time and a burst of ticks collapses to the latest
 * configuration: the panel is optimistic, the wire is serialised, the last one wins. Each write carries the catalogue
 * version the service last gave, from the read (`seen`) or from the previous write's answer (`POST /api/config` answers
 * the configuration as it now stands, `version` included), so a second change in one visit is never refused 409 for the
 * version its own first change moved on. A write sent for approval (202, no configuration) leaves the version as it was,
 * and is reported as sent for approval, never as saved: nothing applied until a second person approves it.
 */
export function configWriter(send: (body: Config) => Promise<unknown>, events?: WriterEvents) {
  let on: WriterEvents = events ?? { saved: () => {}, refused: () => {} };
  let inFlight = false;
  let queued: Config | null = null;
  let version: Config["version"];
  const seen = (answer: unknown) => {
    const v = answer && typeof answer === "object" ? (answer as { version?: unknown }).version : undefined;
    if (typeof v === "number" || (typeof v === "string" && v)) version = v;
  };
  const push = async (first: Config): Promise<void> => {
    if (inFlight) {
      queued = first;
      return;
    }
    inFlight = true;
    let next: Config | null = first;
    try {
      while (next) {
        try {
          const answer = await send(version === undefined ? next : { ...next, version });
          const sent = sentForApprovalOf(answer);
          if (sent) {
            on.sentForApproval?.(sent, queued !== null);
          } else {
            seen(answer);
            on.saved();
          }
        } catch (e) {
          on.refused(e, queued !== null);
        }
        next = queued;
        queued = null;
      }
    } finally {
      inFlight = false;
    }
  };
  /** The panel's callbacks, set again after each render so a write in flight reports to the current ones. */
  const listen = (events: WriterEvents) => {
    on = events;
  };
  return { seen, push, listen };
}

/** One credential as the vault lists it: names, labels and dates. Its value is never read here, masked or not. */
interface VaultKey {
  name: string;
  label: string;
  used_by: string[];
  set: boolean;
  /**
   * When it was last used: "" when never, in a store that records each use;
   * null in a store that records none (Secret Manager), where "never used"
   * cannot be told and the vault names `last_used` in `not_built`.
   */
  last_used: string | null;
  /** When it was last set, and by whom, when the vault says. */
  updated_at: string;
  updated_by: string;
}

/** A row of `GET /api/vault` `keys`, read defensively: a missing field is empty, never a crash. */
function vaultKeyOf(v: unknown): VaultKey | null {
  const k = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  const str = (x: unknown) => (typeof x === "string" ? x : "");
  if (!k || !str(k.name)) return null;
  return {
    name: str(k.name),
    label: str(k.label),
    used_by: Array.isArray(k.used_by) ? k.used_by.filter((x): x is string => typeof x === "string") : [],
    set: k.set !== false,
    last_used: k.last_used === null ? null : str(k.last_used),
    updated_at: str(k.updated_at) || str(k.created),
    updated_by: str(k.updated_by),
  };
}

/* ═══════════════════ Models ═══════════════════ */

/** `onChanged` tells the page a write went through, so its own figures (the facts) are read again. */
export function OfferedModels({ onChanged }: { onChanged?: () => void }) {
  /** Offer, tier and price change the deployment: without `configure` they are drawn read-only with the reason (QJ-F7). */
  const gate = useGate("configure");
  // Prices are a platform admin's to change: the Edit button and its modal are drawn for them alone (a governance admin, who also
  // holds configure, sees the prices and no button).
  const { session } = useSession();
  const priceAdmin = !gate.off && Boolean(session?.roles?.includes("platform_admin"));
  const [catalogue, setCatalogue] = useState<CatalogueModel[] | null>(null);
  const [catalogueError, setCatalogueError] = useState("");
  /** Whether the deployment has any model endpoint to list (`connected` in `GET /api/models`). Without one there is nothing to browse, which is not a failed read. */
  const [connected, setConnected] = useState(true);
  /** Why the service refused the last change, when it did. */
  const [refused, setRefused] = useState("");
  /** The last change was sent for approval (202): shown instead of "saved"; the stored list is shown again. */
  const [sent, setSent] = useState<SentForApproval | null>(null);
  /** Per endpoint, why its model list could not be read (`errors` in `GET /api/models`). */
  const [listErrors, setListErrors] = useState<Record<string, string>>({});
  const [config, setConfig] = useState<Config | null>(null);
  /** Google's list prices, by model id. A model gets one only when a person offers it or asks, and only when it has no price. */
  const [listPrices, setListPrices] = useState<Record<string, ListPrice>>({});
  // Offered models with a rate Google's list does not give, by model: those rates are charged at full price (no discount).
  const [fullPrice, setFullPrice] = useState<Record<string, string[]>>({});
  // Google's list prices by "endpoint|model": every rate, as the service's scheduled read kept them (the default prices shown).
  const [listRows, setListRows] = useState<Record<string, Listed>>({});
  const [editing, setEditing] = useState<string | null>(null);
  /** Why Google's price list could not be read, when it could not. */
  const [listPricesError, setListPricesError] = useState("");
  /** Why the configuration's read failed, when it did: nothing is counted and nothing is said to be offered or not. */
  const [unread, setUnread] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("Name");
  const [savedTick, setSavedTick] = useState(false);
  const [lastGuard, setLastGuard] = useState(false);
  const guardTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // One writer for the panel's life (configWriter: serialised, latest wins, the catalogue version carried forward).
  const [writer] = useState(() => configWriter((body) => sendJson("POST", "/api/config", body)));

  const reloadConfig = useCallback(() => {
    // Through the shell's client: an identical read in flight (another panel's) is shared, not sent twice.
    getJson<Config>("/api/config", {
      read: (d) => {
        if (!d || typeof d !== "object" || !Array.isArray((d as Config).models)) throw new Error("GET /api/config answered without the list of models");
        return d as Config;
      },
    })
      .then((d) => {
        setUnread("");
        setConfig(d);
        writer.seen(d);
      })
      // The list was not read: nothing is counted and nothing is said to be offered or not. A page change is no failure.
      .catch((e: ApiError | Error) => !isAbort(e) && setUnread(failureText(e)));
  }, [writer]);
  useEffect(() => {
    reloadConfig();
    getJson<{ models?: CatalogueModel[]; connected?: boolean; error?: unknown; errors?: unknown }>("/api/models")
      .then((d) => {
        if (d.error) setCatalogueError(String(d.error));
        setConnected(d.connected !== false);
        setListErrors(d.errors && typeof d.errors === "object" ? Object.fromEntries(Object.entries(d.errors as Record<string, unknown>).map(([k, v]) => [k, String(v)])) : {});
        setCatalogue(d.models ?? []);
      })
      .catch((e: ApiError | Error) => {
        if (isAbort(e)) return;
        setCatalogueError(failureText(e));
        setCatalogue([]);
      });
    getJson<{ prices?: unknown; error?: unknown; full_price?: { model: string; rates: string[] }[]; models?: Listed[] }>("/api/models/prices")
      .then((d) => {
        setListPrices(d.prices && typeof d.prices === "object" ? (d.prices as Record<string, ListPrice>) : {});
        setFullPrice(Object.fromEntries((Array.isArray(d.full_price) ? d.full_price : []).map((f) => [f.model, f.rates])));
        setListRows(Object.fromEntries((Array.isArray(d.models) ? d.models : []).map((r) => [`${r.endpoint}|${r.model}`, r])));
        setListPricesError(d.error ? String(d.error) : "");
      })
      .catch((e: ApiError | Error) => !isAbort(e) && setListPricesError(failureText(e)));
  }, [reloadConfig]);

  const chosen = useMemo(() => new Set((config?.models ?? []).map((m) => m.id)), [config]);
  const none = (config?.models.length ?? 0) === 0;
  // A deployment with no endpoint to list is not a fault: the service says none is connected, and the panel says there is nothing to browse.
  const noCatalogue = !connected;
  const providerLabel = useCallback((id?: string) => (config?.providers ?? []).find((p) => p.id === id), [config]);

  const shown = useMemo(() => {
    if (!catalogue) return [];
    // An offered model its endpoint no longer lists (or cannot list just now) is not in the catalogue;
    // it joins the list from the configuration so its tier and price stay editable here.
    const ids = new Set(catalogue.map((m) => m.id));
    const extra: CatalogueModel[] = (config?.models ?? [])
      .filter((m) => !ids.has(m.id))
      .map((m) => ({ id: m.id, label: m.label, context: null, price: null, provider: m.provider }));
    const all = [...catalogue, ...extra];
    const q = query.trim().toLowerCase();
    const rows = q
      ? all.filter((m) => m.id.toLowerCase().includes(q) || m.label.toLowerCase().includes(q))
      : all;
    const by: Record<string, (a: CatalogueModel, b: CatalogueModel) => number> = {
      Name: (a, b) => a.label.localeCompare(b.label),
      Price: (a, b) => (a.price ?? 0) - (b.price ?? 0),
      Context: (a, b) => (b.context ?? 0) - (a.context ?? 0),
    };
    const cmp = by[sort] ?? by.Name;
    // Selected first, then the chosen order — the working set stays in view.
    return [...rows].sort((a, b) => {
      const sa = chosen.has(a.id) ? 0 : 1;
      const sb = chosen.has(b.id) ? 0 : 1;
      return sa - sb || cmp(a, b) || a.label.localeCompare(b.label);
    });
  }, [catalogue, config, query, chosen, sort]);

  // The panel's current callbacks for the writer's events, kept fresh after each render.
  useEffect(() => {
    writer.listen({
      saved: () => {
        setRefused("");
        setSent(null);
        setSavedTick(true);
        setTimeout(() => setSavedTick(false), 1200);
        onChanged?.();
        // The Providers panel counts the offered models of each endpoint.
        announceConfig();
      },
      refused: (e, more) => {
        // A refusal (or no answer) leaves the stored list as it was: say why, and show what is stored again.
        setRefused(failureText(e as ApiError | Error));
        if (!more) reloadConfig();
      },
      sentForApproval: (s, more) => {
        // Nothing applied: no "saved", no announcement; the request is shown and the stored list read again, so the panel never
        // shows as offered (or priced) what waits for a second person.
        setRefused("");
        setSent(s);
        if (!more) reloadConfig();
      },
    });
  }, [writer, onChanged, reloadConfig]);
  const push = useCallback((first: Config) => writer.push(first), [writer]);

  /** `next` is what the panel shows from now on; `sent` is the part of it that is posted, the whole of it unless said otherwise. */
  const save = useCallback(
    (next: Config, sent: Config = next) => {
      // Never auto-send a change this person may not make (it would only come back 403 "not saved").
      if (gate.off) return;
      setConfig(next);
      void push(sent);
    },
    [push, gate.off],
  );

  const toggle = (m: CatalogueModel) => {
    if (!config) return;
    const has = chosen.has(m.id);
    if (has && config.models.length === 1) {
      // Say why nothing happened instead of silently ignoring the click.
      setLastGuard(true);
      if (guardTimer.current) clearTimeout(guardTimer.current);
      guardTimer.current = setTimeout(() => setLastGuard(false), 3000);
      return;
    }
    const models = has
      ? config.models.filter((x) => x.id !== m.id)
      : // A newly offered model starts in the medium tier, as the service stores one saved without a tier.
        [
          ...config.models,
          {
            id: m.id,
            label: m.label,
            class: "medium" as ModelClass,
            ...(m.provider ? { provider: m.provider } : {}),
            // Google's list price, when the list gives a sure one; the admin changes it for a rate agreed with Google.
            ...(listed(listPrices[m.id])
              ? {
                  price_in: listed(listPrices[m.id])!.price_in,
                  price_out: listed(listPrices[m.id])!.price_out,
                  price_source: listPrices[m.id]?.source === "shipped" ? "shipped" : "google_list",
                }
              : {}),
          },
        ];
    const default_model = models.some((x) => x.id === config.default_model) ? config.default_model : (models[0]?.id ?? "");
    // The rest of the configuration stays on screen (the endpoints name each model's chip); only the list and the default are sent.
    save({ ...config, models, default_model }, { models, default_model });
  };

  const fillable = (config?.models ?? []).filter((x) => x.price_in == null && x.price_out == null && listed(listPrices[x.id]));
  const fillMissing = () => {
    if (!config) return;
    const ids = new Set(fillable.map((x) => x.id));
    save({
      ...config,
      models: config.models.map((x) => {
        const lp = ids.has(x.id) ? listed(listPrices[x.id]) : null;
        return lp ? { ...x, price_in: lp.price_in, price_out: lp.price_out, price_source: lp.source === "shipped" ? "shipped" : "google_list" } : x;
      }),
    });
  };

  if (!config && unread) return <PanelFailure title="The offered models could not be read">{unread}</PanelFailure>;
  if (catalogue === null || !config) return <p className="px-4 py-3 text-[11.5px] text-faint">Reading the offered models&hellip;</p>;

  const chip = "shrink-0 rounded-[3px] border border-line-strong px-1 py-px font-mono text-[9px] font-semibold text-dim uppercase";

  // Nothing offered and nothing to browse: one line, no search over an empty list.
  if (none && catalogue.length === 0 && !unread && (noCatalogue || !catalogueError)) {
    return (
      <p className="px-4 py-3 text-[12px] leading-[1.55] text-dim">
        No model offered yet; {noCatalogue ? "no model endpoint is connected" : "the endpoints list no model"}.
      </p>
    );
  }

  return (
    <>
      {gate.off && gate.why && (
        <p className="border-b border-line px-4 py-2 text-[11.5px] text-faint" data-gate="configure">
          {gate.why}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-4 py-2">
        <span className="block w-64 max-w-full">
          <Text value={query} onChange={setQuery} placeholder="Search the catalogue" aria-label="Search the catalogue" />
        </span>
        {/* Segmented is uncontrolled by design — the wrapper reads the choice
            off the bubbling click so this panel can hold the sort itself. */}
        <div
          className="flex items-center gap-2"
          onClick={(e) => {
            const b = (e.target as HTMLElement).closest("button");
            if (b?.textContent) setSort(b.textContent);
          }}
        >
          <span className="text-[11px] text-faint">Sort</span>
          <Segmented options={["Name"]} defaultValue="Name" />
        </div>
        <span className="grow" />
        {fillable.length > 0 && (
          <Button size="sm" variant="solid" tone="ink" permission="configure" onClick={fillMissing} title="Google's list prices, for the offered models with no price. A price someone entered is kept.">
            Fill {fillable.length} missing price{fillable.length === 1 ? "" : "s"} from Google
          </Button>
        )}
        <span className={`text-[11px] transition-opacity ${savedTick ? "text-ok opacity-100" : "opacity-0"}`}>saved</span>
        <span className="tnum text-[11px] text-faint">{config.models.length} offered</span>
      </div>

      {unread && <PanelFailure title="The offered models could not be read">{unread}</PanelFailure>}
      {refused && <PanelFailure title="The change was not saved">{refused}</PanelFailure>}
      {sent && (
        <div className="border-b border-line px-4 py-2">
          <SentForApprovalLine sent={sent} what="The change to the offered models" />
        </div>
      )}
      {catalogueError && !noCatalogue && (
        <p className="border-b border-line px-4 py-2.5 text-[11.5px] leading-[1.5] text-warn">
          <span className="font-medium">The catalogue could not be read.</span> {catalogueError}.
        </p>
      )}
      {Object.entries(listErrors).map(([endpoint, why]) => (
        // One line: the Providers panel holds the endpoint's answer; the whole of it is the title here.
        <p key={endpoint} className="line-clamp-1 border-b border-line px-4 py-2.5 text-[11.5px] leading-[1.5] break-words text-err" role="alert" title={why}>
          <span className="font-medium">The models of {providerLabel(endpoint)?.label ?? endpoint} could not be listed.</span> {why}
        </p>
      ))}
      {listPricesError && (
        <p className="line-clamp-1 border-b border-line px-4 py-2.5 text-[11.5px] leading-[1.5] break-words text-warn" title={listPricesError}>
          <span className="font-medium">Google&rsquo;s price list could not be read.</span> {listPricesError}
        </p>
      )}
      {lastGuard && <p className="border-b border-line px-4 py-2.5 text-[11.5px] leading-[1.5] text-warn">At least one model must stay offered.</p>}

      <div className="max-h-[460px] overflow-y-auto border-b border-line">
        {shown.slice(0, 80).map((m) => {
          const on = chosen.has(m.id);
          const offered = config.models.find((x) => x.id === m.id);
          const isDefault = config.default_model === m.id;
          // Every tier this model is the router's pick for: its own, and any other tier that names it.
          const defaultFor = MODEL_CLASSES.filter((c) => config.class_defaults?.[c] === m.id);
          return (
            <div
              key={m.id}
              className={`flex flex-col gap-1.5 border-b border-line px-4 py-2 last:border-b-0 ${
                on ? "" : "opacity-75"
              }`}
            >
              {/* Identity and price on one line; long catalogue names truncate
                  rather than push anything past the panel edge. */}
              <div className="flex min-w-0 items-center gap-3">
                <Checkbox checked={on} onChange={() => toggle(m)} aria-label={`Offer ${m.label}`} disabled={gate.off} />
                <div className="flex min-w-0 grow flex-col">
                  <span className="flex flex-wrap items-center gap-1.5 text-[12.5px] font-medium text-fg" title={m.label}>
                    <span className="min-w-0 truncate">{m.label}</span>
                    {m.provider && (
                      <span
                        className={`shrink-0 rounded-[3px] border px-1 py-px font-mono text-[9px] font-semibold border-line-strong text-dim`}
                        title={providerLabel(m.provider) ? "The endpoint this model is served by" : "The endpoint this model names is not connected to this deployment"}
                      >
                        {providerLabel(m.provider)?.label ?? m.provider}
                      </span>
                    )}
                    {on && isDefault && (
                      <span className={chip} title="The model a run uses when its step names neither a model nor a tier">
                        run default
                      </span>
                    )}
                    {on &&
                      defaultFor.map((c) => (
                        <span key={c} className={chip} title={`The model the router picks for the ${c} tier`}>
                          {c} tier default
                        </span>
                      ))}
                  </span>
                  <span className="truncate font-mono text-[10.5px] text-faint" title={m.id}>{m.id}</span>
                </div>
                <span className="flex shrink-0 flex-col items-end gap-0.5 text-right">
                  {(() => {
                    // The default prices: Google's list prices for this model at its endpoint's location, read on a schedule; a rate
                    // Google's list gives none of comes from Saros's shipped list and says so.
                    const lr = listRows[`${m.provider ?? offered?.provider ?? "vertex"}|${m.id}`];
                    const r = lr?.rates ?? {};
                    if (lr && r.price_in && r.price_out)
                      return (
                        <span
                          className="tnum font-mono text-[10.5px] text-dim"
                          title={`Default at ${lr.location}${lr.read_at ? `, Google's lists read ${new Date(lr.read_at).toLocaleString()}` : ""}. Input: ${fromLine(r.price_in)}. Output: ${fromLine(r.price_out)}`}
                        >
                          ${usd(r.price_in.usd)} in · ${usd(r.price_out.usd)} out{r.price_cached_in ? ` · $${usd(r.price_cached_in.usd)} cached` : ""} /M
                          <span className={r.price_in.basis === "estimate" ? "text-warn" : "text-ghost"}> {fromWords(r.price_in)}</span>
                        </span>
                      );
                    if (lr)
                      return (
                        <span className="text-[10.5px] text-warn" title={lr.reason || Object.values(lr.missing ?? {}).join(" ")}>
                          No price in Google&apos;s or Saros&apos;s list
                        </span>
                      );
                    if (m.price != null && m.price > 0)
                      return (
                        <span className="tnum font-mono text-[10px] text-ghost">
                          {(m.price_out ?? 0) > 0 ? `$${m.price.toFixed(2)} in · $${(m.price_out ?? 0).toFixed(2)} out /M` : `$${m.price.toFixed(2)}/M in`}
                        </span>
                      );
                    return null;
                  })()}
                  {on && offered && !followsList(offered.price_source) && offered.price_in != null && offered.price_out != null && (
                    <span className="tnum font-mono text-[10.5px] font-semibold text-fg" title="A price a platform admin set; it is used instead of Google's and never replaced">
                      ${usd(offered.price_in)} in · ${usd(offered.price_out)} out
                      {offered.price_cached_in != null ? ` · $${usd(offered.price_cached_in)} cached` : ""} /M
                      <span className="font-normal text-dim"> set by an admin</span>
                    </span>
                  )}
                  {m.context != null && m.context > 0 && (
                    <span className="tnum font-mono text-[10px] text-ghost">{Math.round(m.context / 1000)}k ctx</span>
                  )}
                  {on && offered?.endpoint_missing && (
                    <span className="text-[10px] font-medium text-err" title="Its endpoint did not answer the platform's last call: a run on this model fails.">
                      endpoint not answering
                    </span>
                  )}
                  {on && offered && !offered.endpoint_missing && offered.unconfirmed && (
                    <span className="text-[10px] font-medium text-warn" title="Its endpoint answered, and its list does not name this model.">
                      not listed by its endpoint
                    </span>
                  )}
                  {on && offered && (offered.price_in == null || offered.price_out == null) && (
                    <span
                      className="text-[10px] font-medium text-warn"
                      title={`With no price set, a run that calls this model shows its cost as not priced, and a cost budget cannot be kept.${listPrices[m.id]?.reason ? ` ${listPrices[m.id].reason}.` : ""}`}
                    >
                      not priced
                    </span>
                  )}
                </span>
              </div>
              {/* The controls an offered model carries, on their own line so
                  a narrow column never clips the tier picker. */}
              {on && offered && (
                <div className="flex flex-wrap items-center gap-2 pl-7">
                  <div className="w-32">
                    <Pick
                      aria-label={`Tier of ${m.label}`}
                      disabled={gate.off}
                      value={offered.class ?? "medium"}
                      onChange={(v) => save({ ...config, models: config.models.map((x) => (x.id === m.id ? { ...x, class: v as ModelClass } : x)) })}
                      options={MODEL_CLASSES.map((c) => ({ value: c, label: c }))}
                    />
                  </div>
                  {/* Prices: Google's list prices by default (shown above); a platform admin sets the model's own in a modal. */}
                  {priceAdmin && (
                    <Button size="sm" variant="outline" className="shrink-0" aria-label={`Edit the prices of ${m.label}`} onClick={() => setEditing(m.id)}>
                      Edit prices
                    </Button>
                  )}
                  {fullPrice[m.id] && (
                    <span
                      className="rounded-[3px] border border-warn/50 px-1.5 py-px text-[10px] font-semibold text-warn"
                      title={`Google's price list does not give ${fullPrice[m.id].join(", ")} for this model: those are charged at full price, with no discount, until a rate is set.`}
                    >
                      full price: {fullPrice[m.id].map((x) => x.replace(/^price_/, "").replace(/_/g, " ")).join(", ")}
                    </span>
                  )}
                  <span className="ml-auto flex flex-wrap items-center gap-2">
                    {offered.class && config.class_defaults?.[offered.class] !== m.id && (
                      <Button
                        size="sm"
                        variant="quiet"
                        className="shrink-0"
                        permission="configure"
                        onClick={() => save({ ...config, class_defaults: { ...(config.class_defaults ?? {}), [offered.class!]: m.id } })}
                      >
                        Make {offered.class} tier default
                      </Button>
                    )}
                    {!isDefault && (
                      <Button size="sm" variant="quiet" permission="configure" className="shrink-0" onClick={() => save({ ...config, default_model: m.id })}>
                        Make run default
                      </Button>
                    )}
                  </span>
                </div>
              )}
            </div>
          );
        })}
        {shown.length === 0 && (
          <p className="px-4 py-3 text-[12px] leading-[1.55] text-dim">
            {query.trim() ? "Nothing matches that search." : "No model is offered on this deployment yet."}
          </p>
        )}
        {shown.length > 80 && (
          <p className="px-4 py-2.5 text-[11px] text-faint">
            {shown.length - 80} more: narrow the search.
          </p>
        )}
      </div>
      {editing &&
        priceAdmin &&
        (() => {
          const offered = config.models.find((x) => x.id === editing);
          if (!offered) return null;
          const own = !followsList(offered.price_source);
          const current: Record<EditField, number | null> = {
            price_in: own ? (offered.price_in ?? null) : null,
            price_out: own ? (offered.price_out ?? null) : null,
            price_cached_in: offered.price_cached_in ?? null,
            price_cache_write: offered.price_cache_write ?? null,
          };
          return (
            <ModelPricesEdit
              model={editing}
              claude={editing.startsWith("anthropic/")}
              current={current}
              listed={listRows[`${offered.provider ?? "vertex"}|${editing}`]}
              onClose={() => setEditing(null)}
              onSave={(edit: PriceEdit) => {
                setEditing(null);
                save({
                  ...config,
                  models: config.models.map((x) =>
                    x.id === editing
                      ? {
                          ...x,
                          price_in: edit.price_in ?? undefined,
                          price_out: edit.price_out ?? undefined,
                          price_source: edit.price_source,
                          price_cached_in: edit.price_cached_in,
                          ...(editing.startsWith("anthropic/") ? { price_cache_write: edit.price_cache_write } : {}),
                        }
                      : x,
                  ),
                });
              }}
            />
          );
        })()}
    </>
  );
}

/* ═══════════════════ Keys ═══════════════════ */

export function Keys({ onChanged }: { onChanged?: () => void }) {
  const [keys, setKeys] = useState<VaultKey[] | null>(null);
  /** The vault did not answer the read: the platform's own reason, a 503 naming the setting it lacks included. */
  const [unread, setUnread] = useState("");
  /** The vault refused a write. */
  const [error, setError] = useState("");
  /** The vault refused a removal: which key, and why (409: what still references it). */
  const [removeError, setRemoveError] = useState<{ name: string; message: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  // No separate check of which vault doors are built (GET /api/doors, one more first-load request): the list read
  // above answered, so the vault is served; a write it refuses says why in the dialog or the row.

  const refresh = useCallback(() => {
    listVault()
      .then((v) => {
        const list = Array.isArray((v as { keys?: unknown }).keys) ? ((v as { keys: unknown[] }).keys) : null;
        if (!list) throw new Error("GET /api/vault answered without its list of keys");
        setKeys(list.map(vaultKeyOf).filter((k): k is VaultKey => k !== null));
        setUnread("");
      })
      .catch((e: Error) => setUnread(e.message));
  }, []);

  useEffect(refresh, [refresh]);

  const add = async () => {
    if (!name.trim() || !value) return;
    setBusy(true);
    setError("");
    try {
      await setVaultKey(name.trim(), value, label);
      setName("");
      setValue("");
      setLabel("");
      setAdding(false);
      refresh();
      onChanged?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const none = (keys?.length ?? 0) === 0;
  if (keys === null && unread) return <PanelFailure title="The vault could not be read">{unread}</PanelFailure>;
  if (keys === null) return <p className="px-4 py-3 text-[11.5px] text-faint">Reading the vault&hellip;</p>;

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-4 py-2 last:border-b-0">
        {none ? (
          <span className="min-w-0 max-w-[92ch] text-[12px] leading-[1.55] text-dim">The vault holds no credential.</span>
        ) : (
          <>
            <span className="tnum text-[11px] text-faint">{keys.length === 1 ? "1 key" : `${keys.length} keys`}</span>
            <span className="text-[11px] text-faint">
              names only; referenced as <code className="font-mono">{"${secret:name}"}</code>
            </span>
          </>
        )}
        <span className="grow" />
        <Button size="sm" variant="solid" tone="ink" permission="configure" onClick={() => setAdding(true)}>
          Add a key
        </Button>
      </div>

      {/* Adding a key opens over the list; the vault's refusal is said inside it. */}
      {adding && (
        <DrillModal
          title="Add a key"
          subtitle="Stored by name; the value is never shown again."
          size="md"
          onClose={() => {
            if (busy) return;
            setAdding(false);
            setError("");
          }}
        >
        <form
          className="flex flex-col gap-2.5 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <div className="grid gap-2.5">
            <Row label="Name" tight hint="Lower-case, digits, - and _; a repeated name replaces it.">
              <Text mono value={name} placeholder="key-name" onChange={setName} />
            </Row>
            <Row label="Label" tight hint="What this credential is for.">
              <Text value={label} placeholder="The system it opens" onChange={setLabel} />
            </Row>
            <Row label="Value" tight hint="Sent once; never shown again, not even masked.">
              <Input type="password" mono value={value} onChange={setValue} placeholder="pasted once, shown never" aria-label="Value" autoComplete="off" />
            </Row>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm" variant="solid" tone="ink" permission="configure" loading={busy} disabled={!name.trim() || !value}>
              Add key
            </Button>
            <Button
              size="sm"
              variant="solid"
              tone="neutral"
              onClick={() => {
                setAdding(false);
                setError("");
              }}
            >
              Cancel
            </Button>
            <span className="text-[11px] text-faint">
              Referenced as <code className="font-mono">{`\${secret:${name.trim() || "name"}}`}</code>
            </span>
          </div>
          {error && <PanelFailure title="The vault refused">{error}</PanelFailure>}
        </form>
        </DrillModal>
      )}
      {unread && <PanelFailure title="The vault could not be read again">{unread}</PanelFailure>}

      {keys.map((k) => (
        <div key={k.name} className="flex flex-col border-b border-line last:border-b-0">
          <div className="flex items-center gap-3 px-4 py-2.5">
            <Status tone={k.set ? "ok" : "err"}>{k.set ? "Set" : "Missing"}</Status>
            <div className="flex min-w-0 grow flex-col">
              <code className="font-mono text-[12px] font-semibold text-fg">{k.name}</code>
              <span className="text-[10.5px] leading-[1.45] break-words text-faint">
                {[
                  k.label,
                  k.label.startsWith("from $") ? "supplied by the environment: manage it there" : "",
                  k.updated_at ? `set ${k.updated_at.slice(0, 10)}${k.updated_by ? ` by ${k.updated_by.replace(/\s*<[^>]*>\s*$/, "")}` : ""}` : "",
                  k.last_used === null ? "last use not recorded with this secret store" : k.last_used ? `last used ${k.last_used.slice(0, 10)}` : "never used",
                  k.used_by.length ? `referenced by ${k.used_by.join(", ")}` : "referenced by nothing",
                ]
                  .filter(Boolean)
                  .join(" · ") || " "}
              </span>
            </div>
            {k.label.startsWith("from $") ? (
              <span className="shrink-0 font-mono text-[9.5px] text-ghost">env</span>
            ) : (
              <Button
                size="sm"
                variant="solid"
                tone="err"
                className="shrink-0"
                permission="configure"
                loading={removing === k.name}
                onClick={async () => {
                  if (confirming !== k.name) {
                    setConfirming(k.name);
                    return;
                  }
                  setConfirming(null);
                  setRemoving(k.name);
                  setRemoveError(null);
                  try {
                    await removeVaultKey(k.name);
                  } catch (e) {
                    // A refusal is the vault's own sentence: a 409 names what still references the key.
                    setRemoveError({ name: k.name, message: (e as Error).message });
                  } finally {
                    setRemoving(null);
                  }
                  refresh();
                  onChanged?.();
                }}
              >
                <Cross size={10} />
                {confirming === k.name ? "Click again to remove" : "Remove"}
              </Button>
            )}
          </div>
          {removeError?.name === k.name && <PanelFailure title={`${k.name} was not removed`}>{removeError.message}</PanelFailure>}
        </div>
      ))}
    </>
  );
}
