"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createSsoClient, validateSsoClient, type SsoClient, type SsoClientForm, type SsoProblem, type SsoWrite } from "@/lib/api/access-ui";
import { isAbort } from "@/lib/api/http";
import { changeAddresses, sayFailed, type AddressChange } from "@/lib/api/app-signin";
import { Dialog, DialogFoot, DialogHead } from "../kit/Dialog";
import { RadioCard } from "../kit/formParts";
import { Button, Kicker, TextField, onChoiceKeys } from "../kit/primitives";
import { Failed, NOTE } from "./parts";
import { SENTENCE_CASE } from "./words";

type Proof = "client_secret_basic" | "none";
type Form = { redirect: string; after: string; message: string; home: string; ask: string; proof: Proof };
const FIELDS: { key: Exclude<keyof Form, "proof">; api: string; label: string; hint: string; example: string }[] = [
  { key: "redirect", api: "redirect_uris", label: "Return address", hint: "Where the app receives a finished sign-in. The app's team has it; it must match letter for letter.", example: "https://app.example.com/callback" },
  { key: "home", api: "home_url", label: "The app's own page (optional)", hint: "Used by Test sign-in, and shown to people who have no access.", example: "https://app.example.com/" },
  { key: "after", api: "post_logout_redirect_uris", label: "Page after signing out (optional)", hint: "Where people land when they sign out of the app.", example: "https://app.example.com/" },
  { key: "message", api: "backchannel_logout_uri", label: "Sign-out message address (optional)", hint: "Saros calls it when someone signs out or loses access. Without it the app finds out only when its own session ends.", example: "https://app.example.com/backchannel-logout" },
  { key: "ask", api: "request_access", label: "How to ask for access (optional)", hint: "One line shown to people who are refused.", example: "Ask your team lead" },
];

/** More addresses than one stay as they are: this form changes the first and keeps the rest. */
const formOf = (c: SsoClient | null): Form => ({
  redirect: c?.redirect_uris[0] ?? "",
  after: c?.post_logout_redirect_uris[0] ?? "",
  message: c?.backchannel_logout_uri ?? "",
  home: c?.home_url ?? "",
  ask: c?.request_access ?? "",
  proof: c?.auth_method === "none" ? "none" : "client_secret_basic",
});

const first = (value: string, all: string[] | undefined): string[] => [...(value.trim() ? [value.trim()] : []), ...(all ?? []).slice(1)];

export function bodyOf(app: string, f: Form, c: SsoClient | null): SsoClientForm {
  return {
    name: c?.name ?? `${app} sign-in`,
    kind: f.proof === "none" ? "public" : "confidential",
    auth_method: f.proof,
    redirect_uris: first(f.redirect, c?.redirect_uris),
    post_logout_redirect_uris: first(f.after, c?.post_logout_redirect_uris),
    backchannel_logout_uri: f.message.trim(),
    home_url: f.home.trim(),
    request_access: f.ask.trim(),
    jwks_uri: c?.jwks_uri ?? "",
  };
}

/** What differs from the connection now; an emptied field is taken away. */
export function changeOf(b: SsoClientForm, c: SsoClient): AddressChange {
  const same = (x: string[], y: string[]) => x.length === y.length && x.every((v, i) => v === y[i]);
  return {
    ...(same(b.redirect_uris, c.redirect_uris) ? {} : { redirect_uris: b.redirect_uris }),
    ...(same(b.post_logout_redirect_uris, c.post_logout_redirect_uris) ? {} : { post_logout_redirect_uris: b.post_logout_redirect_uris }),
    ...(b.backchannel_logout_uri === (c.backchannel_logout_uri ?? "") ? {} : { backchannel_logout_uri: b.backchannel_logout_uri || null }),
    ...(b.home_url === (c.home_url ?? "") ? {} : { home_url: b.home_url || null }),
    ...(b.request_access === (c.request_access ?? "") ? {} : { request_access: b.request_access || null }),
  };
}

