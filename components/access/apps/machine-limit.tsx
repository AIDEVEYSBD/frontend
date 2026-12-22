"use client";

import type { App, Role } from "@/lib/api/access-ui";
import { Callout } from "../../kit/primitives";
import { appName, words } from "../people-logic";

/** What a machine never gets from a role, whoever gives it: the actions only a person may hold. */
export function keptFromMachines(app: Pick<App, "actions"> | undefined, role: Pick<Role, "actions"> | undefined): { never: string[]; rest: boolean } {
  const only = (app?.actions ?? []).filter((a) => a.peopleOnly && role?.actions.includes(a.name));
  return { never: only.map((a) => (a.means || words(a.name)).replace(/\.$/, "")), rest: (role?.actions.length ?? 0) > only.length };
}

/** Said where a machine is about to be given such a role. Nothing for any other role. */
export function MachineLimit({ app, role }: { app: App | undefined; role: Role | undefined }) {
  const { never, rest } = keptFromMachines(app, role);
  if (!app || !never.length) return null;
  return (
    <div data-machine-limit="">
      <Callout>
        A machine can never do this in {appName(app.name, [app])}, whatever its role: {never.join("; ")}. {rest ? "It gets the rest of the role." : "This role gives it nothing."}
      </Callout>
    </div>
  );
}
