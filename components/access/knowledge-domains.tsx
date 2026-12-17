"use client";

import { useState } from "react";
import { Button } from "../ui";
import { DrillModal } from "../drill";
import { Field, Input } from "../forms";
import { putDomain, putStoreDomain, readDomains, unavailableText, type KnowledgeDomain, type Read } from "@/lib/api/access-ui";
import { ReadNote, useRead } from "./parts";

/** The domain a store is in, from the domains' own lists of their stores; null when it is in none. */
export function domainOfStore(domains: readonly KnowledgeDomain[], store: string): KnowledgeDomain | null {
  return domains.find((d) => d.stores.includes(store)) ?? null;
}

/** A new domain's id from its name: lower case, words joined by "-", at most 60 characters. */
export function domainIdOf(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
}

/** Use cases as typed (comma or newline separated) to the list the route takes. */
export function splitUseCases(text: string): string[] {
  return text.split(/[,\n]/).map((u) => u.trim()).filter(Boolean);
}

function failedText(r: Read<unknown>): string {
  return r.state === "unavailable" ? unavailableText(r) : r.state === "error" ? r.message : "";
}

/** A domain's name, accountable owner and use cases served, or that the store is in none. */
export function DomainFacts({ domain }: { domain: KnowledgeDomain | null }) {
  if (!domain) return <span className="text-[11.5px] text-faint">No domain</span>;
  return (
    <>
      <span className="text-[12px] font-medium text-fg">{domain.name || domain.id}</span>
      <span className="text-[11px] text-dim">owner {domain.owner || "not recorded"}</span>
      <span className="text-[11px] text-faint">{domain.useCases.length ? `serves ${domain.useCases.join(", ")}` : "serves no use case yet"}</span>
    </>
  );
}

/**
 * The store's domain (api/knowledge.md §9.2) beside the corpus pick: its name, accountable owner and the use cases it serves,
 * or that the store is in none. Edit opens a dialog that saves through knowledge's routes; a refusal shows the service's
 * sentence. A service that does not serve domains says not available; a failed read says so, never "no domain".
 */
export function StoreDomain({ store }: { store: string }) {
  const { read, reload } = useRead(() => readDomains(), []);
  const [editing, setEditing] = useState(false);
  if (read === null) return <span className="text-[11px] text-faint">Reading the domain…</span>;
  if (read.state !== "ok")
    return (
      <span className="flex items-center gap-2" data-domain={read.state}>
        <span className="text-[11px] text-faint">Domain</span>
        {read.state === "error" ? <span className="text-[11px] text-err">The domains could not be read: {read.message}</span> : <ReadNote read={read} />}
      </span>
    );
  const domain = domainOfStore(read.data, store);
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1" data-domain={domain ? domain.id : "none"}>
      <span className="text-[11px] text-faint">Domain</span>
      <DomainFacts domain={domain} />
      <Button size="sm" variant="solid" tone="neutral" permission="configure" onClick={() => setEditing(true)}>
        {domain ? "Edit domain" : "Put in a domain"}
      </Button>
      {editing && (
        <DomainDialog
          store={store}
          domain={domain}
          existing={read.data}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            reload();
          }}
        />
      )}
    </span>
  );
}

/**
 * What Save sends for a store: the domain's own PUT unless the store joins a domain that already exists under the id the
 * name gives (a new name must never overwrite another domain's owner and use cases), then the store's PUT when it is in none.
 */
export function savePlan(domain: KnowledgeDomain | null, id: string, existing: readonly KnowledgeDomain[]): { putDomain: boolean; placeStore: boolean; joins: KnowledgeDomain | null } {
  const joins = domain ? null : existing.find((d) => d.id === id) ?? null;
  return { putDomain: joins === null, placeStore: domain === null, joins };
}

/**
 * Edit the store's domain, or make one and put the store in it: `PUT /api/knowledge/domains/{id}` with name, owner and use
 * cases, then `PUT /api/knowledge/stores/{store}/domain` when the store is not in it yet. A name whose id is an existing
 * domain puts the store in that domain and leaves the domain as it is.
 */
export function DomainDialog({ store, domain, existing = [], onClose, onSaved }: { store: string; domain: KnowledgeDomain | null; existing?: readonly KnowledgeDomain[]; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(domain?.name ?? "");
  const [owner, setOwner] = useState(domain?.owner ?? "");
  const [useCases, setUseCases] = useState(domain?.useCases.join(", ") ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const id = domain?.id ?? domainIdOf(name);
  const plan = savePlan(domain, id, existing);

  const save = async () => {
    setBusy(true);
    setError("");
    if (plan.putDomain) {
      const put = await putDomain(id, { name, owner, useCases: splitUseCases(useCases) });
      if (put.state !== "ok") {
        setBusy(false);
        setError(failedText(put));
        return;
      }
    }
    if (plan.placeStore) {
      const placed = await putStoreDomain(store, id);
      if (placed.state !== "ok") {
        setBusy(false);
        setError(`The domain ${id} was saved, but the store was not put in it: ${failedText(placed)}`);
        return;
      }
    }
    setBusy(false);
    onSaved();
  };

  return (
    // A modal of its own, not the shell's Dialog: that one puts its body in a <p>, and a form's fields are blocks, which a <p>
    // may not hold (React's "<div> cannot be a descendant of <p>", a hydration error).
    <DrillModal title={domain ? `Domain ${domain.name || domain.id}` : `Put ${store} in a new domain`} size="md" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4" data-domain-form>
        <Field label="Name">
          <Input value={name} onChange={setName} />
        </Field>
        {!domain && (
          <span className="text-[11px] text-faint" data-joins={plan.joins ? plan.joins.id : undefined}>
            {plan.joins ? `${id} exists (owner ${plan.joins.owner || "not recorded"}): the store joins it, and it stays as it is.` : `Its id: ${id || "(give it a name)"}`}
          </span>
        )}
        <Field label="Owner">
          <Input value={owner} onChange={setOwner} placeholder="The accountable person or team" />
        </Field>
        <Field label="Use cases">
          <Input value={useCases} onChange={setUseCases} placeholder="Use case ids, comma separated" />
        </Field>
        {error && (
          <span className="text-[11.5px] leading-[1.5] text-err" role="alert">
            {error}
          </span>
        )}
        <span className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" variant="solid" tone="ink" permission="configure" loading={busy} onClick={save}>
            Save
          </Button>
        </span>
      </div>
    </DrillModal>
  );
}
