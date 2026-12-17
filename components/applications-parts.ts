import type { AnswerMode, Policy } from "@/lib/api/l4";

/**
 * The words a chatbot's or RAG app's figures and policy are said in, shared by its record (Apps and agents) and its
 * dashboard: a cost with its unpriced calls, the answer modes, a policy in one line.
 */

export const money = (c: number) => (c === 0 ? "$0.00" : c < 0.01 ? `$${c.toFixed(6).replace(/0+$/, "")}` : c < 100 ? `$${c.toFixed(2)}` : `$${Math.round(c).toLocaleString("en-GB")}`);

/** A cost the service answered: a sum, or "no price set" when every call in it was unpriced. Unpriced calls beside a sum are named. */
export function costLine(cost: number | null, unpriced: number): string {
  if (cost === null) return unpriced ? "no price set" : "unknown";
  return unpriced ? `${money(cost)} + ${unpriced} unpriced` : money(cost);
}

/** How a chatbot may answer a person in the console's chat (the policy's `answers`); the choices and what they mean. */
export const ANSWER_OPTIONS: { value: AnswerMode; label: string }[] = [
  { value: "text", label: "Text" },
  { value: "blocks", label: "Text and blocks" },
];
export const ANSWERS_HINT = "Blocks: tiles, tables, charts or steps, checked before they are shown.";

/** A policy in one line: data class, models, rate, budget. */
export function policyLine(p: Policy): string {
  const rate = p.rate_per_minute === null ? "no rate limit" : `${p.rate_per_minute}/min`;
  const budget = p.budget ? `${money(p.budget.amount_usd)} a ${p.budget.period}` : "no budget";
  return `${p.data_class} · ${rate} · ${budget}`;
}
