"use client";

import { AgentsInsideSection } from "./agents-inside";
import { Subagents } from "./connect/subagents";

/**
 * The agents inside one app, on its record: what each did (figures from its calls), then the list its policy declares, which an admin
 * changes as the app's team does. `<SubagentsRecord workload={id} />`.
 */
export function SubagentsRecord({ workload }: { workload: string }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14, minWidth: 0 }}>
      <AgentsInsideSection of={{ workload }} />
      <Subagents reference={workload} />
    </div>
  );
}
