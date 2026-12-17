"use client";

import { useState } from "react";
import { Button, Mono, Tag } from "../ui";
import { Checkbox, Field, Input, Textarea } from "../forms";
import { Pick } from "../select";
import { DrillModal } from "../drill";
import { Code, CopyButton } from "../code";
import { ReasonField, useReason } from "./editor/reason";
import { APP_NAME, sentenceOf, setupApp, type AppSetup, type AppSetupSent } from "@/lib/api/access-ui";
import { Problem } from "./parts";
import { SENT_LINE } from "./logic";

/**
 * Add an app: one modal that walks an administrator through a use-case app's set-up (the app, its actions, its roles, its
 * sign-in client) and sends it as ONE second-person request (`POST /api/authz/apps/setup`). The last step is the app team's
 * personalised guide: issuer, discovery address, client id, the secret once, redirect addresses, scopes, each with a copy button.
 * Nothing works until a second administrator approves; people then need a grant of one of the roles.
 */

const STEPS = ["App", "Actions and roles", "Sign-in", "Review"] as const;
const ACTION = /^[a-z][a-z0-9_.:-]{0,62}$/;
const ROLE = /^[a-z][a-z0-9_-]{0,62}$/;

type ClientKind = "secret" | "key" | "public" | "none";
const KINDS: { value: ClientKind; label: string }[] = [
  { value: "secret", label: "Web app with a backend (client secret)" },
  { value: "key", label: "Web app with a backend (signed key, private_key_jwt)" },
  { value: "public", label: "Browser or mobile app (PKCE only, no secret)" },
  { value: "none", label: "No sign-in client now (SAML, or later)" },
];

const lines = (s: string) => s.split(/\s+/).map((x) => x.trim()).filter(Boolean);

