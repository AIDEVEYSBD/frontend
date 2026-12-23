import type { FindingsSummary } from "@/lib/api/pending";

type Entry = FindingsSummary["workloads"][number];

/** One app of `GET /api/findings/summary`, as the service answers it (agentfactory/results/summary.py). */
export const appEntry = (workload: string, over: Partial<Entry> = {}): Entry => ({
  workload,
  name: workload,
  test_app: false,
  use_cases: [],
  runs: 0,
  reported: true,
  findings: 0,
  by_severity: {},
  by_status: {},
  verdicts: {},
  ...over,
});

/** The whole answer, its totals given: the console must show these and add nothing up itself. */
export const summaryAnswer = (workloads: Entry[], totals: Partial<FindingsSummary["totals"]> = {}): FindingsSummary => ({
  window: "7d",
  workloads,
  totals: { apps: workloads.length, runs: 0, findings: 0, by_severity: {}, by_status: {}, ...totals },
  scoped: false,
});
