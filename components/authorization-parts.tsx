"use client";

import type { ReactNode } from "react";
import { Mono, Status, Tag, type Tone } from "./ui";
import { ago } from "./identity-shared";
import { whenFull } from "./dataset-parts";
import type { AuthServer, AuthServerActsAs, AuthServerPurpose, AuthServerRegistration, AuthServerState } from "@/lib/api/pending";

/**
 * What the authorization servers page, its add dialog and its issuer modal
 * share: how a server's purpose, registration, state and subjects are
 * worded, and one server drawn whole. Nothing here holds a record.
 */

export const PURPOSES: Record<AuthServerPurpose, { label: string; line: string }> = {
  upstream: {
    label: "Upstream service",
    line: "A per-person token for a tool.",
  },
  workload: {
    label: "Workload",
    line: "A service signs in with a token this issuer signed.",
  },
};

/**
 * Upstream trust is not built: the platform refuses to add an upstream issuer
 * (409, `not_built: "upstream"`), and nothing calls a tool with a per-person
 * token. The add dialog marks it "Not built" rather than offer it.
 */
export const UPSTREAM_NOT_BUILT = "An issuer can be added for workloads only.";

export const REGISTRATIONS: Record<AuthServerRegistration, { label: string; line: string }> = {
  dynamic: { label: "Dynamic registration", line: "The platform registers itself at the issuer's registration address." },
  metadata: { label: "Hosted metadata", line: "The platform is known by a metadata document it hosts." },
  manual: { label: "Manual", line: "Registered with the issuer by hand; enter the client id." },
};

export const ACTS_AS: Record<AuthServerActsAs, { label: string; line: string }> = {
  person: { label: "Each person", line: "The tool server is called with each person's own token." },
  service_account: { label: "A service account", line: "One account stands for every caller." },
};

const STATE: Record<AuthServerState, { tone: Tone; label: string }> = {
  connected: { tone: "ok", label: "connected" },
  expired: { tone: "warn", label: "expired" },
  unreachable: { tone: "err", label: "unreachable" },
};

export function ServerState({ state }: { state: string }) {
  const s = STATE[state as AuthServerState];
  return <Status tone={s?.tone ?? "neutral"}>{s?.label ?? state}</Status>;
}

/** Whether the methods an issuer advertises include S256; false for none advertised. */
export const hasS256 = (methods: string[] | undefined): boolean => Boolean(methods?.includes("S256"));

/** A subject ending in * admits every subject that starts with what is before it. */
export const subjectKind = (s: string): "prefix" | "exact" => (s.endsWith("*") ? "prefix" : "exact");

function Fact({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline gap-3 border-b border-line py-2 text-[12px] last:border-0">
      <dt className="w-[150px] shrink-0 text-faint">{k}</dt>
      <dd className="flex min-w-0 grow flex-col gap-0.5 break-words text-fg">{children}</dd>
    </div>
  );
}

const dash = <span className="text-faint">—</span>;

/** One trusted issuer, whole, as the authorization servers door answered it: a field it did not answer is "—". */
export function IssuerDetail({ server: s, now }: { server: AuthServer; now: number }) {
  const upstream = s.purpose === "upstream";
  return (
    <dl className="flex flex-col px-4 py-1.5">
      <Fact k="Name">{s.name || dash}</Fact>
      <Fact k="Id">
        <Mono className="text-[11px] break-all text-fg">{s.id}</Mono>
      </Fact>
      <Fact k="Issuer address">{s.issuer ? <Mono className="text-[11px] break-all text-fg">{s.issuer}</Mono> : dash}</Fact>
      <Fact k="Trusted for">{PURPOSES[s.purpose]?.label ?? s.purpose ?? dash}</Fact>
      <Fact k="State">
        <span className="flex flex-wrap items-center gap-2">
          <ServerState state={s.state} />
          {s.checked_at && (
            <span className="text-[11px] text-faint" title={whenFull(s.checked_at)}>
              reached {ago(s.checked_at, now)}
            </span>
          )}
        </span>
      </Fact>
      {!upstream && (
        <Fact k="Admitted subjects">
          {s.subjects?.length ? (
            <span className="flex flex-wrap gap-1">
              {s.subjects.map((x) => (
                <span key={x} className="inline-flex max-w-full items-center gap-1.5 rounded-[3px] border border-line bg-raise px-1.5 py-px">
                  <span className="font-mono text-[10.5px] break-all text-fg">{x}</span>
                  <span className="text-[10px] text-faint">{subjectKind(x)}</span>
                </span>
              ))}
            </span>
          ) : (
            <span className="text-warn">none: no workload from it is admitted</span>
          )}
        </Fact>
      )}
      {upstream && (
        <>
          <Fact k="Registered by">{s.registration ? (REGISTRATIONS[s.registration]?.label ?? s.registration) : dash}</Fact>
          <Fact k="Acts as">{s.acts_as ? (ACTS_AS[s.acts_as]?.label ?? s.acts_as) : dash}</Fact>
          <Fact k="Client id">{s.client_id ? <Mono className="text-[11px] break-all text-fg">{s.client_id}</Mono> : dash}</Fact>
          <Fact k="PKCE methods">{s.pkce_methods?.length ? <span className="flex flex-wrap gap-1">{s.pkce_methods.map((m) => <Tag key={m} tone={m === "S256" ? "ok" : "neutral"}>{m}</Tag>)}</span> : dash}</Fact>
          <Fact k="Tool servers">{s.tool_servers ? (s.tool_servers.length ? s.tool_servers.map((t) => t.name || t.id).join(", ") : "none") : dash}</Fact>
        </>
      )}
      <Fact k="Connected now">{s.sessions === undefined ? dash : <span className="tnum">{s.sessions.toLocaleString("en-GB")}</span>}</Fact>
      <Fact k="Added">
        {s.added_at ? <span className="tnum">{whenFull(s.added_at)}</span> : dash}
        {s.added_by && <span className="text-[11px] text-faint">by {s.added_by.name || s.added_by.email || s.added_by.sub}</span>}
      </Fact>
    </dl>
  );
}