export function AddAppWizard({ onClose, onDone }: { onClose: () => void; onDone: (text: string) => void }) {
  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  const [label, setLabel] = useState("");
  const [workload, setWorkload] = useState("");
  const [actions, setActions] = useState<{ name: string; means: string }[]>([{ name: "", means: "" }]);
  const [roles, setRoles] = useState<{ name: string; label: string; actions: string[] }[]>([{ name: "", label: "", actions: [] }]);
  const [kind, setKind] = useState<ClientKind>("secret");
  const [redirects, setRedirects] = useState("");
  const [logouts, setLogouts] = useState("");
  const [backchannel, setBackchannel] = useState("");
  const [jwks, setJwks] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [sent, setSent] = useState<AppSetupSent | null>(null);
  const { reason, used } = useReason();

  const actionNames = actions.map((a) => a.name.trim()).filter(Boolean);
  const stepProblem = (): string => {
    if (step === 0) return !APP_NAME.test(name) ? "Name: starts with a letter; 2 to 63 of a-z, 0-9 and -." : "";
    if (step === 1) {
      if (!actionNames.length) return "Add at least one action.";
      const bad = actionNames.find((a) => !ACTION.test(a));
      if (bad) return `Action ${bad}: lower case, digits and . _ : -`;
      if (new Set(actionNames).size !== actionNames.length) return "Two actions have the same name.";
      const named = roles.filter((r) => r.name.trim());
      if (!named.length) return "Add at least one role.";
      const badRole = named.find((r) => !ROLE.test(r.name.trim()));
      if (badRole) return `Role ${badRole.name}: lower case, digits, _ and -.`;
      const empty = named.find((r) => !r.actions.length);
      if (empty) return `Role ${empty.name} has no action.`;
      return "";
    }
    if (step === 2 && kind !== "none") {
      if (!lines(redirects).length) return "Give at least one redirect address.";
      if (kind === "key" && !jwks.trim()) return "Give the https address of the app's key set (JWKS).";
    }
    return "";
  };

  const body = (): AppSetup => {
    const out: AppSetup = {
      name,
      ...(label.trim() ? { label: label.trim() } : {}),
      ...(workload.trim() ? { workload_id: workload.trim() } : {}),
      actions: actions.filter((a) => a.name.trim()).map((a) => ({ name: a.name.trim(), ...(a.means.trim() ? { means: a.means.trim() } : {}) })),
      roles: roles.filter((r) => r.name.trim()).map((r) => ({ name: r.name.trim(), ...(r.label.trim() ? { label: r.label.trim() } : {}), actions: r.actions.filter((a) => actionNames.includes(a)) })),
    };
    if (kind !== "none")
      out.client = {
        name: label.trim() || name,
        kind: kind === "public" ? "public" : "confidential",
        auth_method: kind === "secret" ? "client_secret_basic" : kind === "key" ? "private_key_jwt" : "none",
        redirect_uris: lines(redirects),
        ...(lines(logouts).length ? { post_logout_redirect_uris: lines(logouts) } : {}),
        ...(backchannel.trim() ? { backchannel_logout_uri: backchannel.trim() } : {}),
        ...(kind === "key" ? { jwks_uri: jwks.trim() } : {}),
      };
    return out;
  };

  const send = async () => {
    setBusy(true);
    setProblem("");
    const r = await setupApp(body(), reason);
    setBusy(false);
    if (r.state !== "ok") return setProblem(sentenceOf(r));
    used();
    setSent(r.data);
  };

  const next = () => {
    const p = stepProblem();
    if (p) return setProblem(p);
    setProblem("");
    setStep((s) => s + 1);
  };

  if (sent) return <Guide name={name} sent={sent} onClose={() => onDone(`${SENT_LINE} (request ${sent.requestId ?? "not named"}): the app ${name}.`)} />;

  return (
    <DrillModal title="Add an app" subtitle={`Step ${step + 1} of ${STEPS.length}: ${STEPS[step]}`} size="lg" onClose={() => !busy && onClose()}>
      <div className="flex flex-col gap-4 p-4" data-dialog="add-app">
        <ol className="flex flex-wrap gap-2" aria-label="Steps">
          {STEPS.map((s, i) => (
            <li key={s}>
              <Tag tone={i === step ? "run" : i < step ? "ok" : "neutral"}>{`${i + 1}. ${s}`}</Tag>
            </li>
          ))}
        </ol>

        {step === 0 && (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Name" hint="Lower case, digits and dashes. Tokens name it as their audience.">
                <Input value={name} onChange={setName} placeholder="case-review" mono />
              </Field>
              <Field label="Label" hint="What people see.">
                <Input value={label} onChange={setLabel} placeholder="Case review" />
              </Field>
            </div>
            <Field label="Workload id (optional)" hint="The governed application or agent this app is, so its key may ask Saros about its records.">
              <Input value={workload} onChange={setWorkload} mono />
            </Field>
          </>
        )}

        {step === 1 && (
          <>
            <section className="flex flex-col gap-2">
              <h3 className="text-[12.5px] font-semibold text-fg">Actions: what can be done in the app</h3>
              {actions.map((a, i) => (
                <div key={i} className="grid gap-2 sm:grid-cols-[200px_1fr_auto]">
                  <Input value={a.name} onChange={(v) => setActions(actions.map((x, j) => (j === i ? { ...x, name: v } : x)))} placeholder="case.close" mono aria-label={`Action ${i + 1} name`} />
                  <Input value={a.means} onChange={(v) => setActions(actions.map((x, j) => (j === i ? { ...x, means: v } : x)))} placeholder="What it lets a person do" aria-label={`Action ${i + 1} meaning`} />
                  <Button size="sm" variant="solid" tone="err" disabled={actions.length === 1} onClick={() => setActions(actions.filter((_, j) => j !== i))}>
                    Remove
                  </Button>
                </div>
              ))}
              <span>
                <Button size="sm" variant="solid" tone="neutral" onClick={() => setActions([...actions, { name: "", means: "" }])}>
                  Add action
                </Button>
              </span>
            </section>
            <section className="flex flex-col gap-2">
              <h3 className="text-[12.5px] font-semibold text-fg">Roles: named sets of those actions</h3>
              {roles.map((r, i) => (
                <div key={i} className="flex flex-col gap-2 rounded-md border border-line p-2.5">
                  <div className="grid gap-2 sm:grid-cols-[200px_1fr_auto]">
                    <Input value={r.name} onChange={(v) => setRoles(roles.map((x, j) => (j === i ? { ...x, name: v } : x)))} placeholder="reviewer" mono aria-label={`Role ${i + 1} name`} />
                    <Input value={r.label} onChange={(v) => setRoles(roles.map((x, j) => (j === i ? { ...x, label: v } : x)))} placeholder="Reviewer" aria-label={`Role ${i + 1} label`} />
                    <Button size="sm" variant="solid" tone="err" disabled={roles.length === 1} onClick={() => setRoles(roles.filter((_, j) => j !== i))}>
                      Remove
                    </Button>
                  </div>
                  <div className="flex flex-wrap gap-3">
                    {actionNames.length ? (
                      actionNames.map((a) => (
                        <Checkbox
                          key={a}
                          label={a}
                          checked={r.actions.includes(a)}
                          onChange={(on) => setRoles(roles.map((x, j) => (j === i ? { ...x, actions: on ? [...x.actions, a] : x.actions.filter((y) => y !== a) } : x)))}
                        />
                      ))
                    ) : (
                      <span className="text-[11.5px] text-faint">Name an action above first.</span>
                    )}
                  </div>
                </div>
              ))}
              <span>
                <Button size="sm" variant="solid" tone="neutral" onClick={() => setRoles([...roles, { name: "", label: "", actions: [] }])}>
                  Add role
                </Button>
              </span>
            </section>
          </>
        )}

        {step === 2 && (
          <>
            <Field label="How the app signs people in" hint="OpenID Connect, authorization code with PKCE. A SAML app is set up on App sign-in once the app is approved.">
              <Pick size="md" value={kind} onChange={setKind} options={KINDS} />
            </Field>
            {kind !== "none" && (
              <>
                <Field label="Redirect addresses" hint="One per line, exactly as the app sends them. https (http only for localhost).">
                  <Textarea value={redirects} onChange={setRedirects} rows={2} mono placeholder="https://case-review.example.com/auth/callback" />
                </Field>
                <Field label="Sign-out return addresses (optional)" hint="Where Saros sends people after they sign out.">
                  <Textarea value={logouts} onChange={setLogouts} rows={2} mono placeholder="https://case-review.example.com/" />
                </Field>
                <Field label="Back-channel logout address (recommended)" hint="Saros tells the app here when a session ends or a person's access shrinks.">
                  <Input value={backchannel} onChange={setBackchannel} mono placeholder="https://case-review.example.com/auth/backchannel-logout" />
                </Field>
                {kind === "key" && (
                  <Field label="Key set address (JWKS)" hint="The https address of the app's public keys.">
                    <Input value={jwks} onChange={setJwks} mono />
                  </Field>
                )}
              </>
            )}
          </>
        )}

        {step === 3 && (
          <>
            <dl className="grid grid-cols-[150px_1fr] gap-x-3 gap-y-1.5 text-[12.5px]">
              <dt className="text-dim">App</dt>
              <dd>
                <Mono>{name}</Mono>
                {label.trim() ? ` · ${label.trim()}` : ""}
                {workload.trim() ? ` · workload ${workload.trim()}` : ""}
              </dd>
              <dt className="text-dim">Actions</dt>
              <dd>{actionNames.join(", ")}</dd>
              <dt className="text-dim">Roles</dt>
              <dd>{body().roles.map((r) => `${r.name} (${r.actions.join(", ")})`).join("; ")}</dd>
              <dt className="text-dim">Sign-in</dt>
              <dd>{kind === "none" ? "none yet" : `${KINDS.find((k) => k.value === kind)?.label}; ${lines(redirects).length} redirect address(es)${backchannel.trim() ? ", back-channel logout" : ", no back-channel logout"}`}</dd>
            </dl>
            <p className="text-[12px] text-dim">This goes to a second administrator as one request. Nothing exists until it is approved; people then need a grant of one of these roles.</p>
            <ReasonField />
          </>
        )}

        {problem && <Problem message={problem} />}
        <span className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          {step > 0 && (
            <Button size="sm" variant="solid" tone="neutral" disabled={busy} onClick={() => {
                setProblem("");
                setStep((s) => s - 1);
              }}>
              Back
            </Button>
          )}
          {step < STEPS.length - 1 ? (
            <Button size="sm" variant="solid" tone="ink" onClick={next}>
              Next
            </Button>
          ) : (
            <Button size="sm" variant="solid" tone="ink" permission="iam" loading={busy} onClick={send}>
              Send for approval
            </Button>
          )}
        </span>
      </div>
    </DrillModal>
  );
}

