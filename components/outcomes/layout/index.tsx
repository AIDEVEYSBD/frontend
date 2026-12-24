"use client";

import type { ResultsLayoutProps } from "@/lib/api/results-view";

/** Placeholder so that the page compiles; night/pm-res-layout holds the real one and replaces this file. */
export function ResultsLayout({ tool, run }: ResultsLayoutProps) {
  return <p data-results-layout="" style={{ fontSize: 12.5, color: "var(--ar-text3)" }}>{`Results of ${tool.name}, ${run}`}</p>;
}
