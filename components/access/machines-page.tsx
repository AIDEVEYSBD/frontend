"use client";

import { Suspense } from "react";
import { PageHeader } from "../section";
import { Iam } from "../iam";
import { ApiKeys } from "../api-keys";
import { Keys } from "../settings";
import { AuthorizationView } from "../authorization";
import { Embedded, ViewSwitch, useView } from "../shell/views";

/**
 * Agents and API keys: every identity that is not a person. Agents (the register's keys, agents, services and tool
 * servers, with who answers for each, the findings and their actions), API keys (new, rotate, revoke), stored
 * credentials (the vault), and the outside issuers trusted to vouch for workloads.
 */
const VIEWS = [
  { value: "agents", label: "Agents" },
  { value: "keys", label: "API keys" },
  { value: "credentials", label: "Stored credentials" },
  { value: "issuers", label: "Trusted issuers" },
] as const;
type View = (typeof VIEWS)[number]["value"];
const IDS = VIEWS.map((v) => v.value) as View[];

export function MachinesPage() {
  return (
    <Suspense>
      <Body />
    </Suspense>
  );
}

function Body() {
  const [view, setView] = useView<View>(IDS);
  return (
    <div className="flex w-full flex-col">
      <div className="mx-auto flex w-full max-w-[1520px] flex-col gap-3 px-5 pt-7">
        <PageHeader title="Agents and API keys">Everything that acts here without being a person.</PageHeader>
        <ViewSwitch label="Agents and API keys" views={[...VIEWS]} value={view} onChange={setView} />
      </div>
      <Embedded.Provider value>
        {view === "agents" && (
          <div className="mx-auto w-full max-w-[1520px] px-5 py-5">
            <Iam machinesOnly />
          </div>
        )}
        {view === "keys" && (
          <div className="mx-auto w-full max-w-[1520px] px-5 py-5">
            <section className="overflow-hidden rounded-lg border border-line bg-surface elev-1">
              <ApiKeys />
            </section>
          </div>
        )}
        {view === "credentials" && (
          <div className="mx-auto w-full max-w-[1520px] px-5 py-5">
            <section className="overflow-hidden rounded-lg border border-line bg-surface elev-1">
              <Keys />
            </section>
          </div>
        )}
        {view === "issuers" && <AuthorizationView />}
      </Embedded.Provider>
    </div>
  );
}