/** One copy-ready value of the guide. */
function Value({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2 border-b border-line py-1.5 last:border-0">
      <span className="w-[170px] shrink-0 text-[12px] text-dim">{label}</span>
      <Mono className="min-w-0 grow truncate text-[11.5px]">{value}</Mono>
      <CopyButton text={value} />
    </div>
  );
}

const one = (v: string | string[] | null | undefined): string => (Array.isArray(v) ? v.join(" ") : (v ?? ""));

/** The app team's personalised guide: what their OpenID Connect library needs, filled in, once the request is sent. */
export function Guide({ name, sent, onClose, line }: { name: string; sent: AppSetupSent; onClose: () => void; /** The line under the title; the request's own sentence when not given. */ line?: string }) {
  const t = sent.team;
  const env = t
    ? [`SAROS_ISSUER=${one(t.issuer)}`, `SAROS_CLIENT_ID=${one(t.client_id)}`, ...(sent.clientSecret ? [`SAROS_CLIENT_SECRET=${sent.clientSecret}`] : []), `SAROS_REDIRECT_URI=${one(t.redirect_uris).split(" ")[0] ?? ""}`, `SAROS_SCOPES="${one(t.scopes)}"`].join("\n")
    : "";
  return (
    <DrillModal title={`Guide for ${name}`} subtitle={line ?? `${SENT_LINE}: request ${sent.requestId ?? "not named"}`} size="lg" onClose={onClose}>
      <div className="flex flex-col gap-4 p-4" data-dialog="app-guide">
        <p className="text-[12.5px] text-fg">
          Send these values to the app&apos;s team with the integration guide. Sign-in works once a second administrator approves the request, and a person gets in once they hold a grant of
          one of the app&apos;s roles (Users and access).
        </p>
        {sent.clientSecret && (
          <div className="flex flex-col gap-2 rounded-md border border-err/40 bg-err/5 p-3">
            <span className="text-[12.5px] font-semibold text-fg">The client secret, shown once</span>
            <span className="text-[11.5px] text-dim">Put it straight into the app&apos;s secret store. It is not shown again; if it is lost, rotate it on App sign-in.</span>
            <Value label="Client secret" value={sent.clientSecret} />
          </div>
        )}
        {t ? (
          <section className="flex flex-col">
            <Value label="Discovery address" value={one(t.discovery_url)} />
            <Value label="Issuer" value={one(t.issuer)} />
            <Value label="Client id" value={one(t.client_id)} />
            <Value label="Client authentication" value={one(t.auth_method)} />
            <Value label="Redirect addresses" value={one(t.redirect_uris)} />
            {one(t.post_logout_redirect_uris) && <Value label="Sign-out return" value={one(t.post_logout_redirect_uris)} />}
            {one(t.backchannel_logout_uri) && <Value label="Back-channel logout" value={one(t.backchannel_logout_uri)} />}
            <Value label="Scopes" value={one(t.scopes)} />
            <Value label="PKCE" value={one(t.pkce)} />
          </section>
        ) : sent.notConfigured ? (
          <Problem message={`Sign-in is not configured on this deployment, so the addresses cannot be filled in: ${sent.notConfigured}`} />
        ) : (
          <p className="text-[12.5px] text-dim">No sign-in client was registered. Set one up on App sign-in once the app is approved.</p>
        )}
        {env && (
          <section className="flex flex-col gap-2">
            <span className="flex items-center justify-between">
              <span className="text-[12.5px] font-semibold text-fg">As environment variables</span>
              <CopyButton text={env} label="Copy all" />
            </span>
            <Code text={env} lang="env" />
          </section>
        )}
        <span className="flex justify-end">
          <Button size="sm" variant="solid" tone="ink" onClick={onClose}>
            Done
          </Button>
        </span>
      </div>
    </DrillModal>
  );
}
