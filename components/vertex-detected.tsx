"use client";
import { getJson, isAbort } from "@/lib/api/shell";
import { Failure } from "./pending";

import { useEffect, useMemo, useState } from "react";
import { Button, Status, Tag } from "./ui";
import { BrandMark } from "./brand";
import { Text } from "./builder/controls";
import type { VertexAnswer, VertexGroup } from "@/lib/service-answers";
import { ModelModal, Price, Status as PriceStatus, type Answer as PriceAnswer, type Listed } from "./list-prices";

/**
 * What the Vertex connection can see (`GET /api/providers/vertex`).
 *
 * The platform service reads the list with its own Google identity, so this
 * shows the models the moment the deployment can reach Vertex AI, before any
 * of them is offered to agents or routed to. It states that plainly: these
 * are detected, not in use.
 */

let cached: VertexAnswer | null = null;
/** The last failed read and when. Configuration's Providers tab mounts this hook twice (the panel decides whether to draw,
    then VertexDetected draws): a failure seconds old is the second mount's answer too, not a second request. */
let failed: { message: string; at: number } | null = null;
/** How long a failure stands for another mount; after it, a mount asks again. */
export const VERTEX_FAILURE_SHARED_MS = 10_000;
const recentFailure = (): string => (failed && Date.now() - failed.at < VERTEX_FAILURE_SHARED_MS ? failed.message : "");

/** Forget what was read (tests). */
export function forgetVertex(): void {
  cached = null;
  failed = null;
}

/** Google's list prices of the deployment's own endpoint ("vertex"), by model id ("google/gemini-2.5-pro"): what the service's
    scheduled read of Google's price list kept (GET /api/models/prices). */
function usePrices(): Record<string, Listed> {
  const [byModel, setByModel] = useState<Record<string, Listed>>({});
  useEffect(() => {
    let live = true;
    getJson<PriceAnswer>("/api/models/prices")
      .then((d) => {
        if (!live) return;
        setByModel(Object.fromEntries((d.models ?? []).filter((r) => r.endpoint === "vertex").map((r) => [r.model, r])));
      })
      .catch(() => undefined); // the detected list stands without prices; the Models tab says why the prices could not be read
    return () => {
      live = false;
    };
  }, []);
  return byModel;
}

export function useVertex(): { answer: VertexAnswer | null; error: string; busy: boolean; reload: () => void } {
  const [answer, setAnswer] = useState<VertexAnswer | null>(cached);
  const [error, setError] = useState(() => (cached ? "" : recentFailure()));
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (tick === 0 && (cached || recentFailure())) return;
    let live = true;
    getJson<VertexAnswer | null>(`/api/providers/vertex${tick ? "?fresh=1" : ""}`)
      .then((d) => {
        if (!live) return;
        // A refusal or a fault is shown with its status and address (shell's ApiError), never as a panel that is simply not there.
        if (!d || !Array.isArray(d.groups)) throw new Error("GET /api/providers/vertex answered without the model groups.");
        cached = d;
        failed = null;
        setAnswer(d);
        setError("");
      })
      .catch((e) => {
        // A read cancelled by leaving the page is no failure: nothing is shown and nothing is kept.
        if (isAbort(e)) return;
        failed = { message: (e as Error).message, at: Date.now() };
        if (live) setError(failed.message);
      })
      .finally(() => live && setBusy(false));
    return () => {
      live = false;
    };
  }, [tick]);
  return { answer, error, busy, reload: () => { setBusy(true); setTick((t) => t + 1); } };
}

const SOURCE: Record<string, string> = {
  metadata: "this deployment's own service account",
  file: "a credentials file on this server",
  token: "a token handed to this server",
};

