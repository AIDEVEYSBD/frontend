"use client";

import { useState } from "react";
import { Bone, Button, Chip } from "../../kit/primitives";
import { explain, type App, type Explained, type Grant, type Read, type Scopes } from "@/lib/api/access-ui";
import { SAROS_APP, accessText, appName, words } from "../people-logic";
import { useRead } from "../parts";
import { scopeOptions, useScopes, whereText } from "../who-picker";
import { machineKind, openApps, type Holder } from "./logic";
import { BODY, Choose, HINT, Labelled, ReadFailed } from "./parts";

/**
 * "Why can they do this?", for a person, a group's members or a machine, and for someone who may not. The answer is the service's own
 * decision, with the access behind it; asking changes nothing and is not logged as a use.
 */

/** Entering an app, which every role in it gives; Saros has no such action of its own. */
const ENTER = "enter";
const it = (kind: Holder["kind"]) => (kind === "machine" ? "It" : "They");

/** The answer in one plain sentence, from what the service decided and what they hold. */
export function whyText(row: Pick<Holder, "kind" | "name">, app: string, action: string, e: Explained, apps: App[] | null, placed = false): string {
  const they = it(row.kind);
  const name = appName(app, apps);
  if (e.blocked) return `No. ${row.name} is ${/held/.test(e.blocked) ? "kept out" : "disabled"}, so nothing they hold applies.`;
  if (e.allowed) return e.because?.length ? "Yes, because of this access:" : `Yes. ${row.name} was made with this permission.`;
  if (/^only a key or a service/.test(e.reason ?? "")) return "No. Only a key or a service can do this, whatever a person holds.";
  if (/never let in/.test(e.reason ?? "")) return `No. ${they} is never let in for this, whatever its role includes.`;
  if (/can never hold/.test(e.reason ?? "")) return `No. ${they} can never be given this.`;
  const gives = (g: Grant) => action === ENTER || apps?.find((a) => a.name === app)?.roles?.find((r) => r.name === g.role)?.actions.includes(action);
  if (e.holds?.some(gives)) return placed ? "No. The access that includes this applies in other places:" : "Not everywhere. The access that includes this applies only here:";
  return e.holds?.length ? `No. ${they} ${row.kind === "machine" ? "has" : "have"} access to ${name}, but no role that includes this:` : `No. ${they} ${row.kind === "machine" ? "has" : "have"} no access to ${name}.`;
}

function Piece({ grant: g, apps, scopes, member }: { grant: Grant; apps: App[] | null; scopes: Scopes | null; member: boolean }) {
  return (
    <li style={{ padding: "8px 12px", borderTop: "1px solid var(--ar-raised)", minWidth: 0 }} data-why-grant={g.id}>
      <div style={{ fontSize: 13, fontWeight: 500, overflowWrap: "anywhere" }}>{accessText(g, apps)}</div>
      <div style={{ ...BODY, overflowWrap: "anywhere" }}>{g.global ? "Everywhere" : whereText(g.scopes.map((s) => s.ref), scopes)}</div>
      {member && g.principal.kind === "group" && <div style={HINT}>Through the group {g.principal.label}</div>}
    </li>
  );
}

