"use client";

import { useEffect, useState } from "react";
import { DrillModal } from "../drill";
import { Button, Chip, TextField } from "../kit/primitives";
import { refusalOf, searchPeople, SEARCH_MIN, type PersonRef } from "@/lib/api/add-requests";

/** People are found by name or email and picked; an id is never typed or shown. */

const LINE = { display: "flex", alignItems: "center", gap: 12, padding: "9px 12px", borderBottom: "1px solid var(--ar-raised)", minWidth: 0 } as const;
const FRAME = { border: "1px solid var(--ar-line)", borderRadius: 8, overflow: "hidden", background: "var(--ar-surface)" } as const;
const NOTE = { margin: 0, padding: "12px", fontSize: 12.5, color: "var(--ar-text3)" } as const;

function Who({ p, you = false }: { p: PersonRef; you?: boolean }) {
  return (
    <span style={{ minWidth: 0, flex: 1, overflowWrap: "anywhere", fontSize: 13 }}>
      {p.name || p.email}
      {you && " (you)"}
      {p.email && p.email !== p.name && <span style={{ display: "block", fontSize: 11.5, color: "var(--ar-text3)" }}>{p.email}</span>}
    </span>
  );
}

type Found = { q: string; people: PersonRef[]; error: string };

/** The search box and what it finds, to stand inside a form or in a window of its own (PeopleSearch). */
export function PeopleFinder({ picked, pickedWord, onPick, autoFocus = false, label = "Search people", verb = "Add", search = searchPeople, nobody = "Nobody matches." }: { picked: readonly string[]; /** Said beside someone picked already ("on the team"). */ pickedWord: string; onPick: (p: PersonRef) => void; autoFocus?: boolean; label?: string; /** The button beside each person. */ verb?: string; /** Who is asked for matches. */ search?: (q: string) => Promise<PersonRef[]>; /** Said when nobody matches. */ nobody?: string }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Found | null>(null);
  const asked = q.trim();
  const short = asked.length < SEARCH_MIN;
  useEffect(() => {
    if (short) return;
    let live = true;
    const t = setTimeout(() => {
      search(asked).then(
        (people) => live && setFound({ q: asked, people, error: "" }),
        (e: unknown) => live && setFound({ q: asked, people: [], error: refusalOf(e).error }),
      );
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [asked, short, search]);
  const now = !short && found?.q === asked ? found : null;
  const says = short ? `Type at least ${SEARCH_MIN} letters of a name or email.` : !now ? "Searching…" : now.error ? `People could not be searched. ${now.error}` : now.people.length ? "" : nobody;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <TextField type="search" autoFocus={autoFocus} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or email" aria-label={label} autoComplete="off" h={34} />
      <div style={FRAME} aria-live="polite">
        {says ? (
          <p style={{ ...NOTE, ...(now?.error ? { color: "var(--ar-err)" } : {}) }}>{says}</p>
        ) : (
          now?.people.map((p) => {
            const on = picked.includes(p.user_id);
            return (
              <div key={p.user_id} style={LINE}>
                <Who p={p} />
                {on ? (
                  <Chip>{pickedWord}</Chip>
                ) : (
                  <Button h={28} aria-label={`${verb} ${p.name || p.email}`} onClick={() => onPick(p)}>
                    {verb}
                  </Button>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

/** Search for people and pick them, one press each; those picked already say so. */
export function PeopleSearch({ title, picked, pickedWord, onPick, onClose, once = false, search, pickWord, nobody }: { title: string; picked: readonly string[]; pickedWord: string; onPick: (p: PersonRef) => void; onClose: () => void; /** Close after one pick. */ once?: boolean; search?: (q: string) => Promise<PersonRef[]>; pickWord?: string; nobody?: string }) {
  return (
    <DrillModal title={title} size="md" onClose={onClose} foot={<Button h={32} onClick={onClose}>Done</Button>}>
      <div style={{ padding: "14px 22px 18px" }}>
        <PeopleFinder
          autoFocus
          picked={picked}
          pickedWord={pickedWord}
          verb={pickWord}
          search={search}
          nobody={nobody}
          onPick={(p) => {
            onPick(p);
            if (once) onClose();
          }}
        />
      </div>
    </DrillModal>
  );
}

/** The app's team: the person adding it is on it from the start and stays; others are searched for. */
export function TeamStep({ team, me, owner, fixed = true, onChange }: { team: readonly PersonRef[]; me: string; owner: string; /** The owner was chosen, so they stay on the team; else the owner follows it. */ fixed?: boolean; onChange: (team: PersonRef[]) => void }) {
  const [adding, setAdding] = useState(false);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5, color: "var(--ar-text2)" }}>They connect it, make its key and see its runs, results and costs.</p>
      <ul aria-label="Team" style={{ ...FRAME, margin: 0, padding: 0, listStyle: "none" }}>
        {team.map((p) => (
          <li key={p.user_id} style={LINE}>
            <Who p={p} you={p.user_id === me} />
            {p.user_id === owner && <Chip>Owner</Chip>}
            {p.user_id !== me && (p.user_id !== owner || !fixed) && (
              <Button variant="ghost" h={28} aria-label={`Take ${p.name || p.email} off the team`} onClick={() => onChange(team.filter((x) => x.user_id !== p.user_id))}>
                Take off
              </Button>
            )}
          </li>
        ))}
      </ul>
      <span>
        <Button h={32} onClick={() => setAdding(true)}>
          Add people
        </Button>
      </span>
      {adding && <PeopleSearch title="Add people to the team" picked={team.map((p) => p.user_id)} pickedWord="on the team" onPick={(p) => onChange([...team, p])} onClose={() => setAdding(false)} />}
    </div>
  );
}
