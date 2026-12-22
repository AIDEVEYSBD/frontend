"use client";

import { Field, Input } from "./forms";
import { Pick } from "./select";
import { Button } from "./ui";

/**
 * The agents an external agent's policy declares inside it: name, title, purpose and who usually starts each. A field of the
 * policy form, held by the form (`value`, `onChange`); the parent is picked from the names above it, never typed.
 */
export interface DeclaredAgent {
  name: string;
  title: string;
  purpose: string;
  /** Another declared name, or null. */
  parent: string | null;
}

export const DECLARED_MOST = 50;
const RULE = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** What stops the list from being sent, first problem first; "" when nothing does. The service checks the same rules. */
export function declaredProblem(list: DeclaredAgent[]): string {
  if (list.length > DECLARED_MOST) return `At most ${DECLARED_MOST} agents can be declared.`;
  const names = new Set<string>();
  for (const a of list) {
    if (!RULE.test(a.name)) return `"${a.name}" is not a name: use lowercase letters, digits and hyphens, as the app's calls send it.`;
    if (names.has(a.name)) return `${a.name} is declared twice.`;
    names.add(a.name);
    if (a.title.length > 80) return `The title of ${a.name} is longer than 80 characters.`;
    if (a.purpose.length > 300) return `The purpose of ${a.name} is longer than 300 characters.`;
  }
  const above = new Map(list.map((a) => [a.name, a.parent]));
  for (const a of list) {
    if (a.parent && !names.has(a.parent)) return `${a.name} is under ${a.parent}, which is not declared.`;
    const seen = new Set<string>();
    for (let at: string | null | undefined = a.name; at; at = above.get(at)) {
      if (seen.has(at)) return `${a.name} is its own parent, through ${[...seen].join(", ")}.`;
      seen.add(at);
    }
  }
  return "";
}

/** The policy field as it is sent: only when something is declared, each empty part left out. */
export function declaredSent(list: DeclaredAgent[]): { name: string; title?: string; purpose?: string; parent?: string }[] | undefined {
  if (!list.length) return undefined;
  return list.map((a) => ({ name: a.name, ...(a.title.trim() ? { title: a.title.trim() } : {}), ...(a.purpose.trim() ? { purpose: a.purpose.trim() } : {}), ...(a.parent ? { parent: a.parent } : {}) }));
}

export function SubagentsField({ value, onChange, seen = [], disabled = false }: { value: DeclaredAgent[]; onChange: (v: DeclaredAgent[]) => void; /** Names the app's calls already carry and the policy does not declare: added with one click. */ seen?: string[]; disabled?: boolean }) {
  const set = (i: number, change: Partial<DeclaredAgent>) => onChange(value.map((a, k) => (k === i ? { ...a, ...change } : a)));
  const remove = (i: number) => onChange(value.filter((_, k) => k !== i).map((a) => (a.parent === value[i].name ? { ...a, parent: null } : a)));
  const add = (name: string) => onChange([...value, { name, title: "", purpose: "", parent: null }]);
  const undeclared = seen.filter((s) => !value.some((a) => a.name === s));
  return (
    <div className="flex flex-col gap-3" data-subagents-field={value.length}>
      {undeclared.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-dim">
          Seen in its calls:
          {undeclared.map((s) => (
            <Button key={s} size="sm" variant="solid" tone="neutral" disabled={disabled} onClick={() => add(s)}>
              Add {s}
            </Button>
          ))}
        </div>
      )}
      {value.map((a, i) => (
        <div key={i} className="grid gap-2 rounded-md border border-line p-3 sm:grid-cols-2">
          <Field label="Name" hint="As the app's calls send it.">
            <Input value={a.name} mono disabled={disabled} onChange={(name) => onChange(value.map((x, k) => (k === i ? { ...x, name } : x.parent === a.name && a.name ? { ...x, parent: name } : x)))} />
          </Field>
          <Field label="Title">
            <Input value={a.title} disabled={disabled} onChange={(title) => set(i, { title })} />
          </Field>
          <Field label="What it is for">
            <Input value={a.purpose} disabled={disabled} onChange={(purpose) => set(i, { purpose })} />
          </Field>
          <Field label="Usually started by">
            <Pick value={a.parent ?? ""} disabled={disabled} onChange={(p) => set(i, { parent: p || null })} options={[{ value: "", label: "Not said" }, ...value.filter((x, k) => k !== i && x.name).map((x) => ({ value: x.name, label: x.title || x.name }))]} />
          </Field>
          <span className="sm:col-span-2">
            <Button size="sm" variant="quiet" disabled={disabled} onClick={() => remove(i)}>
              Remove
            </Button>
          </span>
        </div>
      ))}
      <span>
        <Button size="sm" variant="solid" tone="neutral" disabled={disabled || value.length >= DECLARED_MOST} onClick={() => add("")}>
          Add an agent
        </Button>
      </span>
      {/* A reviewed change's author is one of the policy's authors, who may not answer this agent's gates. */}
      <p className="text-[11.5px] text-faint">Whoever sends this change cannot answer this agent&rsquo;s approvals.</p>
    </div>
  );
}
