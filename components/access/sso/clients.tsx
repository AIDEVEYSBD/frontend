"use client";

import { HiddenSecret } from "../../kit/HiddenSecret";
import { useEffect, useRef, useState } from "react";
import { Button, Mono, Tag, useGate } from "../../ui";
import { Field, Input } from "../../forms";
import { Pick } from "../../select";
import { DrillModal } from "../../drill";
import { CopyButton } from "../../code";
import { worksUntil } from "../../app-signin/words";
import { changeWaitsText,
  createSsoClient,
  patchSsoClient,
  retireSsoClient,
  rotateSsoSecret,
  unavailableText,
  validateSsoClient,
  type Read,
  type SsoClient,
  type SsoClientForm,
  type SsoProblem,
  type SsoWrite,
} from "@/lib/api/access-ui";
import { whenText } from "@/lib/lifecycle";
import { Problem } from "../parts";
import { ReasonField, useReason } from "../editor/reason";

/**
 * IAM -> Apps, OpenID Connect clients of one use-case app (api/sso-oidc.md §2 and §4): list, register, edit, rotate the secret,
 * retire. A secret is shown once, in its own modal, from the create or rotate answer; it is held only in that modal's state and
 * dropped when the modal closes (never put in the address, storage or a log). The values the app team pastes come from the
 * service's own answer (`for_the_app_team`), never from the browser's address.
 */

/** A client's standing in a few words, with the second person's request when it waits. */
export function clientStateText(c: SsoClient): string {
  if (c.state === "pending") return `Waiting for a second person${c.change_id ? ` (request ${c.change_id})` : ""}`;
  if (c.state === "retired") return "Retired";
  return c.last_sign_in_at ? `Active · last sign-in ${whenText(c.last_sign_in_at)}` : "Active · no sign-in yet";
}

const METHOD: Record<SsoClient["auth_method"], string> = {
  client_secret_basic: "client secret (Basic)",
  client_secret_post: "client secret (form)",
  private_key_jwt: "signed key (private_key_jwt)",
  none: "public, PKCE only",
};

export function ClientCard({ c, onEdit, onRotate, onRetire, onStopOld }: { c: SsoClient; onEdit: () => void; onRotate: () => void; onRetire: () => void; onStopOld?: () => void }) {
  const t = c.for_the_app_team;
  return (
    <div className="flex flex-col gap-2 rounded-md border border-line px-3 py-2.5" data-sso-client={c.client_id} data-state={c.state}>
      <span className="flex flex-wrap items-center gap-2 text-[12.5px]">
        <span className="font-medium text-fg">{c.name}</span>
        <Mono className="text-[11.5px]">{c.client_id}</Mono>
        <Tag tone={c.state === "pending" ? "warn" : c.state === "retired" ? "neutral" : "ok"}>{clientStateText(c)}</Tag>
        <span className="text-dim">{METHOD[c.auth_method]}</span>
        {c.secret_set && <span className="text-dim" data-secret-set>secret set</span>}
      </span>
      {c.change_waits && <span className="text-[12px] text-warn">{changeWaitsText(c.change_waits)}</span>}
      <span className="font-mono text-[11.5px] text-dim">Redirects: {c.redirect_uris.join(", ") || "none"}</span>
      {t ? <TeamValues t={t} /> : c.not_configured && <span className="text-[12px] text-err">{c.not_configured}</span>}
      {c.old_secret_stops_at && (
        <span className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-dim" data-old-secret>
          {worksUntil(c.old_secret_stops_at)}
          {onStopOld && (
            <Button size="sm" variant="solid" tone="err" permission="iam" onClick={onStopOld}>
              {(c.old_secrets ?? 1) > 1 ? "Stop all old secrets now" : "Stop the old secret now"}
            </Button>
          )}
        </span>
      )}
      {c.state !== "retired" && (
        <span className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="solid" tone="neutral" permission="iam" onClick={onEdit}>
            Edit
          </Button>
          {c.secret_set && (
            <Button size="sm" variant="solid" tone="neutral" permission="iam" onClick={onRotate}>
              Rotate secret
            </Button>
          )}
          <Button size="sm" variant="solid" tone="err" permission="iam" onClick={onRetire}>
            Retire
          </Button>
        </span>
      )}
    </div>
  );
}

/** The values the app team needs, each with Copy, exactly as the service answered them. */
export function TeamValues({ t }: { t: NonNullable<SsoClient["for_the_app_team"]> }) {
  return (
    <div className="flex flex-col gap-1" data-team-values>
      {(
        [
          ["Discovery URL", t.discovery_url],
          ["Client ID", t.client_id],
        ] as const
      ).map(([k, v]) => (
        <span key={k} className="flex flex-wrap items-center gap-2 text-[12px]">
          <span className="w-[110px] text-faint">{k}</span>
          <Mono className="min-w-0 grow text-[11.5px] break-all">{v}</Mono>
          <CopyButton text={v} />
        </span>
      ))}
    </div>
  );
}

