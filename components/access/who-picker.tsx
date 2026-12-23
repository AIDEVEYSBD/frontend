"use client";

import { useEffect, useMemo, useState } from "react";
import { readGrants, readScopeTree, readUsers, sentenceOf, type Scopes, type Where } from "@/lib/api/access-ui";
import { useSession } from "@/lib/use-session";
import { PickOne, PickSome } from "../pick/pick";
import type { PickOption } from "../pick/logic";
import { RadioCards } from "../pick/wizard";
import { groupsOffered } from "./people-logic";
import { scopePath } from "./logic";

/**
 * The pickers every access task shares: who (people, and directory groups where the sign-in lets Saros judge group
 * grants), and where access applies (Everywhere, or values of the scope tree). Read live; the asker is shown and
 * cannot be picked, since nobody gives themselves access.
 */

export const SELF_LINE = "You cannot give yourself access; another admin does it.";

export interface WhoOptions {
  options: PickOption[] | null;
  failed: string | null;
  /** Whether groups are offered (the deployment signs in with Entra directly). */
  groups: boolean;
}

/** People (`user:<id>`) and, in Entra mode, the directory groups that already hold access (`group:<object id>`). */
export function useWhoOptions(): WhoOptions {
  const { session } = useSession();
  const groups = groupsOffered(session?.via);
  const [got, setGot] = useState<{ options: PickOption[] | null; failed: string | null }>({ options: null, failed: null });
  const me = session?.userId ?? "";
  const myMail = (session?.email ?? "").toLowerCase();
  useEffect(() => {
    let live = true;
    void Promise.all([readUsers(), groups ? readGrants({ state: "live" }) : Promise.resolve(null)]).then(([u, g]) => {
      if (!live) return;
      if (u.state !== "ok") return setGot({ options: null, failed: `The people could not be read: ${sentenceOf(u)}` });
      const people: PickOption[] = u.data.map((x) => {
        const self = (me && x.id === me) || (myMail && (x.email ?? "").toLowerCase() === myMail);
        return { key: `user:${x.id}`, title: x.name, sub: x.email ?? undefined, also: x.email ?? undefined, ...(self ? { off: SELF_LINE } : {}) };
      });
      const seen = new Map<string, string>();
      if (g && g.state === "ok") for (const gr of g.data) if (gr.principal.kind === "group") seen.set(gr.principal.id, gr.principal.label || "Directory group");
      const groupRows: PickOption[] = [...seen].map(([id, label]) => ({ key: `group:${id}`, title: label, sub: "Directory group" }));
      setGot({ options: [...people.sort((a, b) => a.title.localeCompare(b.title)), ...groupRows], failed: null });
    });
    return () => {
      live = false;
    };
  }, [groups, me, myMail]);
  return { ...got, groups };
}

/** The scope tree, read live. */
export function useScopes(): { scopes: Scopes | null; failed: string | null } {
  const [got, setGot] = useState<{ scopes: Scopes | null; failed: string | null }>({ scopes: null, failed: null });
  useEffect(() => {
    let live = true;
    void readScopeTree().then((r) => live && setGot(r.state === "ok" ? { scopes: r.data, failed: null } : { scopes: null, failed: `The scopes could not be read: ${sentenceOf(r)}` }));
    return () => {
      live = false;
    };
  }, []);
  return got;
}

/** Scope values as picker options: each by its path in the tree, its type beside it. */
export function scopeOptions(scopes: Scopes | null): PickOption[] | null {
  if (!scopes) return null;
  const typeName = (t: string) => scopes.types.find((x) => x.name === t)?.label || t;
  return scopes.values
    .map((v) => ({ key: v.ref, title: scopePath(v.id, scopes.values).join(" › "), sub: typeName(v.type) }))
    .sort((a, b) => a.title.localeCompare(b.title));
}

/** How picked places combine, in one short line (the rule is `authz/scopes.py covers`). */
export const COMBINE_LINE = "Places of one type are alternatives; different types must all match; a type you leave out is not restricted.";

/** Picked places as the service reads them: "Region: EU or US, and Domain: DLP"; "Everywhere" when that was picked. */
export function whereText(where: Where | null, scopes: Scopes | null): string {
  if (where === null) return "Not chosen";
  if (where === "everywhere") return "Everywhere";
  const byType = new Map<string, string[]>();
  for (const ref of where) {
    const v = scopes?.values.find((x) => x.ref === ref || x.id === ref);
    const type = v?.type ?? ref.split(":")[0];
    byType.set(type, [...(byType.get(type) ?? []), v?.label || v?.value || ref]);
  }
  return [...byType].map(([t, names]) => `${scopes?.types.find((x) => x.name === t)?.label || t}: ${names.join(" or ")}`).join(", and ");
}

/**
 * Where access applies: Everywhere (picked, never assumed), or only at the picked scope values and beneath them. `null` while nothing is
 * chosen. `everywhereOff` says why Everywhere cannot be chosen here (a change of an existing grant never widens it to all).
 */
export function WhereAccess({ scopes, failed, value, onChange, everywhereOff, noPlaces }: { /** Why only Everywhere can be chosen. */ noPlaces?: string; scopes: Scopes | null; failed: string | null; value: Where | null; onChange: (v: Where | null) => void; everywhereOff?: string }) {
  const options = useMemo(() => scopeOptions(scopes), [scopes]);
  const [mode, setMode] = useState<"" | "all" | "some">(everywhereOff ? "some" : value === null ? "" : value === "everywhere" ? "all" : "some");
  const picked = value === null || value === "everywhere" ? [] : value;
  return (
    <div className="flex flex-col gap-3">
      {!everywhereOff && (
        <RadioCards<"all" | "some">
          label="Where it applies"
          value={mode}
          onPick={(m) => {
            setMode(m);
            onChange(m === "all" ? "everywhere" : null);
          }}
          options={[
            { id: "all", name: "Everywhere", gloss: "Every scope value, now and later." },
            { id: "some", name: "Only in some places", gloss: "Pick scope values; it applies there and beneath them." },
          ].filter((o): o is { id: "all" | "some"; name: string; gloss: string } => !noPlaces || o.id === "all")}
        />
      )}
      {noPlaces && <p className="text-[12.5px] text-dim">{noPlaces}</p>}
      {everywhereOff && <p className="text-[12.5px] text-dim">{everywhereOff}</p>}
      {mode === "some" && !noPlaces && (
        <>
          <PickSome label="Scope values" options={options} failed={failed} value={picked} onChange={(v) => onChange(v.length ? v : null)} empty="No scope values yet." moreTitle="Choose where it applies" />
          <p className="m-0 text-[12px] text-faint">{COMBINE_LINE}</p>
          {picked.length > 1 && <p className="m-0 text-[12.5px] text-fg" data-where="">{whereText(picked, scopes)}</p>}
        </>
      )}
    </div>
  );
}

/** One person or group. `newLabel`/`onNew` add "New person..." at the top where people can be added ahead of sign-in. */
export function WhoPick({ who, value, onChange, newLabel, onNew }: { who: WhoOptions; value: string; onChange: (k: string) => void; newLabel?: string; onNew?: () => void }) {
  return <PickOne label="Who" options={who.options} failed={who.failed} value={value} onChange={onChange} newLabel={newLabel} onNew={onNew} moreTitle="Choose a person" empty="Nobody has signed in yet." />;
}
