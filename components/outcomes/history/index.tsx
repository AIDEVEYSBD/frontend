"use client";

import type { ResultsHistoryProps } from "@/lib/api/results-view";

/** Placeholder so that the page compiles; night/pm-res-history holds the real one and replaces this file. */
export function ResultsHistory({ tool }: ResultsHistoryProps) {
  return <p data-results-history="" style={{ fontSize: 12.5, color: "var(--ar-text3)" }}>{`History of ${tool.name}`}</p>;
}
