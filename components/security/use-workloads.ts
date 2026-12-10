"use client";

import { workloadModesOf, type Served, type WorkloadMode } from "@/lib/api/security-ui";
import { useServed } from "./area";

/**
 * Every agent and application with its screening mode, in one read of the workload register (GET /api/workloads/register),
 * read again every `pollMs` while the tab is visible (0: no polling).
 */
export function useWorkloads(pollMs = 0): { served: Served<WorkloadMode[]> | null; all: WorkloadMode[]; reload: () => void } {
  const { served, reload } = useServed<unknown>("register", {}, {}, pollMs);
  const list = served?.state === "ok" ? workloadModesOf(served.data) : null;
  const read: Served<WorkloadMode[]> | null =
    served === null ? null : served.state !== "ok" ? served : list ? { state: "ok", data: list } : { state: "error", message: "GET /api/workloads/register answered without a list of workloads" };
  return { served: read, all: list ?? [], reload };
}