const EMPTY: SsoClientForm = {
  name: "",
  kind: "confidential",
  auth_method: "client_secret_basic",
  redirect_uris: [""],
  post_logout_redirect_uris: [],
  backchannel_logout_uri: "",
  home_url: "",
  request_access: "",
  jwks_uri: "",
};

const formOf = (c: SsoClient): SsoClientForm => ({
  name: c.name,
  kind: c.kind,
  auth_method: c.auth_method,
  redirect_uris: c.redirect_uris.length ? c.redirect_uris : [""],
  post_logout_redirect_uris: c.post_logout_redirect_uris,
  backchannel_logout_uri: c.backchannel_logout_uri ?? "",
  home_url: c.home_url ?? "",
  request_access: c.request_access ?? "",
  jwks_uri: c.jwks_uri ?? "",
});

/** The sentences for one field, as the service's validation answered them. */
export const problemsFor = (problems: SsoProblem[], field: string): string => problems.filter((p) => p.field === field).map((p) => p.sentence).join(" ");

const lines = (v: string): string[] => v.split("\n");

/** Register or edit a client. Every check is the service's (`/validate` while typing, then the write), shown under its field. */
export function ClientDialog({ app, client, onClose, onDone }: { app: string; client: SsoClient | null; onClose: () => void; onDone: (w: SsoWrite) => void }) {
  const { reason, used } = useReason();
  const [f, setF] = useState<SsoClientForm>(() => (client ? formOf(client) : EMPTY));
  const [problems, setProblems] = useState<SsoProblem[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const asked = useRef(0);
  useEffect(() => {
    if (!f.name.trim() && !f.redirect_uris.some((u) => u.trim())) return;
    const n = ++asked.current;
    const t = setTimeout(() => {
      validateSsoClient(app, f).then((r) => n === asked.current && r.state === "ok" && setProblems(r.data.problems), () => undefined);
    }, 400);
    return () => clearTimeout(t);
  }, [app, f]);
  const set = (patch: Partial<SsoClientForm>) => setF((x) => ({ ...x, ...patch }));
  const save = async () => {
    setBusy(true);
    setProblem("");
    const r: Read<SsoWrite> = client
      ? await patchSsoClient(app, client, { name: f.name.trim(), redirect_uris: f.redirect_uris.map((u) => u.trim()).filter(Boolean), post_logout_redirect_uris: f.post_logout_redirect_uris.map((u) => u.trim()).filter(Boolean), backchannel_logout_uri: f.backchannel_logout_uri.trim() || undefined, home_url: f.home_url.trim() || undefined, request_access: f.request_access.trim() || undefined }, reason)
      : await createSsoClient(app, f, reason);
    setBusy(false);
    if (r.state === "ok") {
      used();
      onDone(r.data);
    } else if (r.state === "unavailable") setProblem(unavailableText(r));
    else {
      const listed = r.body && typeof r.body === "object" && Array.isArray((r.body as { problems?: unknown }).problems) ? ((r.body as { problems: SsoProblem[] }).problems) : null;
      if (listed) setProblems(listed);
      setProblem(r.message);
    }
  };
  return (
    <DrillModal title={client ? `Edit ${client.name}` : `Register an OpenID Connect client for ${app}`} subtitle="Addresses are matched exactly; https only." size="lg" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4" data-client-dialog>
        <Field label="Name" error={problemsFor(problems, "name") || undefined}>
          <Input value={f.name} onChange={(v) => set({ name: v })} aria-label="Name" />
        </Field>
        {!client && (
          <Field label="Type">
            <Pick
              value={f.kind === "public" ? "public" : f.auth_method}
              onChange={(v) => set(v === "public" ? { kind: "public", auth_method: "none" } : { kind: "confidential", auth_method: v as SsoClient["auth_method"] })}
              options={[
                { value: "client_secret_basic", label: "Confidential, with a secret" },
                { value: "private_key_jwt", label: "Confidential, with signed keys (private_key_jwt)" },
                { value: "public", label: "Public (browser or mobile; PKCE only)" },
              ]}
              aria-label="Type"
            />
          </Field>
        )}
        <Field label="Redirect URIs (one per line)" error={problemsFor(problems, "redirect_uris") || undefined}>
          <textarea className="focusable min-h-[60px] w-full rounded-md border border-line bg-field px-3 py-2 font-mono text-[12px]" value={f.redirect_uris.join("\n")} onChange={(e) => set({ redirect_uris: lines(e.target.value) })} aria-label="Redirect URIs" />
        </Field>
        <Field label="After sign-out (one per line, optional)" error={problemsFor(problems, "post_logout_redirect_uris") || undefined}>
          <textarea className="focusable min-h-[44px] w-full rounded-md border border-line bg-field px-3 py-2 font-mono text-[12px]" value={f.post_logout_redirect_uris.join("\n")} onChange={(e) => set({ post_logout_redirect_uris: lines(e.target.value).filter((x, i, a) => x || i < a.length - 1) })} aria-label="After sign-out" />
        </Field>
        <Field label="Back-channel logout URI (optional)" error={problemsFor(problems, "backchannel_logout_uri") || undefined}>
          <Input value={f.backchannel_logout_uri} onChange={(v) => set({ backchannel_logout_uri: v })} mono aria-label="Back-channel logout URI" />
        </Field>
        {f.kind === "confidential" && f.auth_method === "private_key_jwt" && (
          <Field label="Key set URL (JWKS)" error={problemsFor(problems, "jwks_uri") || problemsFor(problems, "jwks") || undefined}>
            <Input value={f.jwks_uri} onChange={(v) => set({ jwks_uri: v })} mono aria-label="Key set URL" />
          </Field>
        )}
        <Field label="App home page (shown to people refused entry; optional)" error={problemsFor(problems, "home_url") || undefined}>
          <Input value={f.home_url} onChange={(v) => set({ home_url: v })} mono aria-label="App home page" />
        </Field>
        <Field label="How to ask for access (one line, optional)" error={problemsFor(problems, "request_access") || undefined}>
          <Input value={f.request_access} onChange={(v) => set({ request_access: v })} aria-label="How to ask for access" />
        </Field>
        <ReasonField />
        {problem && <Problem message={problem} />}
        <span className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" variant="solid" tone="ink" permission="iam" loading={busy} onClick={save}>
            {client ? "Save" : "Register"}
          </Button>
        </span>
      </div>
    </DrillModal>
  );
}

/** The secret, once: Copy and one line. The parent holds it only while this modal is open and drops it on close. */
export function SecretOnceModal({ client, secret, onClose }: { client: SsoClient; secret: string; onClose: () => void }) {
  return (
    <DrillModal title={`Secret for ${client.name}`} subtitle="Shown once. Saros keeps only a hash: copy it now." size="md" onClose={onClose}>
      <div className="flex flex-col gap-3 p-4" data-secret-once>
        <span className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 grow">
            <HiddenSecret value={secret} label="the secret" />
          </span>
          <CopyButton text={secret} />
        </span>
        <span className="flex justify-end">
          <Button size="sm" variant="solid" tone="ink" onClick={onClose}>
            I have copied it
          </Button>
        </span>
      </div>
    </DrillModal>
  );
}

/** Rotate a secret (the old one works for a day more) or retire a client (never deleted; it stops signing anyone in). */
export function ClientActDialog({ app, client, act, onClose, onDone }: { app: string; client: SsoClient; act: "rotate" | "retire"; onClose: () => void; onDone: (w: SsoWrite | null, text: string) => void }) {
  const { reason, used } = useReason();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const go = async () => {
    setBusy(true);
    setProblem("");
    if (act === "rotate") {
      const r = await rotateSsoSecret(app, client, reason);
      setBusy(false);
      if (r.state === "ok") {
        used();
        onDone(r.data, `New secret made for ${client.name}. ${r.data.oldSecretStopsAt ? worksUntil(r.data.oldSecretStopsAt) : "The old secret works for 24 hours more."}`);
      } else setProblem(r.state === "unavailable" ? unavailableText(r) : r.message);
      return;
    }
    const r = await retireSsoClient(app, client, reason);
    setBusy(false);
    if (r.state === "ok") {
      used();
      onDone(null, `${client.name} retired: it signs nobody in from now on.`);
    } else setProblem(r.state === "unavailable" ? unavailableText(r) : r.message);
  };
  return (
    <DrillModal title={act === "rotate" ? `Rotate the secret of ${client.name}?` : `Retire ${client.name}?`} subtitle={act === "rotate" ? "The old secret works for 24 hours more. To stop it now, use Apps, Sign-in." : "It stops signing people in; it is kept for the record."} size="md" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-3 p-4">
        <ReasonField />
        {problem && <Problem message={problem} />}
        <span className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" variant="solid" tone={act === "retire" ? "err" : "ink"} permission="iam" loading={busy} onClick={go}>
            {act === "rotate" ? "Rotate now" : "Retire now"}
          </Button>
        </span>
      </div>
    </DrillModal>
  );
}

/** One line for a reader without `iam`. */
export function ReadOnlyLine() {
  const gate = useGate("iam");
  return gate.off ? <span className="text-[12px] text-dim" data-read-only>You can read these settings; changing them needs the access admin permission.</span> : null;
}
