/**
 * The AI paths' defaults: what each step of the onboarding bundle starts with, so a person can go straight to Review,
 * and the one-line summary each step shows until "Change" opens it. Pure.
 */
import { MODE_LABEL } from "@/lib/api/security-ui";
import type { CatalogueModel, Draft, StepId } from "../onboarding/logic";
import { newCaseName } from "../onboarding/logic";
import type { What } from "./logic";

/** Where a person approves an agent's actions at each level: each level asks for what the ones below it do, so from L3 every write waits. */
const GATE_FOR: Record<string, Draft["gateAt"]> = { L1: "destructive", L2: "risky", L3: "write", L4: "write", L5: "write" };

/** Where a person approves an agent's actions at a level; L0 and unknown levels approve nothing of their own. */
export const gateFor = (level: string): Draft["gateAt"] => GATE_FOR[level] ?? "";

/** Plain words for each level. */
export const AUTONOMY_WORDS: Record<string, string> = {
  L0: "Answers only; a person takes every action that matters",
  L1: "Acts, and a person approves anything destructive first",
  L2: "Acts within its own budget; a person approves anything risky first",
  L3: "Every change it makes passes an approval step",
  L4: "Works on its own within strict limits",
  L5: "Works on its own; every deployment is reviewed",
};

/** The same levels where the approval steps stand in a line of their own, which alone says what a person approves. */
export const AUTONOMY_SHORT: Record<string, string> = {
  L0: "Answers only",
  L1: "Acts under supervision",
  L2: "Acts within its own budget",
  L3: "Acts under close supervision",
  L4: "Works on its own within strict limits",
  L5: "Works on its own",
};

/** The first model the catalogue offers that is cleared for the data the draft handles and still served. */
export function defaultModel(models: readonly CatalogueModel[] | null, ceiling: Draft["ceiling"]): string | null {
  return models?.find((m) => !m.withdrawn && m.cleared_for.includes(ceiling))?.id ?? null;
}

/** The draft with every empty default filled; what the person set is kept. No level is filled in: it stays "Not set" until a person picks one. */
export function withDefaults(d: Draft, models: readonly CatalogueModel[] | null): Draft {
  const model = d.models.length ? null : defaultModel(models, d.ceiling);
  return {
    ...d,
    ...(model ? { models: [model] } : {}),
  };
}

const none = (v: string) => (v.trim() ? v.trim() : "");

/** The one-line summary of a step's settings. */
export function summaryOf(step: StepId, d: Draft, what: What): string {
  switch (step) {
    case "usecase":
      return `${d.useCase ? "An existing use case" : `New use case "${newCaseName(d) || "named after it"}"`} · ${AUTONOMY_WORDS[d.autonomy] ?? "autonomy level not set"} · most sensitive data: ${d.ceiling}`;
    case "models":
      return d.models.length ? `${d.models.join(", ")}${d.fallbacks.length ? `; if it fails: ${d.fallbacks.join(", ")}` : ""}` : "No model yet";
    case "tools":
      return `${d.grants.length ? `May use: ${d.grants.join(", ")}` : "No tools"} · ${d.gateAt ? `a person approves ${d.gateAt === "destructive" ? "destructive" : `${d.gateAt} and riskier`} actions first` : "no action waits for a person"}`;
    case "prompt":
      return `${none(d.systemPrompt) ? "Its own instructions" : "No instructions of its own"} · ${d.stores.length ? `${d.stores.length} document source${d.stores.length === 1 ? "" : "s"}` : what === "rag" ? "no documents yet" : "no documents"}`;
    case "screening":
      return `${d.preset ? `Screening: ${d.preset}` : "Standard screening"} · ${d.screeningMode ? `asks for ${MODE_LABEL[d.screeningMode]}` : "the approver chooses how its rules apply"}`;
    case "limits": {
      const parts = [d.rpm && `${d.rpm} requests a minute`, d.tokensPerDay && `${d.tokensPerDay} tokens a day`, d.costPerDay && `$${d.costPerDay} a day`, d.budget && `$${d.budget} a ${d.budgetPeriod}`].filter(Boolean);
      return parts.length ? parts.join(" · ") : "No limits beyond the platform's own";
    }
    default:
      return "";
  }
}

/** The steps shown open rather than as a summary: the review, and the documents of a chatbot with documents (the name and owner have their own short step). */
export const alwaysOpen = (step: StepId, what: What): boolean => step === "review" || (what === "rag" && step === "prompt");
