"use client";

import { useId, useState } from "react";
import { Dialog, DialogFoot, DialogHead } from "./kit/Dialog";
import { Button } from "./kit/primitives";
import { FIELD, HINT, LABEL } from "./kit/formParts";
import { fromLine, fromWords, type Listed } from "./list-prices";

/**
 * A platform admin's prices for one offered model. Each field shows the list price beside it (the default: Google's list, read on a
 * schedule, else Saros's shipped list, named so); a field left empty uses it. A typed price changes only what was typed: no other rate
 * is scaled from it. "Use list prices" clears every typed price, so the model follows the lists again.
 */

export type EditField = "price_in" | "price_out" | "price_cached_in" | "price_cache_write";
export interface PriceEdit {
  /** USD per million tokens; null: no price of the person's own (Google's list price is used). */
  price_in: number | null;
  price_out: number | null;
  price_cached_in: number | null;
  price_cache_write: number | null;
  /** google_list when every field is Google's; entered when a person set one. */
  price_source: "google_list" | "entered";
}

const LABELS: Record<EditField, string> = {
  price_in: "Input",
  price_out: "Output",
  price_cached_in: "Cached input",
  price_cache_write: "Cache write (5 min)",
};
const usd = (n: number) => `$${n >= 1 ? n.toFixed(2) : String(Number(n.toFixed(4)))}`;

export function ModelPricesEdit({
  model,
  claude,
  current,
  listed,
  onSave,
  onClose,
}: {
  model: string;
  /** Claude has cache writes; Gemini reports none. */
  claude: boolean;
  /** The prices a person set on the model (null: none set). */
  current: Record<EditField, number | null>;
  /** Google's list prices for the model at its endpoint, as the service last read them. */
  listed: Listed | undefined;
  onSave: (edit: PriceEdit) => void;
  onClose: () => void;
}) {
  const titleId = useId();
  const fields: EditField[] = claude ? ["price_in", "price_out", "price_cached_in", "price_cache_write"] : ["price_in", "price_out", "price_cached_in"];
  const [typed, setTyped] = useState<Record<EditField, string>>(() => ({
    price_in: current.price_in == null ? "" : String(current.price_in),
    price_out: current.price_out == null ? "" : String(current.price_out),
    price_cached_in: current.price_cached_in == null ? "" : String(current.price_cached_in),
    price_cache_write: current.price_cache_write == null ? "" : String(current.price_cache_write),
  }));
  const google = (f: EditField): number | undefined => listed?.rates?.[f]?.usd;
  const bad = fields.filter((f) => typed[f] !== "" && !(Number(typed[f]) >= 0));
  // Input and output must each have a price: the person's, or Google's.
  const unpriced = (["price_in", "price_out"] as const).filter((f) => typed[f] === "" && google(f) === undefined);

  const save = () => {
    const value = (f: EditField): number | null => (typed[f] === "" ? null : Number(typed[f]));
    const own = fields.some((f) => typed[f] !== "");
    onSave({
      // Input and output are stored on the model: the person's, else Google's figure, kept current by the service (google_list).
      price_in: value("price_in") ?? google("price_in") ?? null,
      price_out: value("price_out") ?? google("price_out") ?? null,
      price_cached_in: value("price_cached_in"),
      price_cache_write: claude ? value("price_cache_write") : null,
      price_source: own ? "entered" : "google_list",
    });
  };
  const useGoogle = () =>
    onSave({ price_in: google("price_in") ?? null, price_out: google("price_out") ?? null, price_cached_in: null, price_cache_write: null, price_source: "google_list" });

  return (
    <Dialog onClose={onClose} labelledBy={titleId} width={560}>
      <DialogHead
        id={titleId}
        kicker="Prices"
        title={model}
        sub="USD per million tokens. Leave a field empty to use the list price (Google's, which the service keeps current, else Saros's shipped list). A price you type is used as typed and changes nothing else."
      />
      <div style={{ padding: "16px 22px 0", display: "grid", gap: 12 }}>
        {fields.map((f) => {
          const g = google(f);
          const why = listed?.reason || listed?.missing?.[f];
          return (
            <label key={f} style={{ display: "grid", gridTemplateColumns: "150px 120px 1fr", alignItems: "center", gap: 10 }}>
              <span style={LABEL}>{LABELS[f]}</span>
              <input
                type="number"
                min={0}
                step="0.0001"
                inputMode="decimal"
                aria-label={`${LABELS[f]} price of ${model}`}
                value={typed[f]}
                placeholder={g !== undefined ? usd(g) : "not set"}
                onChange={(e) => setTyped((t) => ({ ...t, [f]: e.target.value }))}
                style={{ ...FIELD, fontFamily: "var(--ar-mono)" }}
              />
              <span style={HINT} title={g !== undefined ? fromLine(listed!.rates![f]!) : why}>
                {g !== undefined
                  ? `${fromWords(listed!.rates![f]!)}: ${listed!.rates![f]!.basis === "estimate" ? "~" : ""}${usd(g)}`
                  : why
                    ? "No list gives one: charged at full price"
                    : "No list gives one"}
              </span>
            </label>
          );
        })}
        {bad.length > 0 && <p style={{ ...HINT, color: "var(--ar-err)" }}>A price is a number, zero or more.</p>}
        {unpriced.length > 0 && (
          <p style={{ ...HINT, color: "var(--ar-warn)" }}>
            Neither Google&apos;s list nor Saros&apos;s gives a {unpriced.map((f) => LABELS[f].toLowerCase()).join(" or ")} price for this model: type one, or the model stays
            unpriced.
          </p>
        )}
      </div>
      <DialogFoot>
        <Button variant="secondary" onClick={useGoogle}>
          Use list prices
        </Button>
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" disabled={bad.length > 0} onClick={save}>
          Save prices
        </Button>
      </DialogFoot>
    </Dialog>
  );
}