export function WhyTab({ row, apps }: { row: Holder; apps: App[] | null }) {
  const { scopes, failed } = useScopes();
  const [q, setQ] = useState<{ app: string; action: string; places: string[] }>({ app: "", action: "", places: [] });
  const app = apps?.find((a) => a.name === q.app);
  const asked = q.app && q.action ? { principal: row.key, app: q.app, action: q.action, ...(q.places.length ? { tags: q.places.join(",") } : {}) } : null;
  const { read, reload } = useRead<Explained | null>((): Promise<Read<Explained | null>> => (asked ? explain(asked) : Promise.resolve({ state: "ok", data: null })), [JSON.stringify(asked)]);
  const places = scopeOptions(scopes)?.map((o) => ({ key: o.key, title: o.title, sub: o.sub })) ?? null;
  const actions = app ? [...(q.app === SAROS_APP ? [] : [{ key: ENTER, title: "Open the app" }]), ...(app.actions ?? []).filter((a) => !a.retired && a.name !== ENTER).map((a) => ({ key: a.name, title: (a.means || words(a.name)).replace(/\.$/, "") }))] : null;
  const said = asked && read?.state === "ok" ? read.data : null;
  const shown = said ? (said.allowed ? said.because : said.blocked ? [] : said.holds) ?? [] : [];
  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {row.kind === "group" && <p style={BODY}>What this group alone gives everyone in it.</p>}
      {asked && (
        <div aria-live="polite" data-why={said ? (said.allowed ? "yes" : "no") : ""}>
          {!read && <div style={{ border: "1px solid var(--ar-line)", borderRadius: 8, padding: "10px 12px" }} aria-busy="true"><Bone size={13} lineHeight={1.6} width="60%" /><Bone size={12.5} lineHeight={1.6} width="80%" delay={1} /></div>}
          {read && read.state !== "ok" && <ReadFailed what="The answer" read={read} onRetry={reload} />}
          {said && (
            <div style={{ border: "1px solid var(--ar-line)", borderRadius: 8, overflow: "hidden" }}>
              <div style={{ display: "flex", gap: 10, alignItems: "flex-start", padding: "10px 12px" }}>
                <Chip tone={said.allowed ? "ok" : "err"}>{said.allowed ? "Allowed" : "Not allowed"}</Chip>
                <span style={{ ...BODY, color: "var(--ar-text)", minWidth: 0, overflowWrap: "anywhere" }}>{whyText(row, q.app, q.action, said, apps, q.places.length > 0)}</span>
              </div>
              {shown.length > 0 && <ul style={{ margin: 0, padding: 0, listStyle: "none" }}>{shown.map((g) => <Piece key={g.id} grant={g} apps={apps} scopes={scopes} member={row.kind === "user"} />)}</ul>}
              {said.beside?.map((line) => <p key={line} style={{ ...HINT, padding: "8px 12px", borderTop: "1px solid var(--ar-raised)" }}>{line.replace(/\.$/, "")}.</p>)}
            </div>
          )}
        </div>
      )}
      <Labelled label="In the app">
        <Choose label="App" noun="apps" options={apps ? openApps(apps).map((a) => ({ key: a.name, title: appName(a.name, apps), sub: a.name === SAROS_APP ? "This console" : undefined })) : null} picked={q.app ? [q.app] : []} onPick={([k]) => setQ({ ...q, app: k, action: "" })} />
      </Labelled>
      {app && (
        <Labelled label={`Can ${row.kind === "machine" ? "it" : "they"}`}>
          <Choose key={q.app} label="Action" noun="actions" options={actions} picked={q.action ? [q.action] : []} onPick={([k]) => setQ({ ...q, action: k, ...(k === ENTER ? { places: [] } : {}) })} empty="This app has no actions yet." />
        </Labelled>
      )}
      {app && q.action && q.action !== ENTER && (
        <Labelled label="For something in" hint={q.places.length ? undefined : "Nothing picked asks about everywhere. Pick a place to ask about that place."}>
          <Choose label="Places" noun="places" many options={places} failed={failed} picked={q.places} onPick={(k) => setQ({ ...q, places: k })} empty="No places are set up yet." />
          {q.places.length > 0 && <Button variant="ghost" h={26} style={{ alignSelf: "flex-start" }} onClick={() => setQ({ ...q, places: [] })}>Clear the places</Button>}
        </Labelled>
      )}
      {row.kind === "user" && !row.user?.invite && <p style={HINT}>Their groups count while they are signed in with Entra; Google sign-in does not tell Saros their groups.</p>}
      {row.kind === "machine" && row.machine && <p style={HINT}>{machineKind(row.machine.kind)}. What it was made with counts too.</p>}
    </section>
  );
}
