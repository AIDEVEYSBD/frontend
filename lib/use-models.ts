"use client";

import { useCallback, useEffect, useState } from "react";
import { ApiError, getJson } from "@/lib/api/shell";

/**
 * The models this factory offers — the list picked on the Configuration page,
 * not the whole catalogue. Every model dropdown in the builder reads this, so
 * changing the offer in one place changes it everywhere.
 */
export type ModelClass = "small" | "medium" | "large";

export interface OfferedModel {
  id: string;
  label: string;
  /** Capability tier the operator assigned on the Configuration page. */
  class?: ModelClass;
  /** The endpoint this model is called on (lib/providers.ts). */
  provider?: string;
  /** USD per million tokens; null when no price is set. */
  price_in?: number | null;
  price_out?: number | null;
  /** The data classes this model is cleared for; null when the answer does not say (unknown, never "cleared for nothing"). */
  cleared_for?: string[] | null;
  /**
   * Why the service will refuse a call to this model now (`GET /api/config` `unusable`, W3-security-ui-29): held until its
   * admission probe passes, a failed probe, an expired scan. Null when the service says nothing against it.
   */
  unusable?: string | null;
}

export const MODEL_CLASSES: ModelClass[] = ["small", "medium", "large"];

/** How long the models read waits before it says the service did not answer. */
export const MODELS_WAIT_MS = 15_000;

export interface OfferedModels {
  models: OfferedModel[];
  defaultModel: string;
  classDefaults: Partial<Record<ModelClass, string>>;
}

/** `GET /api/config`'s answer as the pickers read it; throws when the answer carries no model list. */
export function offeredModelsOf(d: unknown): OfferedModels {
  const o = d && typeof d === "object" ? (d as Record<string, unknown>) : null;
  if (!o || !Array.isArray(o.models)) throw new Error("GET /api/config answered without a list of models");
  const models = (o.models as Record<string, unknown>[])
    .filter((m) => m && typeof m === "object" && m.id)
    .map((m) => ({
      ...(m as unknown as OfferedModel),
      id: String(m.id),
      label: String(m.label || m.id),
      cleared_for: Array.isArray(m.cleared_for) ? m.cleared_for.map(String) : null,
      unusable: typeof m.unusable === "string" && m.unusable ? m.unusable : null,
    }));
  return {
    models,
    defaultModel: models.length ? String(o.default_model || models[0].id) : "",
    classDefaults: o.class_defaults && typeof o.class_defaults === "object" ? (o.class_defaults as Partial<Record<ModelClass, string>>) : {},
  };
}

/**
 * `read` turns true once `GET /api/config` has answered with the list (an
 * empty one included); `error` says why it could not be read, so a picker
 * never goes blank without a word. The read goes through shell's getJson (left
 * when the person moves to another page) and gives up after MODELS_WAIT_MS with
 * an error naming the address, so a stalled request never leaves a picker loading.
 */
export function useModels(): OfferedModels & { read: boolean; error: string; retry: () => void } {
  const [got, setGot] = useState<OfferedModels>({ models: [], defaultModel: "", classDefaults: {} });
  const [read, setRead] = useState(false);
  const [error, setError] = useState("");
  /** Bumped by `retry()`: each value is one more read (W3-security-ui-14). */
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let stop = false;
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, MODELS_WAIT_MS);
    getJson("/api/config", { read: offeredModelsOf, signal: controller.signal })
      .then((d) => {
        if (stop) return;
        setRead(true);
        setError("");
        setGot(d);
      })
      .catch((e) => {
        if (stop) return;
        if (timedOut) setError(`GET /api/config did not answer within ${MODELS_WAIT_MS / 1000} s`);
        else if (e instanceof ApiError) setError(e.status ? `${e.text} (${e.status} from GET /api/config)` : e.text);
        else if ((e as Error)?.name !== "AbortError") setError((e as Error).message || "the service did not answer GET /api/config");
      })
      .finally(() => clearTimeout(timer));
    return () => {
      stop = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [attempt]);

  /** Read again after an error (a stalled or refused read): one new GET, the error cleared while it waits. */
  const retry = useCallback(() => {
    setError("");
    setAttempt((n) => n + 1);
  }, []);

  return { ...got, read, error, retry };
}