/** Drawn inside a panel that already has a card: its own panel on Configuration's Models tab. */
export function VertexDetected() {
  const { answer, error, busy, reload } = useVertex();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string>("");
  const prices = usePrices();
  const [priced, setPriced] = useState<Listed | null>(null);

  const groups = useMemo(() => (answer?.groups ?? []).filter((g) => !g.error && g.models.length > 0), [answer]);
  const current: VertexGroup | undefined = groups.find((g) => g.id === open) ?? groups[0];
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const rows = current?.models ?? [];
    return needle ? rows.filter((m) => m.id.toLowerCase().includes(needle) || m.label.toLowerCase().includes(needle)) : rows;
  }, [current, q]);

  // Publishers that answered with an error: each is listed with its reason, never dropped from the count in silence.
  const errored = (answer?.groups ?? []).filter((g) => g.error);
  if (!answer) return error ? <div className="border-b border-line px-4 py-3 last:border-b-0"><Failure what="What Google Vertex AI offers could not be read" message={error} /></div> : null;
  if (!answer.connected) {
    const refused = answer.groups.find((g) => g.error);
    const line = answer.source
      ? `Vertex AI listed no model${answer.account ? ` to ${answer.account}` : ""}${refused?.error ? `: ${refused.error}` : ""}.`
      : "This server has no Google identity.";
    return <p className="border-b border-line px-4 py-3 text-[11.5px] leading-[1.55] text-faint last:border-b-0">{line}</p>;
  }

  const total = groups.reduce((n, g) => n + g.models.length, 0);
  const body = (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line px-4 py-3">
        <BrandMark name="Google Cloud" size={16} />
        <span className="text-[12.5px] font-semibold text-fg">Google Vertex AI</span>
        <Status tone="ok">Connected</Status>
        <span className="tnum text-[11.5px] text-dim">
          {total} model{total === 1 ? "" : "s"} detected
        </span>
        <span className="grow" />
        <Button size="sm" variant="solid" tone="neutral" loading={busy} onClick={reload}>
          Check again
        </Button>
      </div>
      {errored.map((g) => (
        <p key={g.id} className="border-b border-line px-4 py-2 text-[11.5px] leading-[1.5] text-warn">
          <span className="font-medium">{g.label}</span> did not list its models: {g.error}
        </p>
      ))}
      <dl className="grid grid-cols-1 gap-x-6 gap-y-1 border-b border-line px-4 py-2.5 text-[11.5px] sm:grid-cols-3">
        <Fact term="Project" value={answer.project} />
        <Fact term="Region" value={answer.region || "global"} />
        <Fact term="Acting as" value={answer.account || SOURCE[answer.source ?? ""] || ""} title={SOURCE[answer.source ?? ""]} />
      </dl>
      {groups.length > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-1.5 border-b border-line px-4 py-2.5">
            {groups.map((g) => {
              const on = g.id === current?.id;
              return (
                <button
                  key={g.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setOpen(g.id)}
                  className={`focusable flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11.5px] font-medium ${on ? "border-fg bg-fg text-canvas" : "border-line-strong bg-raise text-fg hover:bg-field"}`}
                >
                  {g.label}
                  <span className={`tnum text-[10.5px] ${on ? "opacity-70" : "text-faint"}`}>{g.models.length}</span>
                </button>
              );
            })}
            <span className="grow" />
            <span className="block w-[200px]">
              <Text value={q} onChange={setQ} placeholder="Filter models" aria-label="Filter the detected models" />
            </span>
          </div>
          <div className="max-h-[340px] overflow-y-auto">
            <table className="w-full border-collapse text-[11.5px]">
              <thead className="sticky top-0 bg-surface">
                <tr className="border-b border-line text-left text-[10.5px] text-faint">
                  <th className="px-4 py-2 font-medium">Model</th>
                  <th className="px-3 py-2 font-medium">{current?.kind === "deployed" ? "Serving" : "Version"}</th>
                  <th className="px-3 py-2 font-medium">{current?.kind === "publisher" ? "Stage" : "Resource"}</th>
                  {current?.kind === "publisher" && (
                    <>
                      <th className="px-3 py-2 text-right font-medium" title="USD per million tokens, from Google's price list">Input</th>
                      <th className="px-3 py-2 text-right font-medium">Output</th>
                      <th className="px-3 py-2 text-right font-medium">Cached input</th>
                      <th className="px-3 py-2 font-medium">Price</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {shown.map((m) => (
                  <tr key={m.name} className="border-b border-line last:border-0">
                    <td className="px-4 py-2">
                      <span className="font-mono text-[11.5px] text-fg">{m.label}</span>
                    </td>
                    <td className="tnum px-3 py-2 text-dim">{m.version ?? <span className="text-ghost">not stated</span>}</td>
                    <td className="px-3 py-2">
                      {current?.kind === "publisher" ? (
                        m.stage ? <Tag tone={m.stage === "GA" ? "ok" : "neutral"}>{m.stage}</Tag> : <span className="text-ghost">not stated</span>
                      ) : (
                        <span className="font-mono text-[10.5px] text-faint">{m.id}</span>
                      )}
                    </td>
                    {current?.kind === "publisher" && (() => {
                      const r = prices[`${current.id}/${m.id}`];
                      if (!r) return <td colSpan={4} className="px-3 py-2 text-faint">not read yet</td>;
                      return (
                        <>
                          <td className="px-3 py-2 text-right"><Price rate={r.rates.price_in} missing={r.reason || r.missing.price_in} /></td>
                          <td className="px-3 py-2 text-right"><Price rate={r.rates.price_out} missing={r.reason || r.missing.price_out} /></td>
                          <td className="px-3 py-2 text-right"><Price rate={r.rates.price_cached_in} missing={r.reason || r.missing.price_cached_in} /></td>
                          <td className="px-3 py-2">
                            <button type="button" className="focusable cursor-pointer" onClick={() => setPriced(r)} title={`Every price of ${r.model} and where it came from`}>
                              <PriceStatus r={r} />
                            </button>
                          </td>
                        </>
                      );
                    })()}
                  </tr>
                ))}
                {shown.length === 0 && (
                  <tr>
                    <td colSpan={current?.kind === "publisher" ? 7 : 3} className="px-4 py-3 text-faint">
                      No detected model matches &ldquo;{q}&rdquo;.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
      <p className="border-t border-line px-4 py-2.5 text-[11.5px] leading-[1.55] text-faint">
        Detected only; add a model to the offered models to use it. Prices are Google&apos;s list prices for this region, read on a
        schedule; a price that is not fetched says why (hover, or open the model).
      </p>
      {priced && <ModelModal r={priced} onClose={() => setPriced(null)} />}
    </div>
  );

  // Alone in its panel (Configuration's Models tab), the panel's own edge is the line under it.
  return <div className="border-b border-line last:border-b-0">{body}</div>;
}

function Fact({ term, value, title }: { term: string; value: string; title?: string }) {
  return (
    <span className="flex min-w-0 items-baseline gap-2" title={title}>
      <dt className="shrink-0 text-faint">{term}</dt>
      <dd className="min-w-0 truncate font-mono text-[11px] text-fg">{value || <span className="text-ghost">not stated</span>}</dd>
    </span>
  );
}
