"use client";

import { readOr, registerOf, securityPath, type WorkloadMode } from "@/lib/api/security-ui";
import { useResource, type Resource } from "@/components/shell/resource";

const readRegister = readOr(registerOf, "GET /api/workloads/register", "a list of workloads");

/**
 * Every agent and application with its screening mode, in one read of the workload register (GET /api/workloads/register),
 * read again every `pollMs` while the tab is visible (0: no polling). `all` is empty until the register is read.
 */
export function useWorkloads(pollMs = 0): { register: Resource<{ workloads: WorkloadMode[]; scoped: boolean | null }>; all: WorkloadMode[] } {
  const register = useResource(securityPath("register"), readRegister, { pollMs });
  return { register, all: register.data?.workloads ?? [] };
}