/** Set up an app's sign-in, or change its addresses. The rules are the service's: it checks while the person types and again on save. */
export function SetupDialog({ app, client, onClose, onDone }: { app: string; client: SsoClient | null; onClose: () => void; onDone: (w: SsoWrite) => void }) {
  const id = useId();
  const [f, setF] = useState<Form>(() => formOf(client));
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const [problems, setProblems] = useState<SsoProblem[]>([]);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const asked = useRef(0);
  useEffect(() => {
    if (!f.redirect.trim()) return;
    const n = ++asked.current;
    const t = window.setTimeout(() => {
      validateSsoClient(app, { ...bodyOf(app, f, client), ...(client?.auth_method === "private_key_jwt" ? { kind: "public", auth_method: "none", jwks_uri: "" } : {}) }).then(
        (r) => n === asked.current && r.state === "ok" && setProblems(r.data.problems),
        () => undefined,
      );
    }, 400);
    return () => window.clearTimeout(t);
  }, [app, client, f]);

  const save = async () => {
    setProblem("");
    setTouched(new Set(FIELDS.map((x) => x.api)));
    const b = bodyOf(app, f, client);
    if (client && Object.keys(changeOf(b, client)).length === 0) return onClose();
    setBusy(true);
    try {
      const r = client
        ? await changeAddresses(app, client, changeOf(b, client), "Changed from the app's sign-in screen")
        : await createSsoClient(app, b, "Set up from the app's sign-in screen");
      if (r.state === "ok") return onDone(r.data);
      const listed = r.state === "error" ? (r.body as { problems?: SsoProblem[] } | undefined)?.problems : undefined;
      if (Array.isArray(listed)) setProblems(listed);
      const shown = Array.isArray(listed) && listed.every((p) => FIELDS.some((x) => x.api === p.field));
      setProblem(shown ? "Correct the fields marked above, then try again." : sayFailed(r, "Saving"));
    } catch (e) {
      if (!isAbort(e)) throw e;
    } finally {
      setBusy(false);
    }
  };

  const pick = (k: string) => setF((x) => ({ ...x, proof: k as Proof }));
  return (
    <Dialog onClose={() => !busy && onClose()} labelledBy={`${id}-t`} width={560} scroll>
      <DialogHead id={`${id}-t`} title={client ? "Change the app's addresses" : "Set up sign-in"} sub={client ? "A new address may need a second administrator's approval." : "People will sign in to this app with their Saros account. A second Saros administrator approves it."} />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div style={{ padding: "14px 22px 0", display: "grid", gap: 16 }}>
          {FIELDS.map((x) => {
            const said = touched.has(x.api) ? problems.filter((p) => p.field === x.api).map((p) => plain(p.sentence, x.api, x.label)).join(" ") : "";
            return (
              <div key={x.key} style={{ minWidth: 0 }}>
                <label htmlFor={`${id}-${x.key}`} style={{ display: "block", marginBottom: 6 }}>
                  <Kicker as="span">{x.label}</Kicker>
                </label>
                <TextField
                  id={`${id}-${x.key}`}
                  value={f[x.key]}
                  placeholder={x.example}
                  aria-describedby={`${id}-${x.key}-h`}
                  aria-invalid={said ? true : undefined}
                  autoComplete="off"
                  style={{ width: "100%" }}
                  spellCheck={false}
                  onChange={(e) => {
                    const v = e.target.value;
                    setF((old) => ({ ...old, [x.key]: v }));
                  }}
                  onBlur={() => setTouched((t) => new Set(t).add(x.api))}
                />
                <p id={`${id}-${x.key}-h`} style={{ ...NOTE, marginTop: 5 }}>
                  {x.hint}
                  {said && <span style={{ display: "block", color: "var(--ar-err)" }}>{said}</span>}
                </p>
              </div>
            );
          })}
          {!client && (
            <div>
              <Kicker id={`${id}-p`} style={{ marginBottom: 6 }}>
                Can the app keep a secret?
              </Kicker>
              <div role="radiogroup" aria-labelledby={`${id}-p`} onKeyDown={(e) => onChoiceKeys(e, [{ key: "client_secret_basic", available: true }, { key: "none", available: true }], f.proof, pick)} style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(200px,100%),1fr))", gap: 10 }}>
                <RadioCard on={f.proof === "client_secret_basic"} label="Yes, it has a server" gloss="Saros gives it a secret. Choose this unless you are sure." onPick={() => pick("client_secret_basic")} />
                <RadioCard on={f.proof === "none"} label="No, it runs in the browser" gloss="No secret. Each sign-in is proved with a one-time code." onPick={() => pick("none")} />
              </div>
            </div>
          )}
          {problem && <Failed>{problem}</Failed>}
        </div>
        <DialogFoot>
          <Button disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={busy || !f.redirect.trim()}>
            {busy ? "Saving" : client ? "Save" : "Set up sign-in"}
          </Button>
        </DialogFoot>
      </form>
    </Dialog>
  );
}

/** The service's sentence with its field name (`redirect_uris[0]`) said as the label the person sees. */
export function plain(sentence: string, field: string, label: string): string {
  const name = label.replace(" (optional)", "");
  return SENTENCE_CASE(sentence.replace(new RegExp(`^${field}: `), "").replace(new RegExp(`${field}(\\[\\d+\\])?`, "g"), name));
}
